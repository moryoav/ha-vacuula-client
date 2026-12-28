# Guide for coding agents: this home on the blueprint card

Someone asked you to set up the blueprint vacuum page for their home. This guide
takes you from the robot's own map to a finished page on their dashboard. Read it
to the end before you start.

The work is: read the robot's map, let the tool draft a plan from it, correct the
plan together with the person, look at it in a preview, and only then put it on
their dashboard. Expect the correcting to be most of the job. The tool's draft
follows what the robot's laser saw, and that is never quite the home.

| File | What it is |
| --- | --- |
| `vacuula-blueprint-card.js` | The card. Its first lines list every setting. |
| `sheet-wide.webp`, `sheet-tall.webp` | The paper, for tablets and for phones. |
| `plan_tool.py` | Reads the robot's map, drafts a plan, draws and checks it. |
| `preview.html` | The card with a pretend robot, for looking at a plan. |
| `example-home.json` | The plan of a made-up home. A good model to follow. |

## Rules

1. **The map is private.** The robot's map, its past runs, the plan and any picture
   of them show where someone lives and how. Keep them on the person's computer, in
   files named `*.private.*` (this repository's `.gitignore` leaves those out).
   Never put them in an issue, a pull request, a public repository or an online
   tool. A dashboard kept in a YAML file needs care too, see step 5.
2. **Never put the plan in `/config/www`.** Home Assistant serves that folder
   without asking for a sign-in. The plan belongs in the card's configuration.
3. **Never show the access token**, in a command, in your answers or in a file you
   commit.
4. **Only read from the robot.** Don't start a clean, and don't change zones, maps
   or the weekly clean, unless the person asks for exactly that.
5. **Ask before you change Home Assistant**, and say what you will change. Save a
   copy of the dashboard first. Add a new view and leave the existing ones alone.
6. **Don't give a user administrator rights** to make more of the card work. Say
   what is missing without them, and let the person decide.

## What you need

- Home Assistant 2026.10.2 or newer with the Vacuula Client integration 0.2.0 or
  newer, and a robot that has a saved map. `fetch` in step 1 says when something is too
  old.
- The robot switched on and connected. Its zones can't be read while it is offline.
- **A zone for every room that should be cleaned on its own.** The plan is only a
  drawing. What a tap on a room cleans is the robot's own zone with that room's
  name. If zones are missing, ask the person to draw and name them in the Vacuula
  app now, one per room, before you go on. A room that is meant to have none can still
  be on the plan. It is then cleaned with the whole home only.
- **Which device will show the page, and which Home Assistant user is signed in there.**
  Ask this now. Only an administrator can pick a room or open HISTORY and WEEKLY CLEAN,
  because the integration gives maps and advanced actions to nobody else. A wall tablet
  often has a user of its own who isn't one. If so, say what will be missing before you
  start, and leave the user's rights alone (rule 6).
- Python 3.10 or newer (no packages) and a browser.
- This folder on the person's computer. If you don't have it yet:
  `git clone https://github.com/moryoav/ha-vacuula-client`, then work in
  `examples/blueprint-dashboard`.
- A long-lived access token of a Home Assistant **administrator**. The person makes
  it on their profile page, under Security, and writes it with the address in a file
  named `login.private.json` in this folder:

  ```json
  {"url": "http://homeassistant.local:8123", "token": "paste it here"}
  ```

  Without that file the tool takes `HA_URL` and `HA_TOKEN` from the environment. Ask
  them not to paste the token into the chat. When the work is done, remind them to
  delete the file, and the token on the same profile page.
- A way to copy three files to Home Assistant's `/config/www` folder: a network
  share, SSH, an editor add-on, or the person's own hands.

## 1. Read the robot's map

```sh
python plan_tool.py fetch home.private.json
```

This only reads. It prints which Home Assistant it asked, so check that the address is
the right one, then the map's size, its zones and how many past runs it could use. With
several robots or maps, choose with `--entity` and `--map`: each map gets its own plan
and its own card.

- *The robot is offline*: zones can't be read. Let the person bring the robot back
  to its Wi-Fi, and try again.
- *Zones: none*, or rooms without one: see above. Make them first, then fetch again.
- *Runs: 0*: the plan still works, but you can't tell floor the robot really drove
  from floor its laser only saw. After a whole-house clean the map is much easier to
  read.
- The tool can't reach Home Assistant, but you can call its actions some other way:
  save the answers of `vacuula_client.get_data` in one file and pass it with
  `--raw answers.json`. It holds `entity`, `maps`, `map`, `boundaries` and `runs`,
  each as the action returned it under `data`, and `run`, an object with the
  answers for the latest eight runs of that map by their run ID.

## 2. Draft a plan and look at it

```sh
python plan_tool.py draft home.private.json plan.private.json
python plan_tool.py picture home.private.json look.private.png --plan plan.private.json
```

Open the picture. Green is floor the robot drove, light grey is floor its laser saw,
black is wall, and the dark background is unknown. Blue dashes are the robot's zones,
red lines the plan's rooms, orange the solid things and legs, and pink the dock. The
rulers count in map cells, the same numbers as in the plan. `--crop LEFT TOP RIGHT
BOTTOM` draws a part of it bigger. Without `--plan` you see the map alone.

If you can't look at pictures, work with `check` and `spans` (below) and have the
person look.

## 3. Correct the plan

The plan is a JSON file. Edit it by hand, or with a small script of your own.

```json
{
  "map": {"width": 430, "height": 310, "cell_cm": 4, "tilt": 0},
  "dock": {"at": [62, 200], "faces": "right"},
  "rooms": [
    {"name": "Kitchen", "outline": [[60, 60], [165, 60], [165, 118], [140, 118],
      [140, 120.5], [82, 120.5], [82, 118], [60, 118]]},
    {"name": "Living Room", "outline": [[60, 123], [82, 123], [82, 120.5],
      [140, 120.5], [140, 123], [165, 123], [165, 240], [60, 240]]}
  ],
  "solid": [[[96, 80], [130, 80], [130, 92], [96, 92]]],
  "marks": [[122, 135], [151, 135]]
}
```

| Key | Meaning |
| --- | --- |
| `map` | Comes from the robot. Leave it as `draft` wrote it. |
| `dock` | Where the dock stands, and the way the robot leaves it: `right`, `down`, `left`, `up`, or degrees clockwise from `right`. |
| `rooms` | `name` and `outline`. `zone` is the robot's name for the room when it isn't the same, or `false` for a room that is meant to have none. `label` is a point for the middle of the name, for example `[110, 80]`; by default the name goes where it fits best. |
| `solid` | Things that stand on the floor: a kitchen island, a pillar, a wardrobe. |
| `marks` | Single points for table and chair legs. |

All numbers are map cells, x to the right and y down, usually 4 cm each. If the map
is askew, `tilt` says so and everything is shown to you already straightened.

### How to draw

These rules matter most first.

1. **Draw the home, not the map.** The laser looks around at ankle height. It sees
   through windows and open doors, behind furniture and into gaps, and a mirror shows
   it a room that isn't there. Grey fans, rays and islands outside the walls are not
   rooms. Green is what counts: almost all of it should end up inside the rooms, and
   `check` tells you how much does.
2. **Walls are straight.** Both ends of a wall have the same x or the same y, and a
   wall that runs on past several rooms keeps the same number in all of them. Draw a
   slanted line only where the wall really is slanted.
3. **An outline follows the inner face of the walls.** Between two rooms leave the
   wall's real thickness, 3 to 5 cells for 12 to 20 cm. The card draws the walls
   itself and fills gaps of up to 60 cm solid.
4. **A doorway or open passage is where two outlines share a line.** Both outlines
   step into the opening and meet in the middle of the wall, with exactly the same
   numbers. In the example above, the kitchen and living room share the line from
   `[82, 120.5]` to `[140, 120.5]`. The card draws it dashed.
5. **Nowhere else may outlines touch**, or the card shows an opening in a wall. Two
   halves of one open space do share their whole border.
6. **Furniture is not a wall.** A wardrobe or a sofa against a wall shows up as a
   bite out of the room. Take the room to its real wall. If the thing is built in or
   large, add it to `solid`; if it's small or gets moved around, leave it out.
7. **Fewer points look better.** Most rooms need 4 to 12. Smooth over anything under
   about 20 cm.
8. **Keep a handful of `marks`** where a table really stands, and delete the rest.

Things to correct in almost every draft:

- *Unnamed 1*: floor that no zone covers. Ask what it is, then name it, join it to the
  room it belongs to, or delete it.
- Bites and bumps along the walls, from furniture and curtains.
- The border inside an open space. Put it where the robot's zones meet (the blue
  dashes) or where the person would draw it, and move it in both rooms at once.
- A doorway drawn as wide as the furniture let the robot pass.

To find a wall's exact place, print where floor begins and ends along some rows or
columns:

```sh
python plan_tool.py spans home.private.json --rows 60 120
python plan_tool.py spans home.private.json --columns 80 160 --step 8 --driven
```

### Check, look, repeat

```sh
python plan_tool.py check plan.private.json home.private.json
```

Everything under **Wrong** has to go. Read what stands under **Look at**: some of it
is a mistake, and some of it is how the home is. Compare the sizes under **Facts**
with what the person knows about their rooms. Draw the picture again after each round
of corrections and look at it, one crop per room if the home is large.

## 4. Look at the finished page

```sh
python -m http.server 8099 --bind 127.0.0.1
```

Leave that running in this folder and open
`http://127.0.0.1:8099/preview.html?plan=plan.private.json&home=home.private.json`.
This is the real card with a pretend robot: every button works and nothing reaches the
real one. With `home` the pretend robot has the real one's zones, so you see which rooms
can be tapped and what WEEKLY CLEAN will offer. Keep `--bind 127.0.0.1`, so nobody else
on the network can open the plan. Look at the tablet, wide and phone sizes, the states
and the three popups.

More in the address, for what the person will really see:

- `user=member` when the user on their device isn't an administrator.
- `title=ROBBIE` for the small line above the state.
- `fonts=0` when they want nothing loaded from Google Fonts. The preview loads the
  typefaces from there too.

For a picture without opening a window, use the installed Chrome, Edge or Chromium
with a throwaway profile. `bare=1` leaves out the preview's own bar, and the top of
`preview.html` lists all options:

```sh
chrome --headless --user-data-dir=/tmp/preview-profile --window-size=1080,810 \
  --virtual-time-budget=8000 --screenshot=/full/path/to/page.private.png \
  "http://127.0.0.1:8099/preview.html?plan=plan.private.json&scene=picked&bare=1"
```

Give the full path of the picture, or it can end up in the browser's own folder. For
the phone layout add `size=phone` to the address and use `--window-size=600,900`. No
browser window gets as narrow as a phone, so the phone is then the left part of the
picture.

**Now show it to the person** and ask everything at once: Are the names right? Is a
wall, a door or a passage missing or in the wrong place? What are the bites and islands
you weren't sure about? Correct, check and show it again until they are happy. This is
cheap here and tiresome once it hangs on a wall.

## 5. Put it on the dashboard

Ask first (rule 5). Then:

1. Copy `vacuula-blueprint-card.js`, `sheet-wide.webp` and `sheet-tall.webp` to
   `/config/www/vacuula-blueprint/`, and nothing else. If `/config/www` didn't exist
   before, Home Assistant has to be restarted once to serve it.
2. Add the resource, under **Settings > Dashboards > ⋮ > Resources**, as a
   **JavaScript module**:

   ```text
   /local/vacuula-blueprint/vacuula-blueprint-card.js?v=1
   ```

   Raise the number each time you change the file. Browsers and tablets keep the old
   one otherwise.
3. Write the card's configuration. Add `--title` and `--no-fonts` if the person wants
   them:

   ```sh
   python plan_tool.py card plan.private.json card.private.yaml --entity vacuum.my_robot
   ```

4. Add a view of the type **Panel (single card)** with a **Manual** card, and paste
   the configuration. In YAML it looks like this:

   ```yaml
   title: Vacuum
   path: vacuum
   type: panel
   cards:
     - type: custom:vacuula-blueprint-card
       entity: vacuum.my_robot
       plan: ...
   ```

   If you do it over Home Assistant's WebSocket API (`lovelace/config`, then
   `lovelace/config/save`), read the configuration right before you write it, keep a
   copy, and change nothing but the new view. Never edit files in `/config/.storage`
   while Home Assistant runs.

**If the person keeps dashboards in YAML files**, `configuration.yaml` has
`resource_mode: yaml` (or the older `mode: yaml`) under `lovelace:`, and the Resources
page can't be used. Then:

- Add the resource to the list in `configuration.yaml`, and choose **⋮ > Reload
  resources** on a dashboard, or run the action `lovelace.reload_resources`:

  ```yaml
  lovelace:
    resource_mode: yaml
    resources:
      - url: /local/vacuula-blueprint/vacuula-blueprint-card.js?v=1
        type: module
  ```

- Add the view to the dashboard's own file, and choose **⋮ > Refresh** on that
  dashboard.
- That file now holds the plan. Ask whether it goes to a git repository or is shared. If
  so, keep the plan in a file of its own that is left out there, and load it with
  `plan: !include vacuum_plan.yaml`. The plan's JSON file works as it is, since JSON is
  also YAML.

The card wants the whole view: it fills the screen's width and height, turns the plan
the way it fits best, and uses an upright layout on phones.

## 6. See whether it is right

Do this signed in as an administrator, without starting the robot:

- The state, the battery and the POWER and ROUTE settings match the vacuum entity.
- Tapping a room lights it and changes the large button to *Clean the …*. **Don't press
  that button.** Tap the room again to let go of it.
- **HISTORY** draws the floor the robot really drove over your plan. This is the best
  test there is: the driven floor should fill the rooms and stop at the walls. If it is
  shifted or turned, the plan belongs to another map.
- **WEEKLY CLEAN** shows the robot's days and time.
- The browser's console has no errors from the card.
- Then look at it on the device it is for, with the user who is signed in there.

Then let the person start the first clean themselves, or start it when they tell you
to. Finish with what you changed and where the copy of their dashboard is, and remind
them to delete the token and `login.private.json`. The other `*.private.*` files are
worth keeping on their computer: the next change to the plan starts from them.

## Settings and changes

The top of `vacuula-blueprint-card.js` lists the settings: `title`, `map`, `fonts`,
`entities`, and `turn` inside the plan. The typefaces come from Google Fonts. With
`fonts: false` the card uses the device's own and loads nothing from outside.

- **Words and language:** everything the card says is in `WORDS`, `TROUBLE` and
  `ALERTS` near the top of the file.
- **Colours:** the variables in the first rule of `CSS`.
- **The person's other entities:** `KEYS` lists what the card looks for on the robot's
  device, by the integration's own names. Renamed entities still work.
- Changed something? Open the preview again before you copy the file, raise `?v=`, and
  tell the person that their copy now differs from this repository's.

## Things to know about the robot

These come from a Botvac D5 (Generation 3) with Vacuula 1.x. The card also reads what
Generation 4 robots (D8 to D10) report, but that part has only met a pretend robot. If
the person has one, check each step more closely.

- **One room at a time.** The robot takes one zone per run, and only from its dock.
  With nothing picked it cleans the whole home.
- **No live position.** The robot doesn't say where it is. The little robot on the plan
  roams the room being cleaned as decoration.
- **A Generation 3 robot keeps the first 10 corners of a zone** and drops the rest
  without a word. A zone with exactly 10 may have lost some.
- **Writing zones replaces the whole list.** If the person asks you to change one, read
  `boundaries` first, keep that answer, send the complete list back with your change,
  and read it again to compare. Never send a zone that reaches outside the map.
- **A clean of one room starts with the robot finding itself on the map.** If it goes
  straight home after half a minute, it couldn't: usually the dock has moved. It then
  needs its old place back, or a new map.
- **A new map means a new plan.** The plan's numbers belong to one saved map. After the
  robot explored again, start from step 1.
- **Room times** (*9 min* under a name) appear once that room has been cleaned alone,
  from start to finish. The run itself doesn't say which room it was. The card works it
  out from the driven floor.
- **Weekly times** are right with Vacuula 1.1.0 or newer. Older servers keep them in
  UTC, and the card shows them as they are.
- **Rooms, HISTORY and WEEKLY CLEAN need an administrator**, because the integration
  gives maps and advanced actions to nobody else. Other users can still see the plan and
  the state, and clean the whole home, pause, stop and send the robot back.

## When something is wrong

| What you see | What it means |
| --- | --- |
| *Custom element doesn't exist: vacuula-blueprint-card* | The resource is missing or misspelled, or the page is an old copy. Open the resource's address in the browser: it should show the file. Reload the page. |
| *The blueprint's plan: …* | The plan has a mistake, and the message names it. Run `check`. |
| *No robot from the Vacuula Client integration was found* | Set `entity` to the robot's vacuum entity. |
| A plain blue page without paper | The two `.webp` files are not next to the `.js` file. |
| *The robot has no … zone saved* | The room has no zone of that name. Add `zone` with the robot's own name for it, or `zone: false` if it is meant to have none. |
| The driven floor in HISTORY doesn't fit the rooms | The plan was made from another map. Set `map`, or start from step 1. |
| Your change doesn't show | Raise `?v=` in the resource, then reload the page on the tablet itself. |
| *Out of reach* | The robot is off its Wi-Fi or switched off. |
