# Blueprint dashboard

![A blueprint of a made-up home on a tablet, with the kitchen picked for cleaning](images/tablet.webp)

This is the vacuum page of my own dashboard, rebuilt so it can show any home. It
draws the home as a blueprint. Tap a room, press the large button, and the robot
cleans just that room.

It is one card for Home Assistant, without a build step or other plugins. It needs
the [Vacuula Client integration](../../README.md) from this repository. Every home on
this page is made up.

## What it does

<img align="right" width="140" src="images/phone.webp" alt="The upright layout on a phone, while one room is being cleaned">

- **Cleans the whole home or one room.** While the robot works, that room is lit, a
  small robot roams there, and the button becomes Pause and Stop.
- **HISTORY** shows the latest cleans, each with the floor the robot really covered.
- **WEEKLY CLEAN** sets the days, the time and the room of a Generation 3 robot's own
  schedule.
- **POWER**, **ROUTE**, **SPOT**, **FIND ME** and **DOCK** are the robot's usual
  controls.
- Says in plain words what the robot is doing, what is wrong and what to do about it.
- Fits tablets, wide tablets and phones, and follows Home Assistant's units and clock.

<br clear="right">
<br>

<p>
  <img width="32%" src="images/cleaning.webp" alt="One room lit while the robot cleans it">
  <img width="32%" src="images/history.webp" alt="Six past cleans, each drawn on a small plan">
  <img width="32%" src="images/weekly.webp" alt="Choosing the days, the room and the time of the weekly clean">
</p>

## Set it up with your coding agent

The card can't know your walls and doors, so someone has to draw them once. A coding
agent such as Claude Code can do most of that. It reads the robot's own map, drafts
the plan, corrects it together with you, shows you a preview and then puts it on your
dashboard. [AGENT_GUIDE.md](AGENT_GUIDE.md) tells it how. Copy this to your agent:

```text
Clone https://github.com/moryoav/ha-vacuula-client and follow
examples/blueprint-dashboard/AGENT_GUIDE.md to set up the blueprint vacuum page for my
home. Ask me before you change anything in Home Assistant or on the robot.
```

Have these ready:

- Your robot online, with a saved map and a named zone for each room in the Vacuula app.
- A long-lived access token of a Home Assistant administrator. The guide says where to
  put it, so it stays out of the chat. Delete it when the work is done.
- Which Home Assistant user is signed in on the tablet or phone that will show the page.
  Picking a room needs an administrator.
- A little time to say which wall is wrong and what that dark spot in the living room is.

![A robot's map with its zones and the drafted plan over it](images/map.webp)

*What the agent starts from: a robot's map, here of the made-up home, with the drafted
plan in red.*

## Try it without a plan

Copy `vacuula-blueprint-card.js`, `sheet-wide.webp` and `sheet-tall.webp` to
`/config/www/vacuula-blueprint/`. Under **Settings > Dashboards > ⋮ > Resources** add
`/local/vacuula-blueprint/vacuula-blueprint-card.js?v=1` as a JavaScript module. Then
add a view of the type **Panel (single card)** with this card:

```yaml
type: custom:vacuula-blueprint-card
```

It then draws the robot's own zones as rooms. That is enough to clean room by room, and
a proper plan can follow later. The first lines of the card's file list all settings.

To see the page without a robot or Home Assistant, run
`python -m http.server 8099 --bind 127.0.0.1` in this folder and open
<http://127.0.0.1:8099/preview.html>.

## Good to know

- I use it with a Botvac D5 (Generation 3). The Generation 4 part (D8 to D10) follows
  what the integration reports for those robots, but I haven't tried it on one.
- Rooms, HISTORY and WEEKLY CLEAN work only for a Home Assistant administrator, since the
  integration keeps maps and advanced actions to them. Other users see the plan and can
  clean the whole home.
- The robot cleans one room per run and starts it only from its dock.
- The robot doesn't report where it is. The small robot on the plan is decoration.
- The plan belongs to one saved map. After a new map it has to be drawn again.
- The weekly times need Vacuula 1.1.0 or newer.
- **Your plan is private.** It shows your home, so keep it out of public places. It
  belongs in the card's configuration, not in `/config/www`, which Home Assistant serves
  without asking for a sign-in.
- The typefaces come from Google Fonts. Add `fonts: false` to load nothing from outside.

HACS doesn't install or update this card. To update it, copy the files again and raise
the number after `?v=`.
