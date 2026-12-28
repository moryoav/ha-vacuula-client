/*
 * Vacuula blueprint card: your home as a blueprint, for a Neato robot vacuum in Home Assistant.
 *
 * Needs the Vacuula Client integration (https://github.com/moryoav/ha-vacuula-client).
 * How to draw your own home is in AGENT_GUIDE.md, next to this file.
 *
 *   type: custom:vacuula-blueprint-card
 *   entity: vacuum.my_robot     the robot. Can be left out when there is only one
 *   title: NEATO D5             the small line above the state. Default: the robot's model
 *   map: Ground floor           which saved map, by name or ID. Default: the one in use
 *   fonts: false                don't load the typefaces from Google Fonts
 *   entities:                   another entity for one of the names in KEYS below
 *     battery: sensor.my_robot_battery
 *   plan:                       the home. All points are cells of the robot's own map, x to the right, y down
 *     map: {width: 420, height: 300, cell_cm: 4, tilt: 0}
 *     dock: {at: [219.5, 205], faces: left}
 *     rooms:
 *       - name: Kitchen
 *         outline: [[60, 50], [160, 50], [160, 112], [60, 112]]
 *         zone: Kitchen         the robot's own zone for it. Default: the one with the same name. false: it has none
 *         label: [110, 80]      the middle of the name. Default: where it fits best. Also {wide: [x, y], tall: [x, y]}
 *     solid: []                 kitchen islands, columns, cupboards: outlines like a room's
 *     marks: []                 table and chair legs: single points
 *     turn: {wide: 0, tall: 90} quarter turns clockwise on a tablet and on a phone. Default: whatever fits best
 *
 * Tap a room to clean just that one; with no room picked the button cleans the whole house. While the robot works, the
 * room it cleans is lit and the drawn robot roams there. That is a picture: the robot reports no live position.
 *
 * The file from top to bottom: settings, words, styles, small helpers, the plan's geometry, the drawn robot's route, the
 * paper, past runs, the card itself.
 */

const TAG = "vacuula-blueprint-card";
const DOMAIN = "vacuula_client";
const FILES = import.meta.url;
const FONT_ID = "vacuula-blueprint-fonts";
const FONT_HREF = "https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900"
  + "&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700;800&display=swap";

// ---------------- settings ----------------
const DESIGN_W = 1080;     // the page is drawn this wide and scaled to the screen
const MAX_W = 1500;        // ... up to this wide on a screen that is low for its width
const MIN_H = 700;         // ... and between these two heights
const MAX_H = 900;
const PHONE_MAX = 700;     // px; a card narrower than this gets the upright layout
const PHONE_W = 520;       // design width of the upright layout

const PENDING_MS = 20000;  // a command shows as under way this long while the robot doesn't react, then a toast
const PICK_MS = 15000;     // a power or route choice shows this long before the robot's own value wins back
const TAP_WAIT = 800;      // the + and − buttons send their final value this long after the last tap
const DAY_WAIT = 1500;     // the day buttons wait a little longer, since several are usually tapped in a row
const SCHED_HOLD = 20000;  // a new weekly clean shows this long while the robot confirms it
const SPOT_STEP = 50;      // cm per + or − on the spot size
const TIME_STEP = 30;      // minutes per + or − on the weekly clean's time
const HISTORY_EVERY = 30 * 60000;
const NO_BASE = 2147483647;  // what a Generation 4 robot says for "no dock on this map"
const RUNS_SHOWN = 6;
const RUNS_KEPT = 12;      // past runs whose driven floor is read and remembered on this screen
const IDLE_MS = 3 * 60000; // an untouched page closes its popup and forgets the picked room
const SPEED = 28;          // cm a second the drawn robot drives
const WALL_CM = 13.6;      // how thick a wall is drawn
const FILL_CM = 60;        // two walls this close to each other are drawn as one solid block

// The robot's other entities are found on its device by the integration's own names, so renamed entities keep working.
const KEYS = {
  battery: "sensor.battery",
  charging: "binary_sensor.charging",
  docked: "binary_sensor.docked",
  link: "binary_sensor.connected",
  binFull: "binary_sensor.dustbin_full",
  binOut: "binary_sensor.dustbin_missing",
  error: "sensor.error",
  alert: "sensor.alert",
  action: "sensor.robot_action",
  mode: "select.cleaning_mode",
  route: "select.navigation_mode",
  spotW: "number.spot_width",
  spotH: "number.spot_height",
  schedule: "switch.schedule",
  events: "sensor.schedule_event_count",
  dismiss: "button.dismiss_alert",
  started: "sensor.last_run_started",
  finished: "sensor.last_run_finished",
};
const CAN = { spot: 1024, locate: 512, home: 16 };  // Home Assistant's supported_features of a vacuum

// ---------------- words ----------------
// Everything the page says, in one place, to reword or translate.
const the = name => (/['’]s\b|^(my|our|the)\b|\d/i.test(name) ? name : `the ${name}`);
const WORDS = {
  house: "Whole house",
  oneSpot: "Spot",
  someClean: "Clean",
  days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  today: "Today",
  yesterday: "Yesterday",
  // the state, in the first cell of the title block
  offline: ["Out of reach", "No answer from it"],
  ready: "Ready to clean",
  chargingUp: "Charging up",
  charging: "Charging",
  onDock: "On the dock",
  offDock: "Off the dock",
  waiting: "Waiting",
  cleaning: "Cleaning",
  cleaningSpot: "Cleaning a spot",
  exploring: "Exploring",
  outThere: "Out on the floor",
  justStarted: "just started",
  started: "started",
  soFar: m => `${m} min so far`,
  underWay: m => `${m} min`,
  left: m => `${m} min left`,
  nearlyDone: "nearly done",
  paused: "Paused",
  began: t => `began ${t}`,
  goingHome: "Going home",
  after: m => `after ${m} min`,
  wrong: "Something's wrong",
  since: t => `Since ${t}`,
  noBin: "No bin",
  binFull: "Bin full",
  binOk: "Bin OK",
  // under a room's name
  minutes: m => `${m} min`,
  roomNow: { cleaning: ["cleaning now", "cleaning"], paused: ["paused", "paused"], error: ["stopped", "stopped"] },
  // the buttons
  spot: "SPOT",
  find: "FIND ME",
  dock: "DOCK",
  history: "HISTORY",
  weekly: "WEEKLY CLEAN",
  power: "POWER",
  route: "ROUTE",
  options: {
    eco: "ECO", turbo: "TURBO", auto: "AUTO", max: "MAX",
    normal: "NORMAL", extra_care: "CARE", deep: "DEEP", gentle: "GENTLE",
  },
  cleanHouse: "CLEAN THE HOUSE",
  cleanRoom: name => `CLEAN ${the(name)}`.toUpperCase(),
  about: t => `about ${t}`,
  starting: "STARTING…",
  pause: ["PAUSE", "waits there", "PAUSING…"],
  resume: ["RESUME", "carries on", "RESUMING…"],
  stop: ["STOP", "WAIT…"],
  asking: "asking the robot",
  // the strip under the plan
  notOnDock: "It isn't on its dock · one room alone can only start from there",
  checkRobot: "Check the robot, then Resume",
  robotSays: code => `The robot says: ${code}`,
  // past cleans
  recent: "Recent cleans",
  noHistory: "The robot's history can't be read right now",
  readingHistory: "Reading the robot's history…",
  noRuns: "No cleans recorded yet",
  noRunsShort: "No cleans yet",
  stopped: "stopped",
  unfinished: "didn't finish",
  usual: (time, battery) =>
    `A whole-house clean takes about <b>${time}</b>${battery ? ` and uses about <b>${battery}</b> of the battery` : ""}.`,
  // the spot clean
  spotTitle: "Clean a spot",
  size: "SIZE",
  spotHelp: "It cleans a square of this size around where it stands. Carry it to the spot first.",
  startSpot: "START",
  // the weekly clean
  weeklyTitle: "Weekly clean",
  daysLabel: "DAYS",
  whereLabel: "WHERE",
  atLabel: "AT",
  everyDay: "Every day",
  someDays: n => `${n} days`,
  notPlanned: "Not planned",
  planned: n => (n === 1 ? "1 clean" : `${n} cleans`),
  off: "Off",
  tapDays: "Not planned. Tap the days it should clean.",
  mixed: "This plan has different times, rooms or power settings. Change it in the Vacuula app.",
  each: days => (days ? `every ${days}` : "every day"),
  where: name => (name ? (/['’]s\b/.test(name) ? name : the(name.toLowerCase())) : "the whole house"),
  plan: (what, when, time, more) => `Cleans ${what} ${when} at ${time}${more}`,
  planOff: (what, when, time) => `Off. Turn it on to clean ${what} ${when} at ${time}.`,
  saving: " · saving…",
  // short messages
  noAnswer: "The robot didn't respond",
  notTaken: "The robot didn't take that setting",
  spotNotTaken: "The robot didn't take the new spot size",
  weekNotTaken: "The robot didn't take the new weekly clean",
  fromDock: "One room alone can only start from the dock",
  noZone: name => `The robot has no ${name} zone saved`,
  withHouse: name => `${name} is only cleaned with the whole house`,
  readingZones: "Still reading the robot's rooms",
  daysFirst: "Tap the days it should clean first",
  adminOnly: "This needs a Home Assistant user who is an administrator",
  failed: why => `Home Assistant couldn’t do that: ${why}`,
  noRobot: "No robot from the Vacuula Client integration was found. Set “entity” in this card's configuration.",
  noPlan: "No plan yet. AGENT_GUIDE.md in the card's repository tells your coding agent how to draw your home.",
  noPlanOffline: "No plan yet, and the robot's own zones can't be read while it is out of reach.",
};

// the robot's error codes: [match, the state line, what to do, short form for past cleans]
const TROUBLE = [
  [/no_?progress/i, "It can't move on", "Clear what's in its way or lift it to open floor, then Resume", "got stuck, no progress"],
  [/undock/i, "It couldn't leave the dock", "Clear the space in front of the dock, then Resume", "couldn't leave the dock"],
  [/picked_?up|lifted/i, "It was picked up", "Put it back on the floor, then Resume", "was picked up"],
  [/brush/i, "The brush is stuck", "Turn it over and clear the brush of hair or string", "brush got stuck"],
  [/bin_?missing|bin_?out/i, "The bin is out", "Put the dust bin back in", "bin was out"],
  [/bin_?full|emptied/i, "The bin is full", "Empty the dust bin, then Resume", "bin was full"],
  [/lds|laser|rotation/i, "Its laser is blocked", "Check that nothing covers the turret on top", "laser was blocked"],
  [/stuck|wheel|hanging|bumper|tilt|fall|backdrop|cliff|trapped/i, "It's stuck", "Free it, then Resume", "got stuck"],
  [/return|base|exit|path|home/i, "It can't find the way home", "Carry it back to the dock", "couldn't get home"],
  [/battery|charg/i, "Battery trouble", "Put it back on the dock to charge", "battery trouble"],
];
// alerts the robot raises without stopping: a chip that a tap dismisses. Null = not worth a chip
const ALERTS = [
  [/return_?to_?(base|charge)|busy_?charging|thank|timer|schedule/i, null],
  [/bin_?full/i, "EMPTY THE BIN"],
  [/brush/i, "CHANGE THE BRUSH"],
  [/filter/i, "CHANGE THE FILTER"],
];

// ---------------- icons ----------------
const line = (box, body) => `<svg viewBox="0 0 ${box} ${box}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor"/></svg>',
  spot: line(28, '<rect x="4" y="4" width="20" height="20" rx="4" stroke-dasharray="3 3" stroke-linecap="butt"/><circle cx="14" cy="14" r="4.5"/>'),
  find: line(28, '<path d="M8 11.5a6 6 0 0 1 12 0c0 6 3 7 3 7H5s3-1 3-7"/><path d="M12 22a2.2 2.2 0 0 0 4 0"/><path d="M3.5 7.5 6 9M24.5 7.5 22 9"/>'),
  dock: line(28, '<path d="M5 22V9l9-5 9 5v13"/><path d="M10 22v-6h8v6"/><path d="M14 8v4m-2-2 2 2 2-2"/>'),
  history: line(28, '<path d="M5.2 10.5A9.5 9.5 0 1 1 4.5 15"/><path d="M4.5 5.5v5.2h5.2"/><path d="M14 9v5.3l3.6 2.2"/>'),
  weekly: line(28, '<rect x="4.5" y="6" width="19" height="17" rx="3"/><path d="M4.5 11.5h19M9.5 3.5v4.5M18.5 3.5v4.5"/><path d="m10.5 17 2.6 2.4 4.6-4.6"/>'),
  more: line(16, '<path d="m6 3 5 5-5 5"/>').replace("<svg", '<svg class="more"'),
  x: line(16, '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>'),
};
const BOT = `<svg viewBox="-24 -24 48 48"><g stroke="#fff" stroke-width="2" fill="#123a66">
  <path d="M0,-19A19,19 0 0 0 0,19L12,19Q17,19 17,14L17,-14Q17,-19 12,-19Z"/><circle class="eye" cx="-6" r="6"/>
  <path d="M11,-19V19" stroke-width="1.3"/></g></svg>`;

// ---------------- styles ----------------
// The upright layout is the block at the end. On the wide sheet the title block's frame is not here but in blockSvg,
// since its left end lies on the slope of the rolled-up paper.
const CSS = `
:host {
  display: block; position: relative; overflow: hidden; background: #1c140f;
  --ink: #fff; --ice: #e8f2fb; --soft: #cfe3f5; --blue: #9fc4e6; --lit: #ffe08a; --warn: #ffcf7d; --bad: #ff9b7d; --draft: #ffb3a3;
  --box: rgba(9, 32, 60, 0.55); --rule: rgba(232, 242, 251, 0.55);
  --arch: "Archivo", system-ui, sans-serif; --mono: "JetBrains Mono", ui-monospace, monospace; --sans: "Inter", system-ui, sans-serif;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
p, h2 { margin: 0; }
button { font: inherit; color: inherit; background: none; border: 0; border-radius: 0; padding: 0; margin: 0; cursor: pointer; text-align: left;
  -webkit-tap-highlight-color: transparent; transition: transform 0.12s ease, filter 0.12s ease, opacity 0.2s ease; }
button:disabled { cursor: default; }
.pressing { filter: brightness(1.25); transform: scale(0.97); }
.room.pressing, .scrim.pressing, .pop.pressing { filter: none; transform: none; }

.page {
  position: absolute; top: 0; left: 0; height: 810px; transform-origin: 0 0; overflow: hidden; isolation: isolate;
  font-family: var(--sans); line-height: 1.2; color: var(--ink); -webkit-user-select: none; user-select: none;
  background: repeating-linear-gradient(0deg, rgba(255, 214, 170, 0.035) 0 1px, transparent 1px 5px, rgba(0, 0, 0, 0.1) 5px 6px, transparent 6px 11px), linear-gradient(#2f2219, #1c140f);
}
/* the sheet on the desk, its end rolled up underneath: a picture whose middle stretches to the page's width. Plain blue
   stands in until it has loaded */
.paper { position: absolute; z-index: -1; inset: 0; border: 0 solid transparent; border-width: 0 60px 0 200px;
  border-image: url("${new URL("./sheet-wide.webp", FILES).href}") 0 120 0 400 fill / 0 60px 0 200px stretch;
  background: linear-gradient(#123c6b, #123c6b) 8px 17px / calc(100% - 17px) calc(100% - 26px) no-repeat border-box; }
.grid { position: absolute; z-index: -1; inset: 0 0 9px; overflow: hidden; }
.grid svg { display: block; width: 100%; height: 100%; overflow: visible; fill: none; }
.lab { display: block; font: 700 12px/1.2 var(--arch); letter-spacing: 0.18em; color: var(--blue); white-space: nowrap; }

/* ---------- the plan ---------- */
.plan { position: absolute; inset: 0; }
svg.bp { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
.names { pointer-events: none; }
.room { fill: transparent; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.floor { fill: var(--lit); fill-opacity: 0; transition: fill-opacity 0.35s ease; }
.floor.on { fill-opacity: 0.17; }
.edge { fill: none; stroke: var(--lit); stroke-width: 3.4; stroke-linejoin: round; opacity: 0; transition: opacity 0.35s ease; }
.edge.on { opacity: 1; }
text { text-anchor: middle; paint-order: stroke; stroke: #123a66; stroke-width: 6; stroke-linejoin: round; fill: #fff; }
text.dim { font: 600 14px var(--mono); fill: #dcecfa; stroke: none; }
.names .n { font: 800 21px var(--arch); font-stretch: 88%; letter-spacing: 0.1em; }
.names .t { font: 600 15px var(--mono); fill: #bcd9f2; stroke-width: 5; }
.names .on text { stroke: #34526a; }
.names .on .t { fill: var(--lit); }
.empty { position: absolute; left: 190px; right: 220px; top: 38%; text-align: center; font: 500 18px/1.5 var(--sans); color: var(--soft); transform: translateY(-50%); }
.bot { position: absolute; left: 0; top: 0; width: 0; height: 0; pointer-events: none; will-change: transform; }
.bot svg { display: block; overflow: visible; }
.bot.offline { opacity: 0.45; }
.bot.error g { stroke: var(--bad); }
.bot.paused .eye { stroke: var(--warn); }

/* spot, find me, dock */
.side { position: absolute; right: 24px; bottom: 230px; display: flex; flex-direction: column; gap: 14px; }
.side button { width: 84px; height: 84px; border: 1.5px solid rgba(232, 242, 251, 0.75); border-radius: 50%; background: rgba(9, 32, 60, 0.45);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; }
.side svg { width: 26px; height: 26px; }
.side b { font: 700 11px/1.2 var(--arch); letter-spacing: 0.08em; }
.side button:disabled { opacity: 0.4; }
.side .hot { border-color: var(--lit); color: var(--lit); }
.busy svg { animation: wait 1.6s ease-in-out infinite; }
@keyframes wait { 50% { opacity: 0.35; } }

.note { position: absolute; left: 64px; right: 24px; bottom: 181px; height: 34px; display: flex; align-items: center; justify-content: center;
  font: 600 15.5px/1.2 var(--sans); color: var(--soft); white-space: nowrap; }
:host(:not([phone])) .note.bad { left: 52px; }
.note.bad { color: #3b1208; }
:host([phone]) .note.bad { background: var(--bad); }
.note.alert button { display: flex; align-items: center; gap: 10px; height: 34px; padding: 0 14px; border: 1.5px solid var(--warn); color: var(--warn);
  background: rgba(9, 32, 60, 0.7); font: 700 13px/1 var(--arch); letter-spacing: 0.12em; }
.note.alert svg { width: 13px; height: 13px; }

/* ---------- the title block ---------- */
.tb { position: absolute; left: 52px; right: 24px; bottom: 22px; height: 152px; display: grid; border: 2px solid transparent; }
.tb > div { min-width: 0; border-right: 1.5px solid var(--rule); }
.tb > .big { border: 0; }
:host(:not([phone])) .tb > .big { margin: -2px -2px -2px 0; border: 2px solid var(--ice); border-left: 0; }
.st { padding: 15px 14px 0 16px; }
.st b { display: block; margin-top: 8px; font: 800 26px/1.05 var(--arch); font-stretch: 78%; white-space: nowrap; }
.st b.long { font-size: 21px; white-space: normal; }
.st p { margin-top: 9px; font: 600 14px/1.25 var(--mono); color: var(--soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: -0.02em; }
.st p.dim { margin-top: 5px; color: var(--blue); }
/* letters on the roll's slope, bent one by one (bendWords). The lines cut off what is too long, so they need room above for the lift */
.bent { white-space: nowrap; }
.bent i { display: inline-block; font-style: normal; transform-origin: 0 0; }
.st .long ~ p { margin-top: 5px; }
.st .long ~ p.dim { margin-top: 2px; }
:host(:not([phone])) .st p { position: relative; top: -7px; padding-top: 7px; margin-bottom: -7px; }
.warn { color: var(--warn); }
.rows { display: grid; grid-auto-rows: 1fr; }
.rows > * { min-width: 0; padding: 0 14px 0 16px; display: flex; align-items: center; gap: 12px; }
.rows > * + * { border-top: 1.5px solid var(--rule); }
.links svg { flex: none; width: 24px; height: 24px; color: var(--blue); }
.links span { min-width: 0; }
.links b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; margin-top: 4px; font: 600 15.5px/1.2 var(--sans); }
.links .lab, .opt .lab { font-size: 11px; letter-spacing: 0.14em; }
.links .more { width: 16px; height: 16px; margin-left: auto; }
:host(:not([phone])) .links span { margin-right: -6px; }
:host(:not([phone])) .links .more { margin-right: -4px; }
/* power and route: the buttons take taps over the whole height below their header */
.rows .opt { flex-direction: column; align-items: stretch; justify-content: center; gap: 6px; padding-right: 14px; }
.opt .o { display: flex; gap: 6px; }
.opt button { position: relative; flex: 1 1 auto; height: 34px; padding: 0 4px; font: 700 13px/1 var(--arch); letter-spacing: 0.04em; color: #a9c9e6; white-space: nowrap;
  text-align: center; box-shadow: inset 0 0 0 1px rgba(232, 242, 251, 0.3); }
.opt .even button { flex-basis: 0; }
.opt button::after { content: ""; position: absolute; inset: -5px -3px -11px; }
.opt .on { color: #fff; background: rgba(255, 255, 255, 0.1); box-shadow: inset 0 0 0 1.5px #fff; }
.opt button:disabled { opacity: 0.45; }
.opts.later .o { opacity: 0.55; }

.big { display: grid; grid-template-columns: 1fr; }
.big.two { grid-template-columns: 1fr 84px; }
.cta { display: flex; align-items: center; gap: 14px; padding: 0 16px 0 18px; background: #f2f8fd; color: #0d2f57; }
.cta svg { flex: none; width: 44px; height: 44px; }
.cta span { min-width: 0; }
.cta b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; font: 800 25px/1.04 var(--arch); font-stretch: 74%; }
.cta small { display: block; margin-top: 8px; font: 600 14px/1.2 var(--mono); color: #3e648c; white-space: nowrap; }
.cta.pause { background: var(--warn); color: #3a2400; }
.cta.pause small { color: #7a5a20; }
.two .cta { gap: 8px; padding: 0 10px 0 12px; }
.cta:disabled { background: rgba(232, 242, 251, 0.16); color: rgba(232, 242, 251, 0.5); }
.cta:disabled small { color: rgba(232, 242, 251, 0.4); }
.stop { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; font: 700 12px/1.2 var(--arch); letter-spacing: 0.14em; }
.stop svg { width: 28px; height: 28px; }

/* ---------- popups ---------- */
.scrim { position: absolute; inset: 0; z-index: 5; display: grid; place-items: center; background: rgba(5, 18, 35, 0.74); }
.pop { width: 700px; max-height: calc(100% - 24px); overflow-y: auto; padding: 24px 28px 26px; border: 2px solid var(--ice); background: #113761; box-shadow: 0 34px 80px rgba(0, 0, 0, 0.5); }
.pop.history { width: 930px; }
.pop.spot { width: 520px; }
.pop header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px; }
.pop h2 { font: 800 30px/1.1 var(--arch); font-stretch: 78%; }
.hr { display: flex; align-items: center; gap: 18px; }
.x { width: 46px; height: 46px; border: 1.5px solid var(--rule); border-radius: 50%; display: grid; place-items: center; }
.x svg { width: 20px; height: 20px; }
.foot { margin-top: 18px; font: 500 15px/1.4 var(--sans); color: var(--soft); }
.foot b { color: #fff; font-weight: 600; }

.tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
.tile { padding: 12px 14px 13px; border: 1.5px solid rgba(232, 242, 251, 0.3); background: rgba(9, 32, 60, 0.42); min-width: 0; }
.tile canvas { display: block; margin: 0 auto; }
.tw { position: relative; margin-top: 9px; min-width: 0; }
.tw b { display: flex; justify-content: space-between; gap: 8px; font: 700 17px/1.2 var(--sans); white-space: nowrap; }
.tw i { font: 500 14.5px/1.4 var(--mono); color: var(--blue); }
.tw span { display: flex; justify-content: space-between; gap: 10px; margin-top: 4px; font: 500 15px/1.2 var(--sans); color: var(--soft); white-space: nowrap; }
.tw span u { min-width: 0; overflow: hidden; text-overflow: ellipsis; text-decoration: none; }
.tw em { font: 700 14.5px/1.25 var(--mono); color: #fff; }
.tw small { display: block; margin-top: 4px; font: 600 13.5px/1.2 var(--sans); color: #a9bccd; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tile.bad small { color: var(--bad); }

.toggle { position: relative; width: 62px; height: 36px; border-radius: 99px; border: 1.5px solid var(--rule); background: rgba(9, 32, 60, 0.5); transition: background 0.2s ease; }
.toggle::after { content: ""; position: absolute; left: 4px; top: 4px; width: 25px; height: 25px; border-radius: 50%; background: var(--blue); transition: transform 0.2s ease, background 0.2s ease; }
.toggle.on { background: rgba(255, 224, 138, 0.3); border-color: var(--lit); }
.toggle.on::after { transform: translateX(26px); background: var(--lit); }
.toggle:disabled { opacity: 0.4; }
.days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 8px; margin: 10px 0 22px; }
.places { display: grid; gap: 8px; margin: 10px 0 22px; }
.days button, .places button { min-width: 0; height: 58px; padding: 0 4px; text-align: center; border: 1.5px solid rgba(232, 242, 251, 0.35); font: 700 15px/1.1 var(--arch); letter-spacing: 0.05em; color: #a9c9e6; }
.places button { font-size: 13.5px; font-stretch: 88%; overflow: hidden; }
.days .on, .places .on { color: var(--lit); border-color: var(--lit); background: rgba(255, 224, 138, 0.12); }
.days .draft, .places .draft, .v.draft { color: var(--draft); border-color: var(--draft); }
.days button:disabled, .places button:disabled { opacity: 0.5; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.v { display: block; margin-top: 6px; font: 800 42px/1 var(--mono); letter-spacing: -0.03em; white-space: nowrap; }
.steps { display: flex; gap: 10px; }
.steps button { width: 72px; height: 62px; border: 1.5px solid var(--rule); text-align: center; font: 500 28px/1 var(--sans); }
.steps button:disabled { opacity: 0.35; }
.list { margin: 0; padding: 0; list-style: none; }
.list li { display: grid; grid-template-columns: 58px 104px 1fr auto; align-items: center; min-height: 44px; border-top: 1.5px solid rgba(232, 242, 251, 0.3); font: 500 16px/1.2 var(--sans); }
.list b { font-weight: 700; }
.list i { font: 600 15.5px/1.2 var(--mono); color: var(--soft); }
.list em { font: 700 12.5px/1 var(--arch); letter-spacing: 0.08em; color: var(--blue); }
.go { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; height: 66px; margin-top: 20px; background: #f2f8fd; color: #0d2f57;
  font: 800 22px/1 var(--arch); font-stretch: 78%; letter-spacing: 0.04em; }
.go svg { width: 30px; height: 30px; }
.go:disabled { opacity: 0.4; }

.toast { position: absolute; left: 50%; bottom: 190px; transform: translateX(-50%); margin: 0; padding: 14px 24px; border-radius: 24px; z-index: 9;
  background: #f2efe8; color: #151619; font: 600 18px/1.3 var(--sans); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5); white-space: nowrap; }

/* ---------- upright (a phone, or any card up to ${PHONE_MAX}px wide): the title block becomes a column below the plan ---------- */
:host([phone]) { overflow: clip; }
:host([phone]) .page { position: relative; display: flex; flex-direction: column; padding: 46px 0 26px; overflow: visible; }
/* here the sheet unrolls downwards: the picture's middle stretches to the page's length, its ends keep their size */
:host([phone]) .paper { border-width: 200px 0 60px;
  border-image: url("${new URL("./sheet-tall.webp", FILES).href}") 400 0 120 fill / 200px 0 60px stretch;
  background: linear-gradient(#123c6b, #123c6b) 12px 8px / calc(100% - 19px) calc(100% - 17px) no-repeat border-box; }
:host([phone]) .plan { position: relative; inset: auto; width: ${PHONE_W}px; overflow: hidden; }
:host([phone]) .names .t { font-size: 16px; }
:host([phone]) .empty { left: 60px; right: 60px; }
:host([phone]) .side { position: static; order: 2; flex-direction: row; justify-content: center; gap: 34px; margin: 6px 0 18px; }
:host([phone]) .side button { width: 92px; height: 92px; }
:host([phone]) .side b { font-size: 12.5px; }
:host([phone]) .note { position: static; order: 1; height: auto; min-height: 38px; margin: 0 16px 12px; padding: 9px 12px; white-space: normal; text-wrap: balance; text-align: center; font-size: 17px; }
:host([phone]) .note.alert { padding: 0; }
:host([phone]) .tb { position: static; order: 3; height: auto; margin: 0 16px; grid-template-columns: 1fr !important; border-color: var(--ice); background: var(--box); }
:host([phone]) .tb > div { border-right: 0; border-bottom: 1.5px solid var(--rule); }
:host([phone]) .tb > .big { order: -1; min-height: 112px; }
:host([phone]) .st { order: -2; padding: 16px 18px 17px; }
:host([phone]) .st b, :host([phone]) .st b.long { font-size: 32px; }
:host([phone]) .st p { font-size: 17px; }
:host([phone]) .rows > * { min-height: 76px; padding: 0 18px; }
:host([phone]) .links { order: 5; }
:host([phone]) .links b { font-size: 18px; }
:host([phone]) .rows .opt { gap: 9px; padding: 14px 18px 16px; }
:host([phone]) .opt button { height: 50px; font-size: 15.5px; }
:host([phone]) .links .lab, :host([phone]) .opt .lab, :host([phone]) .lab { font-size: 13px; }
:host([phone]) .cta b { font-size: 29px; }
:host([phone]) .cta small { font-size: 16px; }
:host([phone]) .big.two { grid-template-columns: 1fr 124px; }
:host([phone]) .tb > .links { border-bottom: 0; }
:host([phone]) .scrim { position: fixed; }
:host([phone]) .pop, :host([phone]) .pop.history, :host([phone]) .pop.spot { width: 488px; padding: 20px 20px 22px; }
:host([phone]) .tiles { grid-template-columns: 1fr; gap: 10px; }
:host([phone]) .tile { display: grid; grid-template-columns: 146px 1fr; align-items: center; gap: 18px; }
:host([phone]) .tw { margin: 0; }
:host([phone]) .tw b { font-size: 20px; }
:host([phone]) .tw span { font-size: 17px; margin-top: 9px; }
:host([phone]) .tw small { font-size: 16px; margin-top: 7px; white-space: normal; }
:host([phone]) .places { grid-template-columns: 1fr 1fr !important; }
:host([phone]) .places button { height: 52px; font-size: 15px; }
:host([phone]) .days { gap: 5px; }
:host([phone]) .days button { font-size: 14px; letter-spacing: 0; }
:host([phone]) .foot { font-size: 16.5px; }
:host([phone]) .toast { position: fixed; bottom: 30px; width: max-content; max-width: 92%; white-space: normal; font-size: 17px; padding: 12px 20px; text-align: center; }
`;

// ---------------- small helpers ----------------
const INVALID = new Set(["unknown", "unavailable", "", "none", "None"]);
const online = s => Boolean(s && !INVALID.has(String(s.state)));
const num = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const plain = name => String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const hashOf = text => { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0; return h.toString(36); };
const listWords = a => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const hhmm = mins => `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
const minsOf = t => {
  const [h, m] = String(t || "").split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};
const trouble = code => TROUBLE.find(([re]) => re.test(code || ""));
const humanize = code => String(code || "").replace(/^UI_(ERROR|ALERT)_/i, "").replace(/^NAVIGATION_/i, "").replace(/_/g, " ")
  .replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().trim();
// "an hour", "40 min", "1 h 20 min"
function durationWords(m) {
  if (m >= 52 && m <= 68) return "an hour";
  if (m < 60) return `${Math.max(5, Math.round(m / 5) * 5)} min`;
  const all = Math.round(m / 5) * 5, h = Math.floor(all / 60), r = all % 60;
  return r ? `${h} h ${r} min` : `${h} hours`;
}
function batteryWords(p) {
  if (p >= 20 && p < 28) return "a quarter";
  if (p >= 28 && p <= 38) return "a third";
  if (p >= 45 && p <= 55) return "half";
  return `${Math.round(p / 5) * 5}%`;
}
// put new markup in place without rebuilding what stays the same, so a button held down is never taken from under the finger
function morph(el, html) {
  const next = document.createElement("template");
  next.innerHTML = html;
  const sync = (a, b) => {
    if (a.childNodes.length !== b.childNodes.length || [...a.childNodes].some((n, i) => n.nodeName !== b.childNodes[i].nodeName)) {
      a.replaceChildren(...b.childNodes);
      return;
    }
    [...a.childNodes].forEach((n, i) => {
      const m = b.childNodes[i];
      if (n.nodeType !== 1) { if (n.nodeValue !== m.nodeValue) n.nodeValue = m.nodeValue; return; }
      const held = n.classList.contains("pressing");
      for (const at of [...n.attributes]) if (!m.hasAttribute(at.name)) n.removeAttribute(at.name);
      for (const at of m.attributes) if (n.getAttribute(at.name) !== at.value) n.setAttribute(at.name, at.value);
      if (held) n.classList.add("pressing");
      sync(n, m);
    });
  };
  sync(el, next.content);
}

// ---------------- the plan's geometry ----------------
// Points are [x, y] in cells of the robot's map: x to the right, y down.
const boundsOf = shapes => {
  const all = shapes.flat(), xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const areaOf = pts => pts.reduce((sum, [x, y], i) => { const [a, b] = pts[(i + 1) % pts.length]; return sum + x * b - a * y; }, 0) / 2;
const middleOf = pts => [0, 1].map(i => pts.reduce((sum, p) => sum + p[i], 0) / pts.length);
const inside = (pts, x, y) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [a, b] = pts[i], [d, e] = pts[j];
    if (b > y !== e > y && x < (d - a) * (y - b) / (e - b) + a) c = !c;
  }
  return c;
};
const FACES = { right: 0, down: 90, left: 180, up: 270 };

// The plan from the card's configuration, checked and tidied: outlines run clockwise, and walls that miss each other by
// less than a cell are put on one line, so rooms that should touch do.
function readPlan(raw) {
  if (!raw) return null;
  const fail = text => { throw new Error(`The blueprint's plan: ${text}`); };
  const point = (p, what) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(v => typeof v === "number" && Number.isFinite(v))) fail(`${what} has a point that isn't [x, y]`);
    return [...p];
  };
  const shape = (pts, what) => {
    if (!Array.isArray(pts) || pts.length < 3) fail(`${what} needs an outline of at least 3 points`);
    const out = pts.map(p => point(p, what)).filter((p, i, all) => { const q = all[(i || all.length) - 1]; return p[0] !== q[0] || p[1] !== q[1]; });
    return areaOf(out) < 0 ? out.reverse() : out;
  };
  if (!Array.isArray(raw.rooms) || !raw.rooms.length) fail("“rooms” is missing");
  const seen = {};
  const rooms = raw.rooms.map((r, i) => {
    const name = String(r?.name || `Room ${i + 1}`), id = plain(name);
    seen[id] = (seen[id] || 0) + 1;
    return { key: seen[id] > 1 ? `${id} ${seen[id]}` : id, name, zone: r.zone === false ? null : String(r.zone || name), outline: shape(r.outline, name), label: r.label || null };
  });
  const solid = (raw.solid || []).map((s, i) => shape(s, `solid ${i + 1}`));
  for (const axis of [0, 1]) {
    const all = [...rooms.map(r => r.outline), ...solid].flat().sort((a, b) => a[axis] - b[axis]);
    for (let i = 0; i < all.length;) {
      let j = i;
      while (j < all.length && all[j][axis] - all[i][axis] <= 0.6) j++;
      const level = all[i][axis];
      all.slice(i, j).forEach(p => { p[axis] = level; });
      i = j;
    }
  }
  const dock = raw.dock ? { at: point(raw.dock.at, "dock"), faces: FACES[raw.dock.faces] ?? num(raw.dock.faces) ?? 0 } : null;
  const turn = typeof raw.turn === "number" ? { wide: raw.turn, tall: raw.turn } : raw.turn || {};
  for (const v of Object.values(turn)) if (![0, 90, 180, 270].includes(v)) fail("“turn” can be 0, 90, 180 or 270");
  const cell = num(raw.map?.cell_cm) || 4, w = num(raw.map?.width), h = num(raw.map?.height);
  // `tilt`: how many degrees the robot's map is turned clockwise against the walls. The plan is drawn straight, as if the
  // map were turned back around its middle; `fit` is what puts a point of the map on the plan: [cos, sin, x, y]
  const tilt = (num(raw.map?.tilt) || 0) * Math.PI / 180, c = Math.cos(tilt), s = -Math.sin(tilt), mx = w / 2, my = h / 2;
  return {
    w, h, cell, fit: tilt ? [c, s, mx - c * mx + s * my, my - s * mx - c * my] : [1, 0, 0, 0], dock, turn, rooms, solid, marks: (raw.marks || []).map(p => point(p, "marks")),
    box: boundsOf(rooms.map(r => r.outline)), hash: hashOf(JSON.stringify([raw.map, dock, rooms, solid])),
  };
}

// The edge of a region as closed loops, the region always to the right of the way they run. `lines` are all the lines
// where it can begin or end, has(x, y) tells whether a point belongs to it.
function trace(lines, has) {
  const nodes = new Map();
  const node = p => {     // one and the same point for everything that meets there
    const cx = Math.round(p[0] * 20), cy = Math.round(p[1] * 20);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const n = nodes.get(`${cx + i},${cy + j}`);
      if (n && Math.hypot(n[0] - p[0], n[1] - p[1]) < 0.05) return n;
    }
    nodes.set(`${cx},${cy}`, p);
    return p;
  };
  const boxes = lines.map(l => boundsOf([l])), pieces = new Map();
  lines.forEach(([a, b], i) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), box = boxes[i], cuts = [0, 1];
    if (len < 0.05) return;
    lines.forEach(([c, d], j) => {
      const o = boxes[j];
      if (i === j || o[0] > box[2] + 0.1 || o[2] < box[0] - 0.1 || o[1] > box[3] + 0.1 || o[3] < box[1] - 0.1) return;
      const ex = d[0] - c[0], ey = d[1] - c[1], cross = dx * ey - dy * ex;
      if (Math.abs(cross) < 1e-6 * len * Math.hypot(ex, ey)) {
        for (const p of [c, d]) {
          if (Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len < 0.05) cuts.push(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len));
        }
      } else {
        const u = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / cross;
        if (u > -0.01 && u < 1.01) cuts.push(((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / cross);
      }
    });
    const at = cuts.filter(t => t >= 0 && t <= 1).sort((s, t) => s - t);
    for (let n = 0; n + 1 < at.length; n++) {
      if ((at[n + 1] - at[n]) * len < 0.05) continue;
      const mid = (at[n] + at[n + 1]) / 2, mx = a[0] + dx * mid, my = a[1] + dy * mid, ox = -dy / len * 0.03, oy = dx / len * 0.03;
      const right = has(mx + ox, my + oy);
      if (right === has(mx - ox, my - oy)) continue;
      const p = node([a[0] + dx * at[n], a[1] + dy * at[n]]), q = node([a[0] + dx * at[n + 1], a[1] + dy * at[n + 1]]);
      if (p === q) continue;
      const [from, to] = right ? [p, q] : [q, p];
      if (!pieces.has(from)) pieces.set(from, new Set());
      pieces.get(from).add(to);
    }
  });
  const loops = [];
  for (const [start, ways] of pieces) {
    while (ways.size) {
      const loop = [start];
      let was = start, now = ways.values().next().value;
      ways.delete(now);
      while (now !== start && loop.length < 5000) {
        loop.push(now);
        const next = [...(pieces.get(now) || [])];
        if (!next.length) break;
        // where two corners touch, take the sharpest turn to the right, so each loop stays with its own part
        const turnTo = q => (Math.atan2(q[1] - now[1], q[0] - now[0]) - Math.atan2(was[1] - now[1], was[0] - now[0]) + 4 * Math.PI) % (2 * Math.PI);
        const go = next.reduce((best, q) => (turnTo(q) > turnTo(best) ? q : best));
        pieces.get(now).delete(go);
        was = now;
        now = go;
      }
      const corners = loop.filter((p, i) => {
        const a = loop[(i + loop.length - 1) % loop.length], b = loop[(i + 1) % loop.length];
        return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 0.02 * Math.hypot(b[0] - a[0], b[1] - a[1]);
      });
      if (corners.length > 2) loops.push(corners);
    }
  }
  return loops;
}
const edgesOf = pts => pts.map((p, i) => [p, pts[(i + 1) % pts.length]]);

// The walls around the rooms, `wide` cells thick: a band along the outside of every room, the gaps between rooms that are
// too narrow to be anything but wall, and the blocks that touch a wall. Blocks in the open are the islands.
function wallsOf(plan, wide, tries = 0) {
  const rooms = plan.rooms.map(r => r.outline), fill = FILL_CM / plan.cell, blocks = [], edges = [];
  for (const pts of rooms) {
    const sides = edgesOf(pts).map(([a, b]) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return { a, b, len, d: [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n: [(b[1] - a[1]) / len, (a[0] - b[0]) / len] };
    });
    sides.forEach((s, i) => {
      const { a, b, n } = s, next = sides[(i + 1) % sides.length], out = (p, m, k = 1) => [p[0] + m[0] * wide * k, p[1] + m[1] * wide * k];
      blocks.push([a, b, out(b, n), out(a, n)]);
      if (s.d[0] * next.d[1] - s.d[1] * next.d[0] > 1e-6) {        // an outward corner: fill it to a point
        const dot = n[0] * next.n[0] + n[1] * next.n[1];
        const tip = dot > -0.8 ? [out(b, [n[0] + next.n[0], n[1] + next.n[1]], 1 / (1 + dot))] : [];
        blocks.push([b, out(b, n), ...tip, out(b, next.n)]);
      }
      edges.push(s);
    });
  }
  // two walls that face each other across a narrow gap
  edges.forEach((s, i) => edges.forEach((t, j) => {
    if (j <= i || s.n[0] * t.n[0] + s.n[1] * t.n[1] > -0.999) return;
    const gap = (t.a[0] - s.a[0]) * s.n[0] + (t.a[1] - s.a[1]) * s.n[1];
    if (gap < 0.05 || gap > fill) return;
    const along = p => (p[0] - s.a[0]) * s.d[0] + (p[1] - s.a[1]) * s.d[1];
    const from = Math.max(0, Math.min(along(t.a), along(t.b))), to = Math.min(s.len, Math.max(along(t.a), along(t.b)));
    if (to - from < 0.5) return;
    // as far beyond both ends as a wall is thick, to meet the walls round the corner; a door there stays open, being floor
    const at = (u, v) => [s.a[0] + s.d[0] * u + s.n[0] * v, s.a[1] + s.d[1] * u + s.n[1] * v], a = from - wide, b = to + wide;
    blocks.push([at(a, 0), at(b, 0), at(b, gap), at(a, gap)]);
  }));
  const inRoom = (x, y) => rooms.some(r => inside(r, x, y));
  // a block stands in the open when all of its edge is floor
  const open = s => edgesOf(s).every(([a, b]) => [0, 0.25, 0.5, 0.75].every(t => {
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    return [[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]].every(([i, j]) => inRoom(x + i, y + j));
  }));
  const islands = plan.solid.filter(open), attached = plan.solid.filter(s => !islands.includes(s));
  const boxes = blocks.map(b => boundsOf([b]));
  const inBlock = (x, y) => blocks.some((b, i) => x >= boxes[i][0] && x <= boxes[i][2] && y >= boxes[i][1] && y <= boxes[i][3] && inside(b, x, y));
  const loops = trace([...rooms, ...blocks, ...attached].flatMap(edgesOf), (x, y) => attached.some(s => inside(s, x, y)) || (!inRoom(x, y) && inBlock(x, y)));
  // a sliver of nothing between two walls is wall as well
  const walls = loops.filter(l => {
    const around = edgesOf(l).reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
    return areaOf(l) > 0 || 2 * -areaOf(l) / around > 1.2;
  });
  // lines that all but coincide can lead the way round astray. So look beside every room's edge: when there isn't floor
  // on the one side and wall on the other, draw the walls again, a hair thicker
  const inWall = (x, y) => walls.filter(l => inside(l, x, y)).length % 2 === 1;
  const astray = edges.some(({ a, b, n, len }) => len > 4 && [0.1, 0.5, 0.9].some(t => {
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, i = [x - n[0] * 0.2, y - n[1] * 0.2], o = [x + n[0] * 0.2, y + n[1] * 0.2];
    return inWall(...i) !== attached.some(s => inside(s, ...i)) || !(inWall(...o) || inRoom(...o));
  }));
  if (astray && tries < 12) return wallsOf(plan, wide * 1.007, tries + 1);
  const floors = Object.fromEntries(plan.rooms.map(r => {
    const near = plan.solid.filter(s => edgesOf(s).some(([a, b]) => [0.02, 0.5, 0.98].some(t => inside(r.outline, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))));
    return [r.key, near.length ? trace([r.outline, ...near].flatMap(edgesOf), (x, y) => inside(r.outline, x, y) && !near.some(s => inside(s, x, y))) : [r.outline]];
  }));
  return { walls, islands, floors, ground: trace(rooms.flatMap(edgesOf), inRoom) };
}
// the parts of one outline that lie inside another
function partsInside(one, other) {
  return edgesOf(one).flatMap(([a, b]) => {
    const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], cuts = [0, 1];
    for (const [c, d] of edgesOf(other)) {
      const side = p => (d[0] - c[0]) * (p[1] - c[1]) - (d[1] - c[1]) * (p[0] - c[0]), t = side(a) / (side(a) - side(b));
      if (t > 0 && t < 1) cuts.push(t);
    }
    cuts.sort((p, q) => p - q);
    return cuts.slice(1).map((t, i) => [cuts[i], t]).filter(([p, q]) => (q - p) * Math.hypot(b[0] - a[0], b[1] - a[1]) > 1 && inside(other, ...at((p + q) / 2))).map(([p, q]) => [at(p), at(q)]);
  });
}
// where two rooms meet without a wall: [[from, to], ...], drawn dashed. Outlines of a real plan share a line there; the
// robot's own zones, which stand in when there is no plan, may overlap instead
function openingsOf(rooms) {
  const out = [];
  rooms.forEach((r, i) => rooms.slice(i + 1).forEach(o => {
    const shared = [];
    for (const [a, b] of edgesOf(r.outline)) for (const [c, d] of edgesOf(o.outline)) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      const off = p => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux), along = p => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
      if (off(c) > 0.05 || off(d) > 0.05) continue;
      const from = Math.max(0, Math.min(along(c), along(d))), to = Math.min(len, Math.max(along(c), along(d)));
      if (to - from > 1) shared.push([[a[0] + ux * from, a[1] + uy * from], [a[0] + ux * to, a[1] + uy * to]]);
    }
    // one line where the outline only has an extra point on the way
    const lines = [];
    for (const s of shared) {
      const to = lines.find(l => [[1, 0], [0, 1]].some(([i, j]) => Math.hypot(l[i][0] - s[j][0], l[i][1] - s[j][1]) < 0.05)
        && Math.abs((l[1][0] - l[0][0]) * (s[1][1] - s[0][1]) - (l[1][1] - l[0][1]) * (s[1][0] - s[0][0])) < 0.05);
      if (!to) lines.push(s);
      else if (Math.hypot(to[1][0] - s[0][0], to[1][1] - s[0][1]) < 0.05) to[1] = s[1];
      else to[0] = s[0];
    }
    if (!lines.length) {
      const length = parts => parts.reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
      lines.push(...([partsInside(r.outline, o.outline), partsInside(o.outline, r.outline)].filter(p => p.length).sort((p, q) => length(p) - length(q))[0] || []));
    }
    out.push(...lines);
  }));
  return out;
}

const pathOf = (pts, t) => `M${pts.map(p => t(p[0], p[1]).map(v => v.toFixed(1)).join(",")).join("L")}Z`;
const pathsOf = (shapes, t) => shapes.map(s => pathOf(s, t)).join("");
// a dashed line that begins and ends with a full dash, so it always reaches both walls
const dashed = ([x1, y1], [x2, y2]) => {
  const len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(2, Math.round((len + 7) / 18)), d = len / (n + (n - 1) * 0.62);
  return `<path d="M${x1.toFixed(1)},${y1.toFixed(1)}L${x2.toFixed(1)},${y2.toFixed(1)}" stroke-dasharray="${d.toFixed(2)} ${(d * 0.62).toFixed(2)}"/>`;
};
// the plan turned clockwise, with the home's own corner at 0,0: [there, back]
function turned([x0, y0, x1, y1], deg) {
  return {
    0: [(x, y) => [x - x0, y - y0], (u, v) => [u + x0, v + y0]],
    90: [(x, y) => [y1 - y, x - x0], (u, v) => [v + x0, y1 - u]],
    180: [(x, y) => [x1 - x, y1 - y], (u, v) => [x1 - u, y1 - v]],
    270: [(x, y) => [y - y0, x1 - x], (u, v) => [x1 - v, u + y0]],
  }[deg];
}
// calls put(column, row) for every square of a grid (its corner at x0, y0, squares of `step`) whose middle is in the shape
function scan(pts, x0, y0, step, w, h, put) {
  for (let r = 0; r < h; r++) {
    const y = y0 + (r + 0.5) * step, cuts = [];
    for (const [[a, b], [c, d]] of edgesOf(pts)) if (b > y !== d > y) cuts.push(a + (y - b) * (c - a) / (d - b));
    cuts.sort((s, t) => s - t);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const to = Math.min(w - 1, Math.floor((cuts[i + 1] - x0) / step - 0.5));
      for (let c = Math.max(0, Math.ceil((cuts[i] - x0) / step - 0.5)); c <= to; c++) put(c, r);
    }
  }
}

// Where a room's name goes: halfway between the walls both ways. A label of w × h px that doesn't fit there (an island in
// the middle, say) goes to the middle of the roomiest place that holds it. Returns null when there is none, else the
// middle and how much floor there is from left to right.
function labelSpot(room, solids, avoid, w, h) {
  const S = 2, [x0, y0, x1, y1] = boundsOf([room]), nx = Math.ceil((x1 - x0) / S), ny = Math.ceil((y1 - y0) / S);
  const grid = shapes => {
    const free = new Uint8Array(nx * ny);
    scan(room, x0, y0, S, nx, ny, (c, r) => { free[r * nx + c] = 1; });
    shapes.forEach(s => scan(s, x0, y0, S, nx, ny, (c, r) => { free[r * nx + c] = 0; }));
    // how far the open floor goes from each square: to the left, right, up and down
    const L = new Int16Array(nx * ny), R = new Int16Array(nx * ny), U = new Int16Array(nx * ny), D = new Int16Array(nx * ny);
    for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
      const i = r * nx + c;
      if (free[i]) { L[i] = c && free[i - 1] ? L[i - 1] : c; U[i] = r && free[i - nx] ? U[i - nx] : r; }
    }
    for (let r = ny - 1; r >= 0; r--) for (let c = nx - 1; c >= 0; c--) {
      const i = r * nx + c;
      if (free[i]) { R[i] = c < nx - 1 && free[i + 1] ? R[i + 1] : c + 1; D[i] = r < ny - 1 && free[i + nx] ? D[i + nx] : r + 1; }
    }
    return { free, L, R, U, D };
  };
  const all = grid(solids), clear = avoid.length ? grid([...solids, ...avoid]) : all;
  // the open floor to both sides of a point, for the rows a label of that height would cover
  const spanX = (g, c, r, half) => {
    let lo = 0, hi = nx;
    for (let k = Math.round(r - half); k <= Math.round(r + half); k++) {
      const i = k * nx + Math.round(c);
      if (k < 0 || k >= ny || !g.free[i]) return null;
      lo = Math.max(lo, g.L[i]); hi = Math.min(hi, g.R[i]);
    }
    return [lo, hi];
  };
  const spanY = (g, c, r, half) => {
    let lo = 0, hi = ny;
    for (let k = Math.round(c - half); k <= Math.round(c + half); k++) {
      const i = Math.round(r) * nx + k;
      if (k < 0 || k >= nx || !g.free[i]) return null;
      lo = Math.max(lo, g.U[i]); hi = Math.min(hi, g.D[i]);
    }
    return [lo, hi];
  };
  const hw = w / 2 / S, hh = h / 2 / S;
  const search = (g, halfW, halfH) => {
    let best = null;
    for (let r = 3; r < ny; r += 9) for (let c = 3; c < nx; c += 9) {
      let x = c, y = r, a, b;
      for (let n = 0; n < 30; n++) {
        a = spanX(g, x, y, halfH);
        if (!a) break;
        const to = (a[0] + a[1] - 1) / 2;
        b = spanY(g, to, y, halfW);
        if (!b) break;
        const down = (b[0] + b[1] - 1) / 2, still = Math.abs(to - x) < 0.6 && Math.abs(down - y) < 0.6;
        x = to; y = down;
        if (still) break;
      }
      if (!a || !b) continue;
      const roomX = spanX(clear, x, y, hh), size = (a[1] - a[0]) * (b[1] - b[0]);
      if (!roomX || roomX[0] > x - hw || roomX[1] - 1 < x + hw) continue;
      if (!best || size > best.size) best = { size, at: [x0 + (x + 0.5) * S, y0 + (y + 0.5) * S], across: (roomX[1] - roomX[0]) * S };
    }
    return best;
  };
  return search(all, 0, 0) || search(clear, hw, hh);
}

// ---------------- the drawn robot's route ----------------
// Round the edge of a room, then lane by lane, as these robots do. Worked out on a coarse grid of the plan.
class Route {
  // `reach`: how close to a wall the middle of the drawn robot comes, in cells
  constructor(plan, reach) {
    const [x0, y0, x1, y1] = plan.box;
    this.reach = reach;
    this.step = Math.max(1.5, Math.sqrt((x1 - x0) * (y1 - y0) / 14000));
    this.x0 = x0 - this.step; this.y0 = y0 - this.step;
    this.w = Math.ceil((x1 - x0) / this.step) + 2; this.h = Math.ceil((y1 - y0) / this.step) + 2;
    this.room = new Int16Array(this.w * this.h).fill(-1);
    const paint = (pts, v) => scan(pts, this.x0, this.y0, this.step, this.w, this.h, (c, r) => { this.room[r * this.w + c] = v; });
    plan.rooms.forEach((r, n) => paint(r.outline, n));
    plan.solid.forEach(s => paint(s, -1));
    this.count = plan.rooms.length;
    this.clear = this.distance(i => this.room[i] >= 0);
    this.rooms = {};
  }
  point(i) { return [this.x0 + (i % this.w + 0.5) * this.step, this.y0 + (Math.floor(i / this.w) + 0.5) * this.step]; }
  square([x, y]) {
    const c = clamp(Math.floor((x - this.x0) / this.step), 0, this.w - 1), r = clamp(Math.floor((y - this.y0) / this.step), 0, this.h - 1);
    return r * this.w + c;
  }
  // how far each square is from the nearest one that isn't open, in cells
  distance(open) {
    const { w, h } = this, d = new Float32Array(w * h);
    for (let i = 0; i < d.length; i++) d[i] = open(i) ? 1e6 : 0;
    const pass = (i, j, by) => { if (d[j] + by < d[i]) d[i] = d[j] + by; };
    for (let r = 1; r < h - 1; r++) for (let c = 1; c < w - 1; c++) { const i = r * w + c; if (d[i]) { pass(i, i - 1, 1); pass(i, i - w, 1); pass(i, i - w - 1, 1.41); pass(i, i - w + 1, 1.41); } }
    for (let r = h - 2; r > 0; r--) for (let c = w - 2; c > 0; c--) { const i = r * w + c; if (d[i]) { pass(i, i + 1, 1); pass(i, i + w, 1); pass(i, i + w + 1, 1.41); pass(i, i + w - 1, 1.41); } }
    for (let i = 0; i < d.length; i++) d[i] = Math.max(0, d[i] - 0.5) * this.step;
    return d;
  }
  // whether the straight way from a to b keeps at least `room` cells from the walls
  sight(a, b, room, clear) {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (this.step * 0.7));
    for (let i = 0; i <= n; i++) if (clear[this.square([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n])] < room) return false;
    return true;
  }
  // what it costs to reach every square from one, and from which neighbour, dear close to the walls. Stops at `to`
  flood(from, clear, to = -1) {
    const { w, reach } = this, cost = new Float64Array(clear.length).fill(Infinity), came = new Int32Array(clear.length).fill(-1);
    const around = [1, -1, w, -w, w + 1, w - 1, 1 - w, -1 - w], queue = [[from]];
    cost[from] = 0;
    // no step costs less than 1, so squares whose costs have the same whole part can be taken in any order
    for (let at = 0; at < queue.length; at++) {
      const now = queue[at] || [];
      for (let n = 0; n < now.length; n++) {
        const i = now[n];
        if (i === to) return { cost, came };
        if (cost[i] < at) continue;           // reached more cheaply since
        for (let k = 0; k < 8; k++) {
          const j = i + around[k], room = clear[j];
          if (!(room > 0)) continue;
          const next = cost[i] + (k < 4 ? 1 : 1.41) * (room < reach ? 6 - 5 * room / reach : 1);
          if (next < cost[j]) {
            const later = Math.floor(next);
            cost[j] = next;
            came[j] = i;
            if (queue[later]) queue[later].push(j); else queue[later] = [j];
          }
        }
      }
    }
    return { cost, came };
  }
  // the way from a to b through the doors, away from the walls where there is room: the points after a
  way(a, b, clear = this.clear, flood = null) {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < this.step || this.sight(a, b, this.reach * 0.9, clear)) return [b];
    const to = this.open(b, clear), from = this.open(a, clear);
    if (from < 0 || to < 0) return [b];
    const { came } = flood || this.flood(from, clear, to), squares = [];
    if (came[to] < 0) return [b];     // a room without a door: straight there
    for (let i = to; i >= 0; i = came[i]) squares.push(i);
    squares.reverse();
    // pull it straight wherever that stays as far from the walls as the way itself does
    const pts = squares.map(i => this.point(i)), out = [];
    for (let i = 0; i < pts.length - 1;) {
      let j = i + 1, room = Math.min(clear[squares[i]], clear[squares[j]]);
      while (j + 1 < pts.length) {
        const less = Math.min(room, clear[squares[j + 1]]);
        if (!this.sight(pts[i], pts[j + 1], Math.min(this.reach, less) * 0.9, clear)) break;
        room = less;
        j++;
      }
      out.push(pts[j]);
      i = j;
    }
    out[out.length - 1] = b;
    return out;
  }
  open(p, clear) { const i = this.square(p); return clear[i] > 0 ? i : this.nearest(p, clear); }
  nearest([x, y], clear) {
    let best = -1, near = Infinity;
    for (let i = 0; i < clear.length; i++) if (clear[i] > 0) { const p = this.point(i), d = Math.hypot(p[0] - x, p[1] - y); if (d < near) { near = d; best = i; } }
    return best;
  }
  // one room: the points of its rim, the lanes across it, and how far each of its squares is from its own edge
  survey(n) {
    if (this.rooms[n]) return this.rooms[n];
    const { w, h } = this, clear = this.distance(i => this.room[i] === n);
    const most = clear.reduce((a, b) => Math.max(a, b), 0), room = Math.min(this.reach, most * 0.8);
    // the biggest part the robot fits in
    const part = new Int32Array(clear.length);
    let best = 0, size = 0, id = 0;
    for (let i = 0; i < clear.length; i++) {
      if (part[i] || clear[i] < room || !clear[i]) continue;
      const todo = [i];
      let many = 0;
      part[i] = ++id;
      while (todo.length) {
        const j = todo.pop();
        many++;
        for (const k of [j + 1, j - 1, j + w, j - w]) if (!part[k] && clear[k] >= room && clear[k]) { part[k] = id; todo.push(k); }
      }
      if (many > size) { size = many; best = id; }
    }
    const fits = i => part[i] === best && best > 0;
    const rim = this.rim(fits), lanes = [], gap = Math.max(1, Math.round(this.reach * 1.4 / this.step));
    let c0 = w, c1 = 0, r0 = h, r1 = 0;
    for (let i = 0; i < part.length; i++) if (fits(i)) { const c = i % w, r = Math.floor(i / w); c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
    const upright = r1 - r0 > c1 - c0, [a0, a1, b0, b1] = upright ? [c0, c1, r0, r1] : [r0, r1, c0, c1];
    const at = (a, b) => (upright ? b * w + a : a * w + b);
    for (let a = a0 + gap; a <= a1 - Math.ceil(gap / 2); a += gap) {
      for (let b = b0; b <= b1; b++) {
        if (!fits(at(a, b))) continue;
        const from = b;
        while (b <= b1 && fits(at(a, b))) b++;
        if (b - from > 2) lanes.push([this.point(at(a, from)), this.point(at(a, b - 1))]);
      }
    }
    return (this.rooms[n] = { rim, lanes, clear });
  }
  // once round the outside of the squares that fit, with straight stretches made straight
  rim(fits) {
    const { w } = this, first = this.room.findIndex((_, i) => fits(i));
    if (first < 0) return [];
    const around = [1, w + 1, w, w - 1, -1, -w - 1, -w, -w + 1], loop = [first];
    let now = first, dir = 0;
    for (let n = 0; n < 20000; n++) {
      let k = 0;
      while (k < 8 && !fits(now + around[(dir + 6 + k) % 8])) k++;
      if (k === 8) break;
      dir = (dir + 6 + k) % 8;
      now += around[dir];
      if (now === first) break;
      loop.push(now);
    }
    return thin([...loop, first].map(i => this.point(i)), this.step * 1.1);
  }
  // from `at` round room n and lane by lane through it: all the points, the first being `at`
  through(n, at, flood = null) {
    const { rim, lanes, clear } = this.survey(n), out = [at], here = () => out[out.length - 1];
    if (rim.length > 2) {
      const ring = rim.slice(0, -1), far = p => (flood ? flood.cost[this.square(p)] : Math.hypot(p[0] - at[0], p[1] - at[1]));
      const start = ring.reduce((b, p, i) => (far(p) < far(ring[b]) ? i : b), 0);
      out.push(...this.way(at, ring[start], this.clear, flood), ...ring.slice(start + 1), ...ring.slice(0, start + 1));
    }
    const left = [...lanes];
    while (left.length) {
      const [x, y] = here(), far = ([a, b]) => Math.hypot(a - x, b - y);
      const i = left.reduce((b, l, k) => (Math.min(...l.map(far)) < Math.min(...left[b].map(far)) ? k : b), 0), [lane] = left.splice(i, 1);
      const [a, b] = far(lane[0]) <= far(lane[1]) ? lane : [lane[1], lane[0]];
      out.push(...this.way(here(), a, clear), b);
    }
    return out;
  }
  // the loop for one room, or for the whole house starting at `at`
  loop(n, at) {
    if (n !== null) {
      const { rim, clear } = this.survey(n);
      if (rim.length < 3) return [];
      const out = this.through(n, rim[0]);
      return [...out, ...this.way(out[out.length - 1], out[0], clear)];
    }
    let out = [at];
    const left = new Set(Array.from({ length: this.count }, (_, i) => i).filter(i => this.survey(i).rim.length > 2));
    while (left.size) {
      const here = out[out.length - 1], flood = this.flood(this.open(here, this.clear), this.clear);
      const cost = i => Math.min(...this.survey(i).rim.map(p => flood.cost[this.square(p)]));
      const next = [...left].reduce((a, b) => (cost(b) < cost(a) ? b : a));
      left.delete(next);
      out = out.concat(this.through(next, here, flood).slice(1));
    }
    return out.length > 1 ? [...out, ...this.way(out[out.length - 1], at)] : [];
  }
}
// a line with the points left out that lie within `off` of it (Douglas-Peucker)
function thin(pts, off) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = len < 1e-6 ? Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1]) : Math.abs((pts[i][0] - a[0]) * (b[1] - a[1]) - (pts[i][1] - a[1]) * (b[0] - a[0])) / len;
    if (d > far) { far = d; at = i; }
  }
  return far > off ? [...thin(pts.slice(0, at + 1), off).slice(0, -1), ...thin(pts.slice(at), off)] : [a, b];
}

// ---------------- the paper ----------------
// The sheet is a picture (sheet-wide.webp, sheet-tall.webp): a plan on a desk whose end is rolled up underneath it, on the
// left, on a phone along the top. The picture has no grid: its squares follow the plan's scale, so gridSvg draws them.
const ROLL_ROOM = 46;      // px the phone's plan starts below the page's top, for the roll
// Where the paper is in the picture, seen with the roll on the left (a phone swaps x and y): the sheet's edges, and its way
// over the roll as [x, how far up the picture it is lifted, where that point would be on a flat sheet, how lit it is].
const SHEET = {
  wide: { top: 17, bottom: 9, right: 9, bend: [
    [7.4, 7.7, -16, 1.01], [8.6, 9.9, -9.8, 1.01], [11.4, 12, -3.5, 1.05], [16, 13.7, 2.9, 1.05], [21.8, 14.8, 9.4, 1.01], [28.3, 15.2, 16, 0.92],
    [34.6, 14.8, 22.4, 0.77], [42.1, 13.3, 31, 0.52], [49.7, 10.6, 41.4, 0.5], [57.2, 8.1, 51.5, 0.52], [64.8, 5.9, 61.1, 0.55], [72.3, 4, 70.2, 0.6],
    [79.9, 2.4, 78.9, 0.67], [87.4, 1.2, 87.1, 0.76], [95, 0.4, 95, 0.86], [102.6, 0, 102.6, 1]] },
  tall: { top: 12, bottom: 7, right: 9, bend: [
    [6.3, 5.7, -11.1, 1.05], [7.2, 7.4, -6.5, 1.05], [9.3, 9, -1.9, 1.05], [12.7, 10.2, 2.9, 1.05], [17, 11, 7.7, 1.04], [21.8, 11.3, 12.6, 0.94],
    [28.1, 10.9, 19.1, 0.73], [35.6, 8.7, 28.6, 0.51], [43.2, 6.1, 38.8, 0.53], [50.7, 4, 48.4, 0.58], [58.3, 2.2, 57.3, 0.65], [65.8, 0.9, 65.6, 0.77],
    [73.4, 0, 73.4, 1]] },
};
// where a point `s` px from the roll's side on a flat sheet ends up: [x, how far up it is lifted, s, how lit it is]
function overRoll(bend, s) {
  if (s >= bend[bend.length - 1][2]) return [s, 0, s, 1];
  const i = Math.max(1, bend.findIndex(p => p[2] > s)), a = bend[i - 1], b = bend[i], t = (s - a[2]) / (b[2] - a[2]);
  return a.map((v, j) => v + (b[j] - v) * t);
}
// What is printed on the wide sheet near the roll bends with it too: a level line from s0 to s1 at height y (`f` = the
// sheet's height / 810), and how bright its ink is there. The ink fades less than the paper, so words stay readable.
const BEND = SHEET.wide.bend, FLAT = BEND[BEND.length - 1][0];
const bentAt = (s, y, f) => { const [x, up] = overRoll(BEND, s); return `${x.toFixed(2)},${(y - up * f).toFixed(2)}`; };
const bentLine = (s0, s1, y, f) => {
  const pts = [s0];
  for (let s = s0 + 3; s < Math.min(s1, FLAT + 3); s += 3) pts.push(s);
  return [...pts, s1].map(s => bentAt(s, y, f)).join("L");
};
const ink = lit => Math.min(1, lit) ** 0.6;
// The grid on a sheet `len` px from the roll's side to its free end and `across` px along the roll. Its lines pass through
// (x0, y0), `steps` = [[px apart, opacity]]. They bend over the roll with the paper and fade in its shade.
function gridSvg(wide, len, across, x0, y0, steps) {
  const { top, bottom, right, bend } = SHEET[wide ? "wide" : "tall"], f = wide ? across / 810 : 1, flat = bend[bend.length - 1][0];
  const at = (x, y) => (wide ? `${x.toFixed(1)},${y.toFixed(1)}` : `${y.toFixed(1)},${x.toFixed(1)}`);
  const end = len - right - 2;
  let out = "";
  steps.forEach(([step, alpha]) => {
    let over = "", along = "";
    const first = top * f + 1;
    for (let y = first + (((y0 - first) % step) + step) % step; y < across - bottom * f - 2; y += step) {
      over += `M${bend.map(([x, up]) => at(x, y - up * f)).join("L")}L${at(end, y)}`;
    }
    for (let s = x0 - Math.floor((x0 - bend[0][2]) / step) * step; s < end; s += step) {
      const [x, up, , lit] = overRoll(bend, s), d = `M${at(x, (top - up) * f + 2)}L${at(x, across - (bottom + up) * f - 2)}`;
      if (s >= flat) along += d; else out += `<path d="${d}" stroke="#fff" stroke-opacity="${(alpha * lit).toFixed(3)}"/>`;
    }
    out += `<path d="${over}" stroke="url(#lit)" stroke-opacity="${alpha}"/><path d="${along}" stroke="#fff" stroke-opacity="${alpha}"/>`;
  });
  const stops = bend.map(([x, , , lit], i) => `<stop offset="${(x / flat).toFixed(3)}" stop-color="#fff" stop-opacity="${i ? Math.min(1, lit) : 0}"/>`).join("");
  return `<defs><linearGradient id="lit" gradientUnits="userSpaceOnUse" x1="0" y1="0" ${wide ? `x2="${flat}" y2="0"` : `x2="0" y2="${flat}"`}>${stops}</linearGradient></defs>${out}`;
}
// The title block's frame and tint, and the red strip above it that shows with an error, printed on the wide sheet: their
// left ends lie on the roll's slope. `w` and `h` are the page's size; the other numbers are .tb's and .note's places in the styles.
const BLOCK_X = 52;
function blockSvg(w, h) {
  const f = h / 810, y0 = h - 174, y1 = h - 22, end = w - 24;
  const box = (a, b, c, d) => `M${bentLine(a, c, b, f)}L${bentLine(a, c, d, f).split("L").reverse().join("L")}Z`;
  // the lines and the strip fade a little in the roll's shade; the tint darkens as much as the paper does
  const fade = (id, stop) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${FLAT}" y2="0">${
    BEND.map(([x, , , lit]) => `<stop offset="${(x / FLAT).toFixed(3)}" ${stop(Math.min(1, lit))}/>`).join("")}</linearGradient>`;
  const dark = (rgb, lit) => `stop-color="rgb(${rgb.map(v => Math.round(v * lit))})"`;
  return `<defs>${fade("ink", lit => dark([232, 242, 251], ink(lit)))}${fade("strip", lit => dark([255, 155, 125], ink(lit)))}${fade("tint", lit => dark([9, 32, 60], lit))}</defs>
    <path data-f="strip" d="${box(BLOCK_X, h - 215, end, h - 181)}" fill="url(#strip)" visibility="hidden"/>
    <path d="${box(BLOCK_X + 1, y0 + 1, end - 1, y1 - 1)}" fill="url(#tint)" fill-opacity=".55" stroke="url(#ink)" stroke-width="2"/>`;
}
// Bends the words in `el` that reach onto the roll's slope: each such letter is slanted, squeezed and dimmed the way the
// paper is under it. `x0` is where the page's left edge is on the screen, `scale` the page's scale.
function bendWords(el, x0, scale, f) {
  const texts = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
  while (walk.nextNode()) texts.push(walk.currentNode);
  // measure everything first, then change it
  const found = texts.map(node => [...node.data.matchAll(/\S+/g)].map(m => {
    const letters = [];
    let at = m.index;
    for (const c of m[0]) {
      range.setStart(node, at); range.setEnd(node, at + c.length);
      const r = range.getBoundingClientRect();
      letters.push({ c, s: (r.left - x0) / scale, w: r.width / scale });
      at += c.length;
    }
    return { from: m.index, to: m.index + m[0].length, letters };
  }).filter(word => word.letters.some(l => l.w && l.s < FLAT)));
  texts.forEach((node, i) => {
    if (!found[i].length) return;
    const out = document.createDocumentFragment();
    let at = 0;
    for (const { from, to, letters } of found[i]) {
      out.append(node.data.slice(at, from));
      const word = document.createElement("span");
      word.className = "bent";
      const flat = letters.findIndex(l => l.s >= FLAT), n = flat < 0 ? letters.length : flat;
      for (const { c, s, w } of letters.slice(0, n)) {
        const [xa, ua, , la] = overRoll(BEND, s), [xb, ub, , lb] = overRoll(BEND, s + w), g = document.createElement("i");
        g.textContent = c;
        g.style.transform = `matrix(${((xb - xa) / w).toFixed(4)},${((ua - ub) * f / w).toFixed(4)},0,1,${(xa - s).toFixed(2)},${(-ua * f).toFixed(2)})`;
        g.style.opacity = ink((la + lb) / 2).toFixed(3);
        word.append(g);
      }
      word.append(letters.slice(n).map(l => l.c).join(""));
      out.append(word);
      at = to;
    }
    out.append(node.data.slice(at));
    node.replaceWith(out);
  });
}

// ---------------- past runs ----------------
// A run's picture: 128 is floor it never touched, 100 and 200 mark the dock, every other value is floor it drove.
function decodeRun(d) {
  const many = {};
  for (const [v, n] of d.rle) many[v] = (many[v] || 0) + n;
  const empty = many[128] ? 128 : Number(Object.entries(many).sort((a, b) => b[1] - a[1])[0]?.[0]);
  const cells = [], marks = { 100: [0, 0, 0], 200: [0, 0, 0] }, w = d.width, x = k => k % w + 0.5, y = k => Math.floor(k / w) + 0.5;
  let i = 0;
  for (const [v, n] of d.rle) {
    if (many[128] && marks[v]) for (let k = i; k < i + n; k++) { marks[v][0] += x(k); marks[v][1] += y(k); marks[v][2]++; }
    else if (v !== empty) for (let k = i; k < i + n; k++) cells.push(x(k), y(k));
    i += n;
  }
  return { cells, marks };
}
// [cos, sin, x, y] from the run's own picture to the plan. A run on the saved map is already in place; one from before that
// map is set on the dock by its two dock marks, then turned and nudged a little until most of it lies in the house. The robot
// sometimes drives over one of the marks. The other then gives the place, and the best of all four directions wins.
function fitRun(d, run, plan) {
  if (d.width === plan.w && d.height === plan.h) return plan.fit;
  const marks = [run.marks[100], run.marks[200]].filter(m => m[2]).map(([x, y, n]) => [x / n, y / n]);
  if (!marks.length || !plan.dock) return null;
  if (!plan.mask) {
    const [x0, y0, x1, y1] = plan.box, w = Math.ceil(x1 - x0), h = Math.ceil(y1 - y0), on = new Uint8Array(w * h);
    plan.rooms.forEach(r => scan(r.outline, x0, y0, 1, w, h, (c, l) => { on[l * w + c] = 1; }));
    plan.mask = (x, y) => { const c = Math.floor(x - x0), l = Math.floor(y - y0); return c >= 0 && l >= 0 && c < w && l < h ? on[l * w + c] : 0; };
  }
  const [c1, c2 = c1] = marks, mid = middleOf(marks);
  const raw = plan.dock.faces - Math.atan2(c2[1] - c1[1], c2[0] - c1[0]) * 180 / Math.PI, square = Math.round(raw / 90) * 90;
  const ways = marks.length < 2 ? [0, 90, 180, 270] : [Math.abs(raw - square) < 20 ? square : raw];
  const place = (deg, dx, dy) => {
    const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    return [c, s, plan.dock.at[0] + dx - (c * mid[0] - s * mid[1]), plan.dock.at[1] + dy - (s * mid[0] + c * mid[1])];
  };
  const pts = [];
  for (let i = 0; i < run.cells.length; i += 2) if (run.cells[i] % 4 < 1 && run.cells[i + 1] % 4 < 1) pts.push([run.cells[i], run.cells[i + 1]]);
  let best = { hits: -1 };
  for (const [turn, tstep, span, step] of [[8, 2, 16, 4], [2, 1, 4, 2], [1, 1, 1, 1]]) for (const o of best.hits < 0 ? ways.map(deg => ({ deg, dx: 0, dy: 0 })) : [best]) {
    for (let t = -turn; t <= turn; t += tstep) for (let dx = -span; dx <= span; dx += step) for (let dy = -span; dy <= span; dy += step) {
      const [c, s, tx, ty] = place(o.deg + t, o.dx + dx, o.dy + dy);
      let hits = 0;
      for (const [x, y] of pts) hits += plan.mask(c * x - s * y + tx, s * x + c * y + ty);
      if (hits > best.hits) best = { hits, deg: o.deg + t, dx: o.dx + dx, dy: o.dy + dy };
    }
  }
  return place(best.deg, best.dx, best.dy);
}
// the room a run on the saved map stayed in, or "house" when it covered more than one. The robot doesn't keep the name
function whereRan(run, fit, rooms) {
  const [c, s, tx, ty] = fit, count = {};
  let all = 0;
  for (let i = 0; i < run.cells.length; i += 10) {
    const x = c * run.cells[i] - s * run.cells[i + 1] + tx, y = s * run.cells[i] + c * run.cells[i + 1] + ty;
    const r = rooms.find(o => inside(o.outline, x, y));
    all++;
    if (r) count[r.key] = (count[r.key] || 0) + 1;
  }
  const [top, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0] || [null, 0];
  return all && n / all > 0.7 ? top : "house";
}
// one form for both generations' lists of runs
function readRun(x) {
  const r = x?.run || x, map = x?.persistent_map || r?.floorplan || null;
  if (r?.start_at) {
    return {
      id: r.id, map, start: Date.parse(r.start_at), end: Date.parse(r.end_at || r.start_at), status: r.status, error: r.error || null,
      cat: r.category, area: num(r.cleaned_area) ?? 0, b0: num(r.run_charge_at_start), b1: num(r.run_charge_at_end),
    };
  }
  if (r?.timing?.start) {     // Generation 4: one job with a run per zone
    const parts = r.runs || [], zones = [...new Set(parts.map(p => p.track_uuid).filter(Boolean))];
    return {
      id: r.id, map, start: Date.parse(r.timing.start), end: Date.parse(r.timing.end || r.timing.start),
      status: r.cleaning_complete ? "complete" : parts.some(p => p.state === "canceled") ? "canceled" : "incomplete", error: null,
      cat: r.floorplan ? 4 : 2, zones, area: parts.reduce((sum, p) => sum + (num(p.stats?.area) || 0), 0), b0: num(r.battery_consumed), b1: 0,
    };
  }
  return null;
}

// ---------------- the card ----------------
class VacuulaBlueprintCard extends HTMLElement {
  static getStubConfig(hass) {
    const id = Object.values(hass?.entities || {}).find(e => e.platform === DOMAIN && e.entity_id.startsWith("vacuum."))?.entity_id;
    return id ? { entity: id } : {};
  }

  setConfig(config) {
    this.config = config || {};
    this.plan = readPlan(this.config.plan);
    this.geometry = null;
    if (this.shadowRoot) {
      this.ids = this.sheet = this.lettersKey = null;
      if (this._hass) { this.findRobot(); this.loadAll(); }
      this.fit();
      return;
    }
    if (this.config.fonts !== false && !document.getElementById(FONT_ID)) {
      const link = document.createElement("link");
      link.id = FONT_ID;
      link.rel = "stylesheet";
      link.href = FONT_HREF;
      document.head.appendChild(link);
    }
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style>${this.markup()}`;
    this.page = root.querySelector(".page");
    this.$ = sel => root.querySelector(sel);
    this.$$ = sel => root.querySelectorAll(sel);
    this.lettering = 0;      // counts up when the fonts arrive, since words are measured on the page
    this.widths = {};
    this.reletter = () => { this.lettering++; this.widths = {}; if (this._hass) this.render(true); };
    this.sel = null;         // the picked room, null = the whole house
    this.popup = null;       // "history", "weekly" or "spot"
    this.touched = Date.now();
    this.pending = null;     // a command waiting for the robot to react: { verb, from, until }
    this.picks = {};         // power and route choices shown until the robot reports them: id -> { value, until }
    this.toggling = null;    // the weekly clean's switch, shown flipped until Home Assistant reports it
    this.spotDraft = null;   // spot size being adjusted: { w, h, sent, until }
    this.schedDraft = null;  // weekly clean being adjusted: { days: [..], time: minutes, zone, sent, until }
    root.addEventListener("pointerdown", e => { this.touched = Date.now(); this.onDown(e); });
    root.addEventListener("pointerup", e => this.onUp(e));
    root.addEventListener("pointercancel", () => this.cancelPress());
    root.addEventListener("pointermove", e => {
      if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 14) this.cancelPress();
    });
    root.addEventListener("contextmenu", e => e.preventDefault());
  }

  markup() {
    const side = (name, tap = name) => `<button type="button" data-act="${name}" data-tap="${tap}">${ICON[name]}<b>${WORDS[name]}</b></button>`;
    const link = name => `<button type="button" data-link="${name}" data-tap="open:${name}">${ICON[name]}<span><span class="lab">${WORDS[name]}</span><b data-f="${name}-sub">—</b></span>${ICON.more}</button>`;
    return `<div class="page">
      <div class="paper"></div>
      <div class="grid"><svg data-f="grid"></svg></div>
      <div class="plan" data-f="plan">
        <svg class="bp" data-f="base"></svg>
        <div class="bot" data-f="bot">${BOT}</div>
        <svg class="bp names" data-f="names"></svg>
        <p class="empty" data-f="empty" hidden></p>
      </div>
      <div class="side">${side("spot", "open:spot")}${side("find")}${side("dock")}</div>
      <div class="note" data-f="note" hidden></div>
      <div class="tb" data-f="block">
        <div class="st"><span class="lab" data-f="maker"></span><b data-f="title">—</b><p data-f="line1"></p><p class="dim" data-f="line2"></p></div>
        <div class="rows links" data-f="links">${link("history")}${link("weekly")}</div>
        <div class="rows opts" data-f="opts"></div>
        <div class="big" data-f="big"></div>
      </div>
      <div class="scrim" data-f="scrim" data-tap="close" hidden><section class="pop" data-f="pop" data-tap="stay"></section></div>
    </div>
    <p class="toast" hidden></p>`;
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    this.findRobot();
    if (first) this.loadAll();
    this.render(false);
  }
  get hass() { return this._hass; }
  getCardSize() { return 12; }
  getGridOptions() { return { columns: "full" }; }

  connectedCallback() {
    this.fitHandler = this.fitHandler || (() => this.fit());
    window.addEventListener("resize", this.fitHandler);
    document.fonts?.addEventListener?.("loadingdone", this.reletter);
    if (!this.ro) this.ro = new ResizeObserver(this.fitHandler);
    this.ro.observe(this);
    requestAnimationFrame(() => this.fit());
    setTimeout(() => this.fit(), 400);
    this.minuteTimer = setInterval(() => this.everyMinute(), 60000);
    this.historyTimer = setInterval(() => this.loadAll(), HISTORY_EVERY);
    if (this._hass) { this.loadAll(); this.render(true); }
  }
  disconnectedCallback() {
    window.removeEventListener("resize", this.fitHandler);
    document.fonts?.removeEventListener?.("loadingdone", this.reletter);
    this.ro?.disconnect();
    clearInterval(this.minuteTimer);
    clearInterval(this.historyTimer);
    clearTimeout(this.zonesTimer);
    this.cancelPress();
  }
  everyMinute() {
    if (Date.now() - this.touched > IDLE_MS) { this.sel = null; this.open(null); }
    this.render(true);
  }

  // ---------- the robot and its entities ----------
  findRobot() {
    const { entities = {}, devices = {} } = this._hass;
    if (this.ids && this.registry?.[0] === entities && this.registry[1] === devices) return;
    this.registry = [entities, devices];
    const all = Object.values(entities), ours = e => e.platform === DOMAIN;
    const vac = this.config.entity || all.filter(e => ours(e) && e.entity_id.startsWith("vacuum.")).map(e => e.entity_id).sort()[0] || null;
    const device = entities[vac]?.device_id || null, ids = { vac };
    const own = Object.fromEntries(all.filter(e => device && e.device_id === device && ours(e)).map(e => [`${e.entity_id.split(".")[0]}.${e.translation_key}`, e.entity_id]));
    for (const [name, key] of Object.entries(KEYS)) ids[name] = this.config.entities?.[name] || own[key] || null;
    const moved = vac !== this.ids?.vac;
    this.ids = ids;
    this.device = device;
    this.watched = Object.values(ids).filter(Boolean);
    this.model = /\bD\d+\b/i.exec(String(devices[device]?.model || "").replace(/(D\d+)/i, " $1 "))?.[0] || "";
    if (!moved) return;
    this.store = `vacuula-blueprint:${vac}${this.config.map ? `:${this.config.map}` : ""}:`;
    const runs = this.recall("runs");
    this.runs = Array.isArray(runs) ? runs : null;
    this.driven = this.recall("driven") || {};       // run id -> { where, fit, rle, w, h, plan }
    this.zones = this.recall("zones");               // { map, others, list: [{ id, name, key }] } as saved on the robot
    this.sched = this.recall("schedule");
    if (!this.plan) this.rough(this.recall("rough"));
  }
  recall(name) { try { return JSON.parse(localStorage.getItem(this.store + name) || "null"); } catch { return null; } }
  keep(name, v) { try { localStorage.setItem(this.store + name, JSON.stringify(v)); } catch { /* full, or not allowed */ } }
  st(name) { return this._hass?.states[this.ids?.[name]]; }
  isOn(name) { return this.st(name)?.state === "on"; }
  can(what) { return Boolean((num(this.st("vac")?.attributes?.supported_features) || 0) & CAN[what]); }
  // reading the robot's records, one-room cleans and the weekly clean are for administrators only
  get admin() { return this._hass?.user?.is_admin !== false; }

  // ---------- the page's size ----------
  fit() {
    if (!this.page) return;
    const width = this.clientWidth || this.parentElement?.clientWidth || window.innerWidth, s = this.page.style;
    const phone = width > 0 && width <= PHONE_MAX;
    if (this.hasAttribute("phone") !== phone) this.toggleAttribute("phone", phone);
    let w = PHONE_W, height = 0;
    if (phone) {
      // CSS zoom, not a transform: the page keeps its real height in the document, so Home Assistant scrolls it
      const zoom = width / PHONE_W, top = Math.max(0, this.getBoundingClientRect().top + window.scrollY);
      s.zoom = String(zoom);
      s.width = `${PHONE_W}px`;
      s.minHeight = `${Math.max(0, window.innerHeight - top) / zoom}px`;
      s.height = this.style.height = "auto";
      s.transform = "none";
    } else {
      s.zoom = s.minHeight = "";
      const top = Math.max(0, this.getBoundingClientRect().top), avail = Math.max(320, window.innerHeight - top);
      let scale = width / DESIGN_W;
      w = DESIGN_W;
      height = Math.min(MAX_H, avail / scale);
      if (height < MIN_H) { height = MIN_H; scale = avail / MIN_H; w = Math.min(MAX_W, width / scale); }
      s.width = `${w}px`;
      s.height = `${height}px`;
      s.transform = `translateX(${Math.max(0, (width - w * scale) / 2)}px) scale(${scale})`;
      this.style.height = `${Math.min(avail, height * scale)}px`;
    }
    const layout = this.layOut(!phone, w, Math.round(height));
    if (this.sheet?.key === layout.key) {
      if (!this.lettersKey) this.render(true);
      return;
    }
    this.sheet = layout;
    this.drawPlan();
    this.render(true);
  }
  // how the plan lies on the page: turned, scaled and centred in the space the rest leaves
  layOut(wide, width, height) {
    const plan = this.plan, box = wide ? [102, 66, width - 236, height - 174 - 48 - 77] : [30.7, 16, 458.6, 800], page = `${wide}|${width.toFixed(1)}|${height}`;
    if (!plan) return { wide, w: width, h: wide ? height : 820, unit: 0.75, key: page };
    const [x0, y0, x1, y1] = plan.box, size = deg => (deg % 180 ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0]);
    const scale = deg => { const [w, h] = size(deg); return Math.min(box[2] / w, box[3] / h, 8); };
    let turn = plan.turn[wide ? "wide" : "tall"];
    if (turn === undefined) turn = scale(90) > scale(0) * 1.15 ? 90 : 0;
    const k = scale(turn), [w, h] = size(turn), [there, back] = turned(plan.box, turn);
    const left = box[0] + (box[2] - w * k) / 2, top = box[1] + (wide ? (box[3] - h * k) / 2 : 0);
    const unit = k / plan.cell;                          // px per cm
    return {
      wide, turn, k, unit, w: width, h: wide ? height : Math.round(top + h * k + 14),
      map: (x, y) => { const [u, v] = there(x, y); return [left + u * k, top + v * k]; },
      cell: (px, py) => back((px - left) / k, (py - top) / k),
      corner: [left, top], size: [w * k, h * k],
      wall: clamp(WALL_CM * unit, 7, 12.5) / k,           // cells
      bot: clamp(61.5 * unit, 32, 64),                    // px; the drawn robot's box
      key: `${page}|${turn}|${k.toFixed(3)}|${plan.hash}`,
    };
  }

  // ---------- helpers ----------
  f(name) { return this.$(`[data-f="${name}"]`); }
  get tz() { return this._hass?.config?.time_zone; }
  get feet() { return this._hass?.config?.unit_system?.length === "mi"; }
  // the page speaks English; the order of a date follows the user's settings
  get language() {
    const l = this._hass?.locale || {}, own = String(l.language || this._hass?.language || "en-GB");
    return { DMY: "en-GB", MDY: "en-US" }[l.date_format] || (own.startsWith("en") ? own : "en-GB");
  }
  get twelve() {
    const l = this._hass?.locale || {};
    if (l.time_format === "12" || l.time_format === "24") return l.time_format === "12";
    return Boolean(new Intl.DateTimeFormat(l.time_format === "system" ? undefined : l.language || "en-GB", { hour: "numeric" }).resolvedOptions().hour12);
  }
  hm(ms) {
    const opts = this.twelve ? { hour: "numeric", minute: "2-digit", hour12: true } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    return new Intl.DateTimeFormat(this.twelve ? "en-US" : "en-GB", { timeZone: this.tz, ...opts }).format(new Date(ms));
  }
  clock(mins) {
    if (!this.twelve) return hhmm(mins);
    const h = Math.floor(mins / 60) % 24;
    return `${h % 12 || 12}:${String(mins % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  }
  // 0 = Sunday … 6 = Saturday, as the robot counts
  get firstDay() {
    const set = this._hass?.locale?.first_weekday, at = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(set);
    if (at >= 0) return at;
    try {
      const l = new Intl.Locale(this._hass?.locale?.language || "en-GB");
      return ((l.getWeekInfo?.() || l.weekInfo)?.firstDay ?? 1) % 7;
    } catch { return 1; }
  }
  weekOrder(days) { return [...days].sort((a, b) => ((a - this.firstDay + 7) % 7) - ((b - this.firstDay + 7) % 7)); }
  length(cm) {
    if (!this.feet) { const m = Math.round(cm / 10) / 10; return `${Number.isInteger(m) ? m : m.toFixed(1)} m`; }
    const inches = Math.round(cm / 2.54);
    return `${Math.floor(inches / 12)}′ ${inches % 12}″`;
  }
  dayKey(ms) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: this.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  }
  // whole days between that day and today, in the house's time zone
  daysAgo(ms) { return Math.round((Date.parse(this.dayKey(Date.now())) - Date.parse(this.dayKey(ms))) / 864e5); }
  dateLabel(ms, short = false) {
    const d = this.daysAgo(ms);
    if (d === 0) return WORDS.today;
    if (d === 1) return WORDS.yesterday;
    return new Intl.DateTimeFormat(this.language, { timeZone: this.tz, ...(short ? {} : { weekday: "short" }), day: "numeric", month: "short" }).format(new Date(ms)).replace(/^(\w{3}), (\d)/, "$1 $2");
  }

  // what the robot is doing, as one word for the whole page
  phase() {
    const v = this.st("vac");
    if (!online(v) || this.st("link")?.state === "off") return "offline";
    if (["cleaning", "paused", "returning", "error", "idle"].includes(v.state)) return v.state;
    return "docked";
  }
  battery() { return num(this.st("battery")?.state); }
  pick(name) {
    const s = this.st(name), p = this.picks[name];
    if (p) {
      if (s?.state === p.value) delete this.picks[name];
      else if (Date.now() > p.until) { delete this.picks[name]; this.toast(WORDS.notTaken); }
      else return p.value;
    }
    return online(s) ? s.state : null;
  }
  // when this run began: remembered from the first time the card saw it running, so a pause and resume keep it
  runStart(ph) {
    if (!["cleaning", "paused", "returning", "error"].includes(ph)) {
      if (this.start && ph !== "offline") { this.start = null; this.keep("start", null); }
      return null;
    }
    if (!this.start) this.start = this.recall("start");
    const since = Date.parse(this.st("vac")?.last_changed || "") || Date.now();
    const sensor = Date.parse(this.st("started")?.state || ""), ended = Date.parse(this.st("finished")?.state || "");
    let start = this.start && Date.now() - this.start < 6 * 3600e3 ? this.start : null;
    if (!start) start = Number.isFinite(sensor) && (!Number.isFinite(ended) || sensor > ended) ? sensor : since;
    if (start !== this.start) { this.start = start; this.keep("start", start); }
    return start;
  }
  runWords(r) {
    const mins = Math.max(1, Math.round((r.end - r.start) / 60000));
    if (r.status === "complete") return { cls: "ok", note: "", mins };
    if (r.status === "canceled" || r.status === "cancelled") return { cls: "plain", note: WORDS.stopped, mins };
    if (r.error) return { cls: "bad", note: trouble(r.error)?.[3] || humanize(r.error), mins };
    return { cls: "plain", note: WORDS.unfinished, mins };
  }
  // a room on the plan, the robot's own zone for it (they are matched by name), and a name for either
  room(key) { return this.plan?.rooms.find(r => r.key === key) || null; }
  zone(key) { return (this.zones?.list || []).find(z => z.key === key) || null; }
  nameOf(where) {
    if (where === "house") return WORDS.house;
    if (where === "spot") return WORDS.oneSpot;
    return where ? this.room(where)?.name || this.zone(where)?.name || "" : "";
  }
  // where a past run cleaned: a room, "house", "spot", or null while it isn't known
  where(r) {
    if (r.cat === 3) return "spot";
    if (r.cat === 2) return "house";
    if (r.zones) return r.zones.length === 1 ? (this.zones?.list || []).find(z => z.id === r.zones[0])?.key || null : "house";
    return this.driven[r.id]?.where || null;
  }
  // how long a clean takes, only from runs that did just that: for a room its last three finished cleans, for the house the
  // runs that covered most of the floor
  estimate(where) {
    const runs = (this.runs || []).filter(r => r.end > r.start && this.where(r) === where), mins = a => mean(a.map(r => (r.end - r.start) / 60000));
    if (where !== "house") {
      const done = runs.filter(r => r.status === "complete").slice(0, 3);
      return done.length ? { mins: Math.max(1, Math.round(mins(done))) } : null;
    }
    const most = Math.max(0, ...runs.map(r => r.area)), full = runs.filter(r => r.area > 0 && r.area >= most * 0.75);
    if (!full.length) return null;
    const used = full.filter(r => r.b0 !== null && r.b1 !== null && r.b0 > r.b1).map(r => r.b0 - r.b1);
    return { mins: mins(full), batt: used.length ? mean(used) : null };
  }
  // the room this run is cleaning: from the robot's state when it says, else from the start tapped on this screen
  target(ph) {
    if (["docked", "offline", "idle"].includes(ph)) return null;
    const action = this.st("action")?.state || "";
    if (/spot/.test(action)) return "spot";
    if (/explor|map_id|persistent/.test(action)) return "house";
    if (this.live?.where) return this.live.where;
    const t = this.begun || (this.begun = this.recall("target")), start = this.start || Date.now();
    return t && t.at > start - 3 * 60000 && t.at < start + 2 * 60000 ? t.where : null;
  }

  // ---------- read from the robot: runs, the floor they drove, saved rooms, the weekly clean ----------
  async getData(resource, extra = {}) {
    const r = await this._hass.callWS({
      type: "call_service", domain: DOMAIN, service: "get_data",
      service_data: { device_id: this.device, resource, ...extra }, return_response: true,
    });
    return r?.response?.data;
  }
  loadAll() {
    if (!this._hass || !this.device || !this.admin) return;
    this.loadZones().then(() => this.loadRuns());
    if (this.ids.schedule) this.loadSchedule();
    if (!["docked", "offline"].includes(this.phase())) this.loadLive();
  }
  async loadRuns() {
    if (!this.admin || !this.device) return;
    try {
      const data = await this.getData("runs");
      if (!Array.isArray(data)) throw new Error("no runs");
      const elsewhere = this.zones?.others || [];
      this.runs = data.map(readRun).filter(r => r && !elsewhere.includes(r.map)).sort((a, b) => b.start - a.start);
      this.runsFailed = false;
      this.keep("runs", this.runs);
    } catch {
      this.runsFailed = true;
    }
    this.render(true);
    this.loadDriven();
  }
  // the floor each recent run drove; read once per run, then remembered on this screen
  async loadDriven() {
    if (this.reading || !this.runs || !this.plan) return;
    this.reading = true;
    const recent = this.runs.filter(r => r.id).slice(0, RUNS_KEPT);
    for (const r of recent) {
      let d = this.driven[r.id];
      if (d?.plan === this.plan.hash) continue;
      try {
        if (!d) {
          const data = await this.getData("run", { run_id: r.id });
          if (!Array.isArray(data?.rle)) continue;
          d = { rle: data.rle, w: data.width, h: data.height };
        }
        const run = decodeRun({ rle: d.rle, width: d.w }), fit = fitRun({ width: d.w, height: d.h }, run, this.plan);
        this.driven[r.id] = { ...d, fit, where: r.cat === 4 && fit ? whereRan(run, fit, this.plan.rooms) : null, plan: this.plan.hash };
        this.render(true);
      } catch { /* tried again with the next reading */ }
    }
    const kept = new Set(recent.map(r => r.id));
    for (const id of Object.keys(this.driven)) if (!kept.has(id)) delete this.driven[id];
    this.keep("driven", this.driven);
    this.reading = false;
  }
  async loadZones() {
    clearTimeout(this.zonesTimer);
    try {
      const maps = (await this.getData("maps")) || [], want = this.config.map ? plain(this.config.map) : null;
      const map = want ? maps.find(m => plain(m.name) === want || plain(m.id) === want) : maps.find(m => m.promoted ?? m.enabled);
      if (!map) throw new Error("no map");
      const all = ((await this.getData("boundaries", { map_id: map.id }))?.boundaries || []);
      const zones = all.filter(z => z.type === "polygon" && z.enabled !== false && z.function !== "nogo");
      if (!this.config.plan && zones.length) await this.loadRough(map, zones);
      const list = zones.map(z => ({ id: z.id, name: z.name || "", key: this.plan?.rooms.find(r => r.zone && plain(r.zone) === plain(z.name))?.key || z.id }));
      this.zones = { map: map.id, others: maps.map(m => m.id).filter(id => id !== map.id), list };
      this.keep("zones", this.zones);
      if (this.sel && !this.zone(this.sel)) this.sel = null;
    } catch {
      if (!this.zones) this.zonesTimer = setTimeout(() => this.loadZones(), 30000);   // the robot may be off the Wi-Fi for a while
    }
    this.render(true);
  }
  // no plan yet: the zones saved on the robot stand in for the rooms
  async loadRough(map, zones) {
    // the largest first, so a small zone within another can be tapped; a zone over several others is no room
    const size = z => Math.abs(areaOf(z.vertices));
    const rooms = zones.filter(z => zones.filter(o => size(o) < size(z) && inside(z.vertices, ...middleOf(o.vertices))).length < 2).sort((a, b) => size(b) - size(a));
    const outlines = rooms.map(z => [z.name, z.vertices]), of = hashOf(JSON.stringify([map.id, outlines]));
    if (this.recall("rough")?.of === of) return;
    const d = await this.getData("map", { map_id: map.id }), m = d?.dock?.marker_blocks;
    if (!d?.width) return;
    const mid = b => [(b.pixel_x_min + b.pixel_x_max + 1) / 2, (b.pixel_y_min + b.pixel_y_max + 1) / 2];
    const [from, to] = m?.[100] && m?.[200] ? [mid(m[100]), mid(m[200])] : [];
    const raw = {
      of, map: { width: d.width, height: d.height, ...(d.metadata?.resolution ? { cell_cm: d.metadata.resolution / 10 } : {}) },
      rooms: outlines.map(([name, pts]) => ({ name, outline: pts.map(([x, y]) => [x * d.width, y * d.height]) })),
    };
    if (from) raw.dock = { at: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], faces: Math.round(Math.atan2(to[1] - from[1], to[0] - from[0]) / Math.PI * 2) * 90 };
    else if (d.metadata?.resolution && d.base && !d.base.includes(NO_BASE)) {     // Generation 4 gives millimetres and degrees
      const { resolution, origin_x, origin_y } = d.metadata;
      raw.dock = { at: [(d.base[0] - origin_x) / resolution, (d.base[1] - origin_y) / resolution], faces: d.base[2] || 0 };
    }
    this.keep("rough", raw);
    this.rough(raw);
  }
  rough(raw) {
    try { this.plan = readPlan(raw); } catch { this.plan = null; }
    this.geometry = null;
    if (this.sheet) this.fit();
  }
  async loadSchedule() {
    if (!this.admin || !this.device) return;
    try {
      const data = await this.getData("schedule");
      if (!data || !Array.isArray(data.events)) throw new Error("no schedule");
      this.sched = { enabled: Boolean(data.enabled ?? data.isEnabled), events: data.events };
      this.keep("schedule", this.sched);
    } catch { /* keep the one from before */ }
    this.render(true);
  }
  // the robot's own word on what it is cleaning (a clean started elsewhere, by voice for example)
  async loadLive() {
    if (!this.admin || !this.device) return;
    try {
      const c = (await this.getData("state"))?.cleaning, b = c?.boundary, id = b?.id || c?.boundaryId || c?.boundaryIds?.[0];
      const z = (this.zones?.list || []).find(x => (id ? x.id === id : b?.name && x.name === b.name));
      this.live = { where: z ? z.key : c?.category === 2 ? "house" : c?.category === 3 ? "spot" : null };
    } catch { /* the start tapped here still counts */ }
    this.render(true);
  }

  // ---------- rendering ----------
  render(force) {
    if (!this._hass || !this.page || !this.ids) return;
    const st = this._hass.states;
    if (!force && this.prev && this.watched.every(id => st[id] === this.prev[id])) return;
    const was = this.prev, changed = name => was && was[this.ids[name]]?.state !== st[this.ids[name]]?.state;
    this.prev = Object.fromEntries(this.watched.map(id => [id, st[id]]));
    // a run that just ended, or a schedule changed elsewhere: read the robot's records again
    if (changed("finished")) setTimeout(() => this.loadRuns(), 4000);
    if (changed("events") || changed("schedule")) setTimeout(() => this.loadSchedule(), 2000);
    const ph = this.phase();
    if (ph !== this.lastPh) {
      const busy = x => ["cleaning", "paused", "returning", "error"].includes(x);
      if (busy(ph) && !busy(this.lastPh) && this.lastPh !== "offline") {
        this.live = null;
        this.sel = null;
        for (const wait of [1500, 15000]) setTimeout(() => this.loadLive(), wait);
      } else if (busy(ph) && this.lastPh === "offline" && !this.live) this.loadLive();
      if (busy(this.lastPh) && !busy(ph) && ph !== "offline") { this.live = this.begun = null; this.keep("target", null); }
      this.lastPh = ph;
    }
    this.checkPending(ph);
    const start = this.runStart(ph), target = this.target(ph);
    this.renderStatus(ph, target, start);
    this.renderNote(ph);
    this.renderControls(ph);
    if (this.sheet) {
      this.renderRooms(ph, target);
      this.renderBot(ph, target, start);
    }
    if (this.popup) this.renderPopup(ph);
  }

  checkPending(ph) {
    const p = this.pending;
    if (!p) return;
    if (ph !== p.from) { this.pending = null; return; }
    if (Date.now() > p.until) { this.pending = null; this.toast(WORDS.noAnswer); }
  }

  renderStatus(ph, target, start) {
    const bat = this.battery(), pct = bat === null ? "" : `${Math.round(bat)}%`;
    const so = start ? Math.max(0, Math.round((Date.now() - start) / 60000)) : null, name = target ? this.nameOf(target) : "";
    const known = online(this.st("binOut")) || online(this.st("binFull"));
    const warn = this.isOn("binOut") ? WORDS.noBin : this.isOn("binFull") ? WORDS.binFull : "";
    let title, one = "", time = "", two = true;
    switch (ph) {
      case "offline": [title, one] = WORDS.offline; two = false; break;
      case "docked": {
        const charging = this.isOn("charging") && (bat ?? 100) < 100;
        title = (bat ?? 100) >= 80 ? WORDS.ready : WORDS.chargingUp;
        one = [charging ? WORDS.charging : WORDS.onDock, pct].filter(Boolean).join(" · ");
        break;
      }
      case "idle": title = WORDS.offDock; one = [WORDS.waiting, pct].filter(Boolean).join(" · "); break;
      case "cleaning": {
        title = target === "spot" ? WORDS.cleaningSpot : /explor|persistent/.test(this.st("action")?.state || "") ? WORDS.exploring : WORDS.cleaning;
        const est = target && target !== "spot" ? this.estimate(target) : null, left = est && so !== null ? Math.round(est.mins - so) : null;
        one = target === "spot" ? "" : name;
        if (left !== null) time = left > 0 ? WORDS.left(left) : WORDS.nearlyDone;
        else if (so !== null) time = so < 1 ? (warn ? WORDS.started : WORDS.justStarted) : (warn ? WORDS.underWay : WORDS.soFar)(so);
        break;
      }
      case "paused": title = WORDS.paused; one = name; time = start ? WORDS.began(this.hm(start)) : ""; break;
      case "returning": title = WORDS.goingHome; one = name; time = so ? WORDS.after(so) : ""; break;
      default:
        title = trouble(this.st("error")?.state)?.[1] || WORDS.wrong;
        one = WORDS.since(this.hm(Date.parse(this.st("vac")?.last_changed) || Date.now()));
    }
    // first line where, second line how long and the battery; a bin that needs a hand takes the battery's place
    const bin = known ? `<span class="${warn ? "warn" : ""}">${warn || WORDS.binOk}</span>` : "";
    const rest = (ph === "docked" || ph === "idle" ? [bin] : [time, warn ? bin : pct, time || warn ? "" : bin]).filter(Boolean);
    if (this.ids.vac) this.letter(title, one || (ph === "cleaning" ? WORDS.outThere : ""), two ? rest.join(" · ") : "");
    else this.letter("—", "", "");

    const run = this.runs?.[0], last = Date.parse(this.st("started")?.state || "");
    this.f("history-sub").textContent = run ? [this.dateLabel(run.start, true), this.nameOf(this.where(run))].filter(Boolean).join(", ")
      : Number.isFinite(last) ? `${this.dateLabel(last, true)}, ${this.hm(last)}` : this.runs ? WORDS.noRunsShort : "…";
    if (!this.ids.schedule) return;
    const s = this.schedule(), many = num(this.st("events")?.state);
    if (!this.admin || (!this.sched && !s.draft)) {
      this.f("weekly-sub").textContent = many === null ? "…" : !many ? WORDS.notPlanned : this.switchOn() ? WORDS.planned(many) : WORDS.off;
      return;
    }
    const days = this.mixed ? WORDS.planned(this.sched.events.length) : s.days.length === 7 ? WORDS.everyDay : s.days.length > 3 ? WORDS.someDays(s.days.length) : this.weekOrder(s.days).map(d => WORDS.days[d]).join(", ");
    this.f("weekly-sub").textContent = !s.days.length ? WORDS.notPlanned : !this.switchOn() && !s.draft ? WORDS.off : this.mixed ? days : `${days} ${this.clock(s.time ?? 540)}`;
  }

  // the words in the title block's first cell; on the wide sheet their left end lies on the roll's slope
  letter(title, one, two) {
    const maker = String(this.config.title || `NEATO ${this.model}`).trim().toUpperCase();
    const key = [maker, title, one, two, this.sheet?.key, this.lettering].join("|");
    if (key === this.lettersKey) return;
    this.lettersKey = key;
    const t = this.f("title");
    this.f("maker").textContent = maker;
    t.textContent = title;
    t.classList.toggle("long", title.length > 16);
    this.f("line1").textContent = one;
    this.f("line2").innerHTML = two;
    if (!this.sheet?.wide) return;
    const page = this.page.getBoundingClientRect(), scale = page.width / this.sheet.w;
    if (!scale) { this.lettersKey = null; return; }  // not on screen yet: fit() asks again once it is
    for (const name of ["maker", "title", "line1", "line2"]) bendWords(this.f(name), page.left, scale, this.sheet.h / 810);
  }

  // the strip under the plan: what to do about an error, or an alert to dismiss
  renderNote(ph) {
    let html = "", cls = "";
    if (ph === "error") {
      const code = this.st("error")?.state, t = trouble(code);
      cls = "bad";
      html = esc(t ? t[2] : INVALID.has(code) || !code ? WORDS.checkRobot : WORDS.robotSays(humanize(code)));
    } else if (ph === "idle") html = WORDS.notOnDock;
    else if (ph !== "offline") {
      const code = this.st("alert")?.state;
      if (code && !INVALID.has(code)) {
        const a = ALERTS.find(([re]) => re.test(code)), words = a ? a[1] : humanize(code).toUpperCase();
        if (words) { cls = "alert"; html = `<button type="button" data-tap="dismiss">${esc(words)}${this.ids.dismiss ? ICON.x : ""}</button>`; }
      }
    }
    const n = this.f("note");
    n.hidden = !html;
    n.className = `note ${cls}`;
    this.f("strip")?.setAttribute("visibility", cls === "bad" ? "visible" : "hidden");
    if (n.innerHTML !== html) n.innerHTML = html;
  }

  // ---------- the plan ----------
  drawPlan() {
    const L = this.sheet, plan = this.plan;
    if (!L) return;
    const T = L.map, box = `0 0 ${L.w} ${L.h}`, base = this.f("base");
    // squares of 20 cm in squares of a metre, or the nearest size that isn't too fine for this scale; feet where those are used
    const [fine, bold] = (this.feet ? [[15.24, 76.2], [30.48, 152.4], [60.96, 304.8]] : [[10, 50], [20, 100], [50, 250], [100, 500]]).find(([cm]) => cm * L.unit >= 11) || [100, 500];
    const steps = [[fine * L.unit, 0.045], [bold * L.unit, 0.1]], [ax, ay] = L.corner || [102, 77];
    // on a phone the sheet is as long as the page, so the grid is drawn long and cut off at the paper's end
    this.f("grid").innerHTML = L.wide ? gridSvg(true, L.w, L.h, ax, ay, steps) + blockSvg(L.w, L.h) : gridSvg(false, 2600, L.w, ay + ROLL_ROOM, ax, steps);
    base.setAttribute("viewBox", box);
    this.f("names").setAttribute("viewBox", box);
    this.f("plan").style.height = L.wide ? "" : `${L.h}px`;
    this.namesKey = this.botKey = this.route = null;
    this.f("bot").hidden = !plan?.dock;
    if (!plan) { base.innerHTML = this.f("names").innerHTML = ""; return; }

    if (this.geometry?.wall !== L.wall) this.geometry = { wall: L.wall, ...wallsOf(plan, L.wall), openings: openingsOf(plan.rooms) };
    const { walls, islands, floors, ground, openings } = this.geometry;
    const each = put => plan.rooms.map(r => put(r, esc(r.key))).join("");
    base.innerHTML = `<defs><pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0,0V7" stroke="#fff" stroke-width="1.6" stroke-opacity=".7"/></pattern></defs>
      <path d="${pathsOf(ground, T)}" fill="#0a2a50" fill-opacity=".35" fill-rule="evenodd"/>
      ${each((r, key) => `<path class="room" data-tap="room:${key}" d="${pathOf(r.outline, T)}"/>`)}
      <g pointer-events="none">
      ${each((r, key) => `<path class="floor" data-floor="${key}" d="${pathsOf(floors[r.key], T)}" fill-rule="evenodd"/>`)}
      <path d="${pathsOf(walls, T)}" fill="url(#hatch)" fill-rule="evenodd" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>
      <path d="${pathsOf(islands, T)}" fill="#0f3360"/><path d="${pathsOf(islands, T)}" fill="url(#hatch)" stroke="#fff" stroke-width="1.6"/>
      <path data-f="marks" stroke="#bcd9f2" stroke-opacity=".6"/>
      <g stroke="#fff" stroke-opacity=".95" stroke-width="2.2">${openings.map(([a, b]) => dashed(T(...a), T(...b))).join("")}</g>
      ${each((r, key) => `<path class="edge" data-edge="${key}" d="${pathsOf(floors[r.key].filter(l => areaOf(l) > 0), T)}"/>`)}
      ${this.dockSvg()}</g>${L.wide ? this.sizesSvg() : ""}`;
    const bot = this.$(".bot svg").style;
    bot.width = bot.height = `${L.bot.toFixed(1)}px`;
    bot.margin = `-${(L.bot / 2).toFixed(1)}px`;
  }
  // the way the dock looks into the room, on the page: [degrees, x, y]
  dockWay() {
    const deg = this.plan.dock.faces + this.sheet.turn, r = deg * Math.PI / 180;
    return [deg, Math.cos(r), Math.sin(r)];
  }
  dockSvg() {
    if (!this.plan.dock) return "";
    const [x, y] = this.sheet.map(...this.plan.dock.at), s = this.sheet.bot / 46;
    return `<rect x="-6" y="-15" width="9" height="30" fill="#fff" transform="translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${this.dockWay()[0]}) scale(${s.toFixed(3)})"/>`;
  }
  // the measure lines along the top and the left side
  sizesSvg() {
    const { corner: [xa, ya], size: [w, h], h: H, unit } = this.sheet, f = H / 810, xb = xa + w, yb = ya + h, y = ya - 26, s = xa - 28;
    const tick = (at, up) => `<path d="M${at - 5},${up + 5}L${at + 5},${up - 5}"/><path stroke-opacity=".5" d="M${at},${up - 7}v26"/>`;
    const [tx, ty] = bentAt(s - 9, (ya + yb) / 2, f).split(","), shade = ink(overRoll(BEND, s)[3]).toFixed(2);
    return `<g stroke="#bcd9f2" stroke-width="1.2" fill="none"><path d="M${xa},${y}H${xb}"/>${tick(xa, y)}${tick(xb, y)}</g>
      <text class="dim" x="${(xa + xb) / 2}" y="${y - 8}">${this.length(w / unit)}</text>
      <g stroke="#bcd9f2" stroke-width="1.2" fill="none" opacity="${shade}"><path d="M${bentAt(s, ya, f)}L${bentAt(s, yb, f)}"/>${
        [ya, yb].map(v => `<path d="M${bentAt(s - 5, v + 5, f)}L${bentAt(s + 5, v - 5, f)}"/><path stroke-opacity=".5" d="M${bentLine(s - 7, s + 19, v, f)}"/>`).join("")}</g>
      <text class="dim" transform="translate(${tx},${ty}) rotate(-90)">${this.length(h / unit)}</text>`;
  }

  // which rooms are lit, and the words on them
  renderRooms(ph, target) {
    const plan = this.plan, empty = this.f("empty");
    empty.hidden = Boolean(plan && this.ids.vac);
    empty.textContent = !this.ids.vac ? WORDS.noRobot : ph === "offline" ? WORDS.noPlanOffline : WORDS.noPlan;
    if (!plan) return;
    const busy = ["cleaning", "paused", "error"].includes(ph), on = ph === "returning" ? null : target;
    const lit = key => (busy ? on === key || on === "house" : ph !== "returning" && this.sel === key);
    this.$$("[data-floor]").forEach(el => el.classList.toggle("on", lit(el.dataset.floor)));
    this.$$("[data-edge]").forEach(el => el.classList.toggle("on", busy ? on === el.dataset.edge : lit(el.dataset.edge)));
    const covered = [], html = plan.rooms.map(r => {
      const est = this.estimate(r.key), now = busy && on === r.key ? WORDS.roomNow[ph] : null;
      const { at: [x, y], across, up, size, lines } = this.placeName(r, Boolean(now || est)), sub = now ? now[across > 130 ? 0 : 1] : est ? WORDS.minutes(est.mins) : "";
      const cap = 0.72 * size, high = cap + (lines.length - 1) * 1.1 * size + (sub ? 22 : 0);
      const first = y - high / 2 + cap, side = Math.max(sub ? 40 : 0, ...lines.map(l => this.wordWidth(l) * size / 42)) + 9;
      const [w, h] = up ? [high / 2 + 8, side] : [side, high / 2 + 8];
      covered.push([x - w, y - h, x + w, y + h]);
      return `<g class="${lit(r.key) ? "on" : ""}"${up ? ` transform="rotate(-90 ${x.toFixed(1)} ${y.toFixed(1)})"` : ""}>${lines.map((l, i) => `<text class="n" style="font-size:${size}px" x="${x.toFixed(1)}" y="${(first + i * 1.1 * size).toFixed(1)}">${esc(l)}</text>`).join("")}${
        sub ? `<text class="t" x="${x.toFixed(1)}" y="${(first + (lines.length - 1) * 1.1 * size + 22).toFixed(1)}">${sub}</text>` : ""}</g>`;
    }).join("");
    if (this.namesKey === html) return;
    this.namesKey = html;
    this.f("names").innerHTML = html;
    // the legs, except those a name would cover
    const legs = plan.marks.map(p => this.sheet.map(...p)).filter(([x, y]) => !covered.some(b => x > b[0] && x < b[2] && y > b[1] && y < b[3]));
    this.f("marks").setAttribute("d", legs.map(([x, y]) => `M${(x - 3).toFixed(1)},${y.toFixed(1)}h6M${x.toFixed(1)},${(y - 3).toFixed(1)}v6`).join(""));
  }
  // how wide a word is in the plan's lettering, in px at 21 px high
  wordWidth(text) {
    if (!this.widths[text]) {
      const svg = this.f("names"), t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("class", "n");
      t.textContent = text;
      svg.append(t);
      const width = t.getComputedTextLength?.() || 0;
      t.remove();
      if (!width) return text.length * 14.3;
      this.widths[text] = width;
    }
    return this.widths[text];
  }
  // where a room's name goes, how big, and on how many lines; worked out once per layout
  placeName(r, sub) {
    this.places = this.places?.key === `${this.sheet.key}|${this.lettering}` ? this.places : { key: `${this.sheet.key}|${this.lettering}` };
    const id = `${r.key}|${sub}`;
    if (this.places[id]) return this.places[id];
    const { wide, map: T, bot } = this.sheet, full = wide ? 21 : 19, name = r.name.toUpperCase(), words = name.split(" ");
    // on two lines: cut where the longer one is shortest
    const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")]);
    const pair = cuts.sort((a, b) => Math.max(...a.map(l => this.wordWidth(l))) - Math.max(...b.map(l => this.wordWidth(l))))[0];
    const room = r.outline.map(p => T(...p)), solids = this.plan.solid.map(s => s.map(p => T(...p))), avoid = [];
    if (this.plan.dock) {
      const [x, y] = this.parked(), b = bot * 0.55;
      avoid.push([[x - b, y - b], [x + b, y - b], [x + b, y + b], [x - b, y + b]]);
    }
    // a small zone within this one, when the robot's zones stand in for the rooms
    for (const o of this.plan.rooms) if (o !== r && areaOf(o.outline) < areaOf(r.outline) && inside(r.outline, ...middleOf(o.outline))) avoid.push(o.outline.map(p => T(...p)));
    const own = Array.isArray(r.label) ? r.label : r.label?.[wide ? "wide" : "tall"];
    const at = own && T(...own), holds = (w, h) => {
      for (let i = -8; i <= 8; i++) for (let j = -4; j <= 4; j++) {
        const p = [at[0] + i * w / 16, at[1] + j * h / 8];
        if (!inside(room, ...p) || solids.some(s => inside(s, ...p))) return false;
      }
      return true;
    };
    if (own && !inside(room, ...at)) return (this.places[id] = { at, across: Infinity, size: full, lines: [name] });
    // the biggest lettering that fits, on one line or two. Upright only in a corridor, or where nothing else fits
    const [left, top, right, bottom] = boundsOf([room]), corridor = bottom - top > 1.6 * (right - left), upright = [[full, true], [17, true], [14.5, true], [12.5, true]];
    for (const [size, up] of [[full], [17], [14.5], ...(corridor ? [...upright, [12.5]] : [[12.5], ...upright])]) {
      for (const lines of pair ? [[name], pair] : [[name]]) {
        const w = Math.max(sub ? 56 : 0, ...lines.map(l => this.wordWidth(l) * size / 21)) + 12, h = 0.72 * size + (lines.length - 1) * 1.1 * size + (sub ? 22 : 0) + 10;
        const box = up ? [h, w] : [w, h];
        const spot = own ? holds(...box) && { at, across: holds(140, 20) ? 140 : 0 } : labelSpot(room, solids, avoid, ...box);
        if (spot) return (this.places[id] = { ...spot, size, lines, up });
      }
    }
    // too small for any of them: in the middle, as small as it gets
    const spot = own ? { at, across: 0 } : labelSpot(room, solids, [], 6, 6) || { at: [(left + right) / 2, (top + bottom) / 2], across: 0 };
    return (this.places[id] = { ...spot, size: 12.5, lines: pair || [name] });
  }

  // the drawn robot: on the dock, roaming the room it cleans, stopped where it was, or heading home
  parked(ahead = 0.552, aside = 0) {
    const [x, y] = this.sheet.map(...this.plan.dock.at), [, dx, dy] = this.dockWay(), b = this.sheet.bot;
    return [x + (dx * ahead - dy * aside) * b, y + (dy * ahead + dx * aside) * b];
  }
  // somewhere near the dock but off it, on open floor
  nearDock() {
    const { cell } = this.sheet, route = this.router();
    const spots = [[1.5, 0.7], [1.5, -0.7], [1.7, 0], [2.4, 0]].map(([a, b]) => this.parked(a, b));
    return spots.find(p => route.clear[route.square(cell(...p))] >= route.reach) || spots[2];
  }
  router() {
    return (this.route = this.route || new Route(this.plan, Math.max(1.5, this.sheet.bot * 0.43 / this.sheet.k)));
  }
  renderBot(ph, target, start) {
    if (!this.plan?.dock) return;
    const bot = this.f("bot"), L = this.sheet, on = ["cleaning", "paused", "error"].includes(ph);
    bot.className = `bot ${ph}`;
    const key = `${on ? target || "house" : ph}|${L.key}`;
    if (this.botKey !== key) {
      const from = this.drive && this.botKey?.endsWith(`|${L.key}`) ? this.botAt() : null;
      this.botKey = key;
      this.drive?.cancel();
      this.drive = null;
      const deg = this.dockWay()[0], n = this.plan.rooms.findIndex(r => r.key === target);
      if (on && target === "spot") {
        const [x, y] = this.nearDock(), s = Math.max(12, 32 * L.unit);
        this.roam([[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s], [x - s, y - s]], true, start || Date.now());
      } else if (on) {
        const route = this.router(), cells = route.loop(n < 0 ? null : n, L.cell(...this.parked(1.5)));
        const middle = n < 0 ? this.nearDock() : this.placeName(this.plan.rooms[n], false).at;
        if (cells.length > 2) this.roam(cells.map(c => L.map(...c)), true, start || Date.now()); else this.park(middle, deg);
      } else if (ph === "returning") {
        const biggest = this.plan.rooms.reduce((a, b) => (areaOf(b.outline) > areaOf(a.outline) ? b : a));
        const begin = from || this.placeName(this.plan.rooms[n] || biggest, false).at;
        const cells = this.router().way(L.cell(...begin), L.cell(...this.parked(1.5)));
        this.roam([begin, ...cells.map(c => L.map(...c))], false, Date.parse(this.st("vac")?.last_changed) || Date.now());
      } else if (ph === "idle" || (ph === "offline" && this.st("docked")?.state === "off")) this.park(this.nearDock(), deg);
      else this.park(this.parked(), deg);
    }
    if (this.drive && ph !== "returning") {
      if (ph === "cleaning" && this.drive.playState === "paused") this.drive.play();
      if (ph !== "cleaning" && this.drive.playState === "running") this.drive.pause();
    }
  }
  // where the drawn robot is at this moment, on the page
  botAt() {
    const m = new DOMMatrixReadOnly(getComputedStyle(this.f("bot")).transform);
    return m.e || m.f ? [m.e, m.f] : null;
  }
  park([x, y], deg) { this.f("bot").style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${deg}deg)`; }
  // One animation along the whole route (transform only, so it costs a tablet next to nothing): straight drives with a turn
  // on the spot at each corner. It starts where the run's age says, so a reload doesn't send it back.
  roam(pts, loop, since) {
    const speed = SPEED * this.sheet.unit, steps = [];
    let time = 0, deg = 0, heading = null, first = null;
    const mark = ([x, y]) => steps.push([time, `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${deg.toFixed(1)}deg)`]);
    const face = to => { const by = ((to - heading + 540) % 360) - 180; if (Math.abs(by) > 1) { time += 0.15 + Math.abs(by) / 160; deg += by; } heading = to; };
    for (let i = 0; i + 1 < pts.length; i++) {
      const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      const to = Math.atan2(dy, dx) * 180 / Math.PI;
      if (heading === null) heading = deg = first = to; else face(to);
      mark(pts[i]);
      time += len / speed;
      mark(pts[i + 1]);
    }
    if (loop && heading !== null) { face(first); mark(pts[pts.length - 1]); }
    const bot = this.f("bot");
    if (!steps.length || !bot.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.park(pts[loop ? Math.floor(pts.length / 2) : pts.length - 1] || this.parked(), this.dockWay()[0]);
      return;
    }
    bot.style.transform = steps[steps.length - 1][1];
    this.drive = bot.animate(steps.map(([t, transform]) => ({ offset: Math.min(1, t / time), transform })), { duration: time * 1000, iterations: loop ? Infinity : 1, fill: "forwards" });
    const age = Math.max(0, Date.now() - since);
    this.drive.currentTime = loop ? age % (time * 1000) : Math.min(age, time * 1000);
  }

  renderControls(ph) {
    const p = this.pending, est = this.estimate(this.sel || "house"), busy = verb => (p?.verb === verb ? " busy" : "");
    const go = (verb, cls, icon, [label, sub, waiting]) =>
      `<button type="button" class="cta ${cls}${busy(verb)}" data-tap="${verb}"${ph === "offline" ? " disabled" : ""}>${icon}<span><b>${esc(p?.verb === verb ? waiting : label)}</b>${
        p?.verb === verb ? `<small>${WORDS.asking}</small>` : sub ? `<small>${sub}</small>` : ""}</span></button>`;
    const stop = `<button type="button" class="stop${busy("stop")}" data-tap="stop">${ICON.stop}<span>${WORDS.stop[p?.verb === "stop" ? 1 : 0]}</span></button>`;
    let html;
    if (ph === "cleaning" || ph === "returning") html = go("pause", "pause", ICON.pause, WORDS.pause) + stop;
    else if (ph === "paused" || ph === "error") html = go("resume", "", ICON.play, WORDS.resume) + stop;
    else {
      const label = this.sel ? WORDS.cleanRoom(this.nameOf(this.sel)) : WORDS.cleanHouse;
      html = go("clean", "", ICON.play, [label, est ? WORDS.about(this.sel ? WORDS.minutes(est.mins) : durationWords(est.mins)) : "", WORDS.starting]);
    }
    const big = this.f("big");
    big.classList.toggle("two", html.includes('class="stop'));
    if (this.bigHtml !== html) { this.bigHtml = html; big.innerHTML = html; }

    // power and route: the robot's saved choice for the next clean, with the options this robot has
    const seg = name => {
      const opts = this.st(name)?.attributes?.options;
      return Array.isArray(opts) && opts.length > 1 ? `<div class="opt"><span class="lab">${WORDS[name === "mode" ? "power" : "route"]}</span><span class="o${opts.length < 3 ? " even" : ""}">${
        opts.map(v => `<button type="button" data-of="${name}" data-pick="${esc(v)}" data-tap="pick:${name}:${esc(v)}">${esc(WORDS.options[v] || humanize(v).toUpperCase())}</button>`).join("")}</span></div>` : "";
    };
    const optsHtml = seg("mode") + seg("route"), opts = this.f("opts");
    // an unavailable select has no options to show; then the ones from before stay
    if (optsHtml !== this.optsHtml && (optsHtml || !this.optsHtml)) { this.optsHtml = optsHtml; opts.innerHTML = optsHtml; }
    opts.classList.toggle("later", !["docked", "idle", "offline"].includes(ph));
    this.$$("[data-pick]").forEach(b => { b.classList.toggle("on", b.dataset.pick === this.pick(b.dataset.of)); b.disabled = ph === "offline"; });
    // what this robot doesn't have leaves its place to the rest
    this.$('[data-link="weekly"]').hidden = !this.ids.schedule;
    opts.hidden = !this.optsHtml;
    const more = Math.max(0, (this.sheet?.w || 0) - DESIGN_W);
    this.f("block").style.gridTemplateColumns = `${214 + more * 0.15}px ${this.optsHtml ? `${268 + more * 0.3}px 1fr` : "1fr"} ${260 + more * 0.25}px`;

    // out of reach, the integration may no longer know what the robot can do: then the buttons only turn grey
    const can = what => ph === "offline" || this.can(what);
    const act = (name, there, { off = false, hot = false } = {}) => {
      const b = this.$(`[data-act="${name}"]`);
      b.hidden = !there;
      b.disabled = off || ph === "offline";
      b.classList.toggle("hot", hot && !b.disabled);
      b.classList.toggle("busy", p?.verb === name);
    };
    act("spot", can("spot") && this.ids.spotW, { off: ph !== "docked" && ph !== "idle" });
    act("find", can("locate"), { hot: ph === "error" || Date.now() < (this.beeping || 0) });
    act("dock", can("home"), { off: ph === "docked" || ph === "returning", hot: ph === "idle" });
  }

  // ---------- popups ----------
  open(name) {
    if (this.popup === name) return;
    if (name && name !== "spot" && !this.admin) { this.toast(WORDS.adminOnly); return; }
    this.popup = name;
    this.popHtml = null;
    this.f("scrim").hidden = !name;
    if (name === "history" && this._hass) this.loadRuns();
    if (name === "weekly" && this._hass) this.loadSchedule();
    if (name) this.renderPopup(this.phase());
  }
  renderPopup(ph) {
    const html = { history: () => this.historyHtml(), weekly: () => this.weeklyHtml(ph), spot: () => this.spotHtml(ph) }[this.popup]();
    if (this.popHtml === html) return;
    this.popHtml = html;
    const pop = this.f("pop"), scroll = pop.scrollTop;
    pop.className = `pop ${this.popup}`;
    morph(pop, html);
    pop.scrollTop = scroll;
    if (this.popup === "history") pop.querySelectorAll("canvas").forEach(c => this.drawRun(c, this.runs.find(r => String(r.id) === c.dataset.run)));
  }
  head(title, extra = "") {
    return `<header><h2>${title}</h2><span class="hr">${extra}<button type="button" class="x" data-tap="close" aria-label="Close">${ICON.x}</button></span></header>`;
  }
  historyHtml() {
    const runs = this.runs, head = this.head(WORDS.recent);
    if (!runs) return `${head}<p class="foot">${this.runsFailed ? WORDS.noHistory : WORDS.readingHistory}</p>`;
    if (!runs.length) return `${head}<p class="foot">${WORDS.noRuns}</p>`;
    const est = this.estimate("house");
    return `${head}<div class="tiles">${runs.slice(0, RUNS_SHOWN).map(r => {
      const w = this.runWords(r);
      return `<div class="tile ${w.cls}">${this.plan ? `<canvas data-run="${esc(r.id)}" data-ready="${this.driven[r.id] ? 1 : 0}"></canvas>` : ""}
        <div class="tw"><b>${this.dateLabel(r.start)}<i>${this.hm(r.start)}</i></b><span><u>${esc(this.nameOf(this.where(r)) || WORDS.someClean)}</u><em>${WORDS.minutes(w.mins)}</em></span>${w.note ? `<small>${esc(w.note)}</small>` : ""}</div></div>`;
    }).join("")}</div>${est ? `<p class="foot">${WORDS.usual(durationWords(est.mins), est.batt ? batteryWords(est.batt) : "")}</p>` : ""}`;
  }
  // a past run on a small plan: the floor it drove, inside the house's walls
  drawRun(c, r) {
    const plan = this.plan, { wide, turn, wall } = this.sheet, [bw, bh] = wide ? [245, 147] : [146, 146], px = 3;
    const [x0, y0, x1, y1] = plan.box, [there] = turned(plan.box, turn), [pw, ph] = turn % 180 ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
    const k = Math.min(bw / (pw + 2 * wall), bh / (ph + 2 * wall)), w = Math.ceil((pw + 2 * wall) * k), h = Math.ceil((ph + 2 * wall) * k);
    c.width = w * px; c.height = h * px;
    c.style.width = `${w}px`; c.style.height = `${h}px`;
    const g = c.getContext("2d"), T = (x, y) => { const [u, v] = there(x, y); return [(u + wall) * k, (v + wall) * k]; };
    g.scale(px, px);
    const floor = new Path2D(pathsOf(this.geometry.ground, T)), d = r && this.driven[r.id];
    g.fillStyle = "rgba(6,26,51,.6)";
    g.fill(floor, "evenodd");
    if (d?.fit) {
      const [cs, sn, tx, ty] = d.fit, side = Math.max(0.6, k * 1.35), { cells } = decodeRun({ rle: d.rle, width: d.w });
      g.save();
      g.clip(floor, "evenodd");
      g.fillStyle = { ok: "#8fc7f2", bad: "#ff9b7d", plain: "#8b9fb4" }[this.runWords(r).cls];
      g.beginPath();
      for (let i = 0; i < cells.length; i += 2) {
        const [x, y] = T(cs * cells[i] - sn * cells[i + 1] + tx, sn * cells[i] + cs * cells[i + 1] + ty);
        g.rect(x - side / 2, y - side / 2, side, side);
      }
      g.fill();
      g.restore();
    }
    g.fillStyle = "#e8f2fb";
    g.fill(new Path2D(pathsOf(this.geometry.walls, T)), "evenodd");
  }

  spotHtml(ph) {
    const s = this.spotSize(), off = ph === "offline" || s.w === null ? " disabled" : "";
    return `${this.head(WORDS.spotTitle)}<div class="row"><div><span class="lab">${WORDS.size}</span><b class="v${s.draft ? " draft" : ""}">${this.spotText()}</b></div>
      <div class="steps"><button type="button" data-tap="size:-1" data-repeat${off}>−</button><button type="button" data-tap="size:1" data-repeat${off}>+</button></div></div>
      <p class="foot">${WORDS.spotHelp}</p>
      <button type="button" class="go" data-tap="spot"${ph === "docked" || ph === "idle" ? "" : " disabled"}>${ICON.play}${WORDS.startSpot}</button>`;
  }
  spotSize() {
    const w = num(this.st("spotW")?.state), h = num(this.st("spotH")?.state), d = this.spotDraft;
    if (d) {
      if (d.sent && ((w === d.w && h === d.h) || Date.now() > d.until)) {
        this.spotDraft = null;
        if (w !== d.w || h !== d.h) this.toast(WORDS.spotNotTaken);
      } else return { w: d.w, h: d.h, draft: true };
    }
    return { w, h, draft: false };
  }
  spotText() {
    const { w, h } = this.spotSize();
    if (w === null || h === null) return "—";
    if (this.feet) return `${(w / 30.48).toFixed(1)} × ${(h / 30.48).toFixed(1)} ft`;
    return `${this.length(w).replace(" m", "")} × ${this.length(h)}`;
  }
  // the weekly clean as shown: a choice being made, else what the robot reported
  schedule() {
    const ev = Array.isArray(this.sched?.events) ? this.sched.events : [], id = ev[0]?.boundary?.id || ev[0]?.boundaryId || null;
    const real = {
      days: [...new Set(ev.map(e => Number(e.day)).filter(d => d >= 0 && d <= 6))].sort(), time: minsOf(ev[0]?.startTime), mode: ev[0]?.mode,
      zone: id ? (this.zones?.list || []).find(z => z.id === id)?.key || id : null,
    };
    const d = this.schedDraft;
    if (d) {
      const same = d.days.join() === real.days.join() && ((d.time === real.time && d.zone === real.zone) || !d.days.length);
      if (d.sent && (same || Date.now() > d.until)) {
        this.schedDraft = null;
        if (!same) this.toast(WORDS.weekNotTaken);
      } else return { ...real, days: d.days, time: d.time, zone: d.zone, draft: true };
    }
    // a room picked before any day is remembered on the page until a day makes it a plan
    return { ...real, zone: real.days.length ? real.zone : this.weekZone ?? null, draft: false };
  }
  // The robot can hold a different time, room and power for every clean. This page plans one for all days; a plan with more
  // to it, made in the Vacuula app, is shown as it is and left alone.
  get mixed() {
    const ev = this.schedDraft ? [] : this.sched?.events || [], what = e => [e.startTime, e.mode, e.boundary?.id || e.boundaryId || null].join();
    return ev.some(e => what(e) !== what(ev[0])) || new Set(ev.map(e => e.day)).size < ev.length;
  }
  switchOn() {
    const real = this.isOn("schedule"), t = this.toggling;
    if (!t) return real;
    if (real === t.on || Date.now() > t.until) { this.toggling = null; return real; }
    return t.on;
  }
  weeklyHtml(ph) {
    const s = this.schedule(), on = this.switchOn(), time = this.clock(s.time ?? 540), off = ph === "offline" ? " disabled" : "", none = off || (s.days.length ? "" : " disabled");
    const when = WORDS.each(s.days.length === 7 ? "" : listWords(this.weekOrder(s.days).map(d => WORDS.days[d]))), what = WORDS.where(s.zone ? this.nameOf(s.zone) : "");
    const power = WORDS.options[s.mode === 2 ? "turbo" : "eco"].toLowerCase();
    let note;
    if (!s.days.length) note = WORDS.tapDays;
    else if (on || s.draft) note = WORDS.plan(what, when, time, s.draft ? WORDS.saving : `, ${power}`);
    else note = WORDS.planOff(what, when, time);
    const places = [[null, WORDS.house], ...(this.zones?.list || []).map(z => [z.key, z.name])], dr = s.draft ? " draft" : "";
    const head = this.head(WORDS.weeklyTitle, `<button type="button" class="toggle${on ? " on" : ""}" data-tap="sched-toggle" aria-label="${WORDS.weeklyTitle}"${off || (online(this.st("schedule")) ? "" : " disabled")}></button>`);
    if (this.mixed) {
      const all = [...this.sched.events].sort((a, b) => ((a.day - this.firstDay + 7) % 7) - ((b.day - this.firstDay + 7) % 7) || a.startTime.localeCompare(b.startTime));
      const at = e => (this.zones?.list || []).find(z => z.id === (e.boundary?.id || e.boundaryId))?.name || e.boundary?.name || (e.boundaryId ? WORDS.someClean : WORDS.house);
      return `${head}<ul class="list">${all.map(e => `<li><b>${WORDS.days[e.day]}</b><i>${this.clock(minsOf(e.startTime) ?? 0)}</i><span>${esc(at(e))}</span><em>${WORDS.options[e.mode === 2 ? "turbo" : "eco"]}</em></li>`).join("")}</ul><p class="foot">${WORDS.mixed}</p>`;
    }
    return `${head}<span class="lab">${WORDS.daysLabel}</span><div class="days">${this.weekOrder([0, 1, 2, 3, 4, 5, 6]).map(i => `<button type="button" class="${s.days.includes(i) ? `on${dr}` : ""}" data-tap="day:${i}"${off}>${WORDS.days[i].toUpperCase()}</button>`).join("")}</div>
      <span class="lab">${WORDS.whereLabel}</span><div class="places" style="grid-template-columns:repeat(${Math.ceil(places.length / Math.ceil(places.length / 5))},1fr)">${
        places.map(([k, l]) => `<button type="button" class="${s.zone === k ? `on${s.days.length ? dr : ""}` : ""}" data-tap="place:${esc(k ?? "")}"${off}>${esc(l.toUpperCase())}</button>`).join("")}</div>
      <div class="row"><div><span class="lab">${WORDS.atLabel}</span><b class="v${dr}">${time}</b></div>
      <div class="steps"><button type="button" data-tap="at:-1" data-repeat${none}>−</button><button type="button" data-tap="at:1" data-repeat${none}>+</button></div></div>
      <p class="foot">${esc(note)}</p>`;
  }

  // ---------- presses ----------
  onDown(e) {
    if (e.button) return;
    const el = e.target.closest("[data-tap]");
    if (!el || el.disabled) return;
    this.cancelPress();
    const press = { el, x: e.clientX, y: e.clientY, held: false };
    el.classList.add("pressing");
    if (el.hasAttribute("data-repeat")) {
      press.timer = setTimeout(() => {
        press.held = true;
        this.run(el.dataset.tap);
        press.repeat = setInterval(() => this.run(el.dataset.tap), 160);
      }, 420);
    }
    this.press = press;
  }
  onUp(e) {
    const press = this.press;
    if (!press) return;
    this.press = null;
    clearTimeout(press.timer);
    clearInterval(press.repeat);
    press.el.classList.remove("pressing");
    if (press.held) return;
    const el = e.target.closest("[data-tap]");
    if (el === press.el && !el.disabled) this.run(el.dataset.tap);
  }
  cancelPress() {
    if (!this.press) return;
    clearTimeout(this.press.timer);
    clearInterval(this.press.repeat);
    this.press.el.classList.remove("pressing");
    this.press = null;
  }

  // a robot command: shown as under way until the robot changes what it is doing (or PENDING_MS pass)
  async command(verb, service, data = {}, domain = "vacuum") {
    if (this.pending?.verb === verb) return;
    this.pending = { verb, from: this.phase(), until: Date.now() + PENDING_MS };
    clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => this.render(true), PENDING_MS + 100);
    this.render(true);
    const ok = await this.call(domain, service, domain === "vacuum" ? { entity_id: this.ids.vac, ...data } : { device_id: this.device, ...data });
    if (!ok && this.pending?.verb === verb) { this.pending = null; this.render(true); }
  }
  // the whole house, or just the picked room (which the robot can only start from its dock)
  clean() {
    const z = this.sel ? this.zone(this.sel) : null;
    if (z && this.st("docked")?.state === "off") { this.toast(WORDS.fromDock); return; }
    this.begun = { where: z ? z.key : "house", at: Date.now() };
    this.keep("target", this.begun);
    if (!z) { this.command("clean", "start"); return; }
    const mode = this.pick("mode"), navigation = this.pick("route");
    this.command("clean", "clean", { map_id: this.zones.map, zone_ids: [z.id], ...(mode ? { mode } : {}), ...(navigation ? { navigation } : {}) }, DOMAIN);
  }

  run(action) {
    const [verb, ...more] = action.split(":"), rest = more.join(":"), [a, b] = more;
    switch (verb) {
      case "room": {
        if (!["docked", "idle", "offline"].includes(this.phase())) break;
        if (!this.admin) { this.toast(WORDS.adminOnly); break; }
        if (this.room(rest)?.zone === null) { this.toast(WORDS.withHouse(this.nameOf(rest))); break; }
        if (!this.zone(rest)) { this.toast(this.zones ? WORDS.noZone(this.room(rest)?.zone) : WORDS.readingZones); break; }
        this.sel = this.sel === rest ? null : rest;
        this.render(true);
        break;
      }
      case "open": this.open(a); break;
      case "close": this.open(null); break;
      case "clean": this.clean(); break;
      case "resume": this.command("resume", "start"); break;
      case "pause": this.command("pause", "pause"); break;
      case "stop": this.command("stop", "stop"); break;
      case "dock": this.command("dock", "return_to_base"); break;
      case "spot": this.open(null); this.command("spot", "clean_spot"); break;
      case "find":
        this.beeping = Date.now() + 4000;
        this.call("vacuum", "locate", { entity_id: this.ids.vac }).then(ok => { if (!ok) this.beeping = 0; this.render(true); });
        setTimeout(() => this.render(true), 4100);
        this.render(true);
        break;
      case "pick":
        if (this.pick(a) === b) break;
        this.picks[a] = { value: b, until: Date.now() + PICK_MS };
        clearTimeout(this.pickTimer);
        this.pickTimer = setTimeout(() => this.render(true), PICK_MS + 100);
        this.call("select", "select_option", { entity_id: this.ids[a], option: b });
        this.render(true);
        break;
      case "size": this.stepSpot(Number(a)); break;
      case "day": this.toggleDay(Number(a)); break;
      case "at": this.stepTime(Number(a)); break;
      case "place": {
        const zone = rest || null;
        if (this.schedule().zone === zone) break;
        if (!this.schedule().days.length) { this.weekZone = zone; this.render(true); break; }
        this.draftSchedule(d => { d.zone = zone; }, TAP_WAIT);
        break;
      }
      case "sched-toggle": {
        const on = !this.switchOn();
        if (on && !this.schedule().days.length) { this.toast(WORDS.daysFirst); break; }
        this.toggle(on);
        this.render(true);
        break;
      }
      case "dismiss": if (this.ids.dismiss) this.call("button", "press", { entity_id: this.ids.dismiss }); break;
      default: break;
    }
  }
  toggle(on) {
    this.toggling = { on, until: Date.now() + PICK_MS };
    this.call("switch", on ? "turn_on" : "turn_off", { entity_id: this.ids.schedule });
  }

  // spot size: both sides move together in SPOT_STEP cm; sent once the taps stop
  stepSpot(dir) {
    const s = this.spotSize(), limits = [this.st("spotW")?.attributes, this.st("spotH")?.attributes];
    if (s.w === null || s.h === null) return;
    const lo = Math.max(...limits.map(l => num(l?.min) ?? 100)), hi = Math.min(...limits.map(l => num(l?.max) ?? 400));
    const step = v => clamp(Math.round((v + dir * SPOT_STEP) / SPOT_STEP) * SPOT_STEP, lo, hi);
    this.spotDraft = { w: step(s.w), h: step(s.h), sent: false, until: 0 };
    clearTimeout(this.spotTimer);
    this.spotTimer = setTimeout(async () => {
      const d = this.spotDraft;
      if (!d) return;
      d.sent = true;
      d.until = Date.now() + PICK_MS;
      setTimeout(() => this.render(true), PICK_MS + 100);
      const ok = await this.call("number", "set_value", { entity_id: this.ids.spotW, value: d.w })
        && await this.call("number", "set_value", { entity_id: this.ids.spotH, value: d.h });
      if (!ok) this.spotDraft = null;
      this.render(true);
    }, TAP_WAIT);
    this.render(true);
  }

  // weekly clean: days, room and time make one schedule, sent as a whole once the taps stop
  draftSchedule(change, wait) {
    const s = this.schedule(), d = { days: [...s.days], time: s.time ?? 540, zone: s.zone, sent: false, until: 0 };
    change(d);
    d.days.sort();
    this.schedDraft = d;
    clearTimeout(this.schedTimer);
    this.schedTimer = setTimeout(() => this.saveSchedule(), wait);
    this.render(true);
  }
  toggleDay(day) {
    this.draftSchedule(d => { d.days = d.days.includes(day) ? d.days.filter(x => x !== day) : [...d.days, day]; }, DAY_WAIT);
    this.weekZone = this.schedDraft.zone;   // the room stays picked when the last day is taken out
  }
  stepTime(dir) {
    this.draftSchedule(d => { d.time = (Math.round(d.time / TIME_STEP) * TIME_STEP + dir * TIME_STEP + 1440) % 1440; }, TAP_WAIT);
  }
  async saveSchedule() {
    const d = this.schedDraft;
    if (!d) return;
    d.sent = true;
    d.until = Date.now() + SCHED_HOLD;
    const mode = this.pick("mode") === "turbo" ? 2 : 1, boundaryId = d.zone ? this.zone(d.zone)?.id || d.zone : null;
    const events = d.days.map(day => ({ mode, day, startTime: hhmm(d.time), ...(boundaryId ? { boundaryId } : {}) }));
    const ok = await this.call(DOMAIN, "set_schedule", { device_id: this.device, events });
    if (!ok) { this.schedDraft = null; this.render(true); return; }
    // a planned week only runs while the schedule is switched on; an empty one is switched off
    if (Boolean(events.length) !== this.isOn("schedule")) this.toggle(Boolean(events.length));
    setTimeout(() => this.loadSchedule(), 2500);
    setTimeout(() => this.render(true), SCHED_HOLD + 100);
    this.render(true);
  }

  toast(text) {
    const t = this.$(".toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  async call(domain, service, data) {
    try {
      await this._hass.callService(domain, service, data);
      return true;
    } catch (err) {
      this.toast(WORDS.failed(err?.message || "error"));
      return false;
    }
  }
}

if (!customElements.get(TAG)) customElements.define(TAG, VacuulaBlueprintCard);
window.customCards = window.customCards || [];
if (!window.customCards.some(c => c.type === TAG)) {
  window.customCards.push({ type: TAG, name: "Vacuula blueprint", description: "Your home as a blueprint, for a Neato robot vacuum." });
}

// for tests and other tools
export { decodeRun, fitRun, readPlan, wallsOf, openingsOf, labelSpot, Route, turned, areaOf, inside };
