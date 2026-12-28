"""Tests for the blueprint dashboard's plan tool, with a made-up home and robot."""

import importlib.util
import json
import math
import random
import struct
import sys
import zlib
from pathlib import Path
from types import ModuleType

import pytest

FOLDER = Path(__file__).parents[1] / "examples" / "blueprint-dashboard"


def load_tool() -> ModuleType:
    """Import the tool from its folder, whose name isn't a package's."""
    spec = importlib.util.spec_from_file_location("plan_tool", FOLDER / "plan_tool.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["plan_tool"] = module
    spec.loader.exec_module(module)
    return module


tool = load_tool()
EXAMPLE = json.loads((FOLDER / "example-home.json").read_text(encoding="utf-8"))


def robot_answers(raw: dict, tilt: float = 0, zones: bool = True) -> dict:
    """Return what a Generation 3 robot in this home would have on record.

    The map is as rough as a real one: ragged walls, table legs, unseen corners and
    laser rays that went out of a window. The zones are plain boxes drawn by hand.
    """
    chance = random.Random(7)
    plan = tool.read_plan(raw)
    width, height = raw["map"]["width"], raw["map"]["height"]
    empty = [[0, width * height]]
    frame = tool.Home(
        {
            "map": {"width": width, "height": height, "rle": empty, "cell_cm": 4},
            "driven": empty,
            "zones": [],
            "tilt": tilt,
        }
    )
    floor = tool.Mask(frame.columns, [0] * frame.lines)
    for room in plan["rooms"]:
        floor = floor | frame.fill(room["outline"])
    for shape in plan["solid"]:
        floor = floor - frame.fill(shape)
    inner = floor.shrink(2)
    walls = floor.grow(2) - floor
    legs = {
        (int(x) - frame.x0 + a, int(y) - frame.y0 + b)
        for x, y in plan["marks"]
        for a in (0, 1)
        for b in (0, 1)
    }
    x0, y0, _, _ = frame.box(floor)
    rays = {(x0 - frame.x0 - i, y0 - frame.y0 + 40 + i // 6) for i in range(30)}
    cells, path = bytearray(width * height), bytearray([128]) * (width * height)
    for y in range(height):
        for x in range(width):
            a, b = frame.to_plan((x + 0.5, y + 0.5))
            cell = math.floor(a) - frame.x0, math.floor(b) - frame.y0
            at = y * width + x
            if cell in floor and cell not in legs:
                rim = cell not in inner
                cells[at] = 0 if rim and chance.random() < 0.12 else 1
                if not rim and cell in inner:
                    path[at] = chance.choice((3, 7, 16))
            elif cell in walls or cell in legs:
                cells[at] = 1 if chance.random() < 0.06 else 2
            elif cell in rays:
                cells[at] = 1

    def to_map(point: tuple[float, float]) -> tuple[float, float]:
        """Return where a point of the plan is on the robot's map."""
        x, y = point[0] - width / 2, point[1] - height / 2
        return (
            x * frame.cos - y * frame.sin + width / 2,
            x * frame.sin + y * frame.cos + height / 2,
        )

    angle, at = math.radians(tool.FACES[raw["dock"]["faces"]]), raw["dock"]["at"]
    blocks = {}
    for value, off in ((100, -2.5), (200, 2.5)):
        spot = (at[0] + math.cos(angle) * off, at[1] + math.sin(angle) * off)
        x, y = to_map(spot)
        blocks[str(value)] = {
            "pixel_x_min": round(x - 2),
            "pixel_x_max": round(x + 2) - 1,
            "pixel_y_min": round(y - 2),
            "pixel_y_max": round(y + 2) - 1,
        }
    boxes = []
    for room in plan["rooms"] if zones else []:
        xs, ys = zip(*room["outline"], strict=True)
        left, top, right, bottom = min(xs) - 1, min(ys) - 1, max(xs) + 1, max(ys) + 1
        corners = [(left, top), (right, top), (right, bottom), (left, bottom)]
        boxes.append(
            {
                "id": room["name"],
                "name": room["name"],
                "type": "polygon",
                "enabled": True,
                "vertices": [[x / width, y / height] for x, y in map(to_map, corners)],
            }
        )
    driven = sum(value != 128 for value in path)
    record = {
        "id": "run-1",
        "start_at": "2026-01-05T09:00:00Z",
        "cleaned_area": driven * 0.0016,
    }
    grid = {"width": width, "height": height}
    return {
        "entity": "vacuum.robot",
        "maps": [{"id": "map-1", "name": "Home", "enabled": True}],
        "map": {
            **grid,
            "rle": tool.roll(bytes(cells)),
            "dock": {"marker_blocks": blocks},
        },
        "boundaries": {"boundaries": boxes},
        "runs": [{"persistent_map": "map-1", "run": record}],
        "run": {"run-1": {**grid, "rle": tool.roll(bytes(path))}},
    }


def difference(home: object, drawn: list, room: str) -> float:
    """Return which part of a drawn room and the real one only one of them has."""
    truth = next(r["outline"] for r in EXAMPLE["rooms"] if r["name"] == room)
    a, b = home.fill(drawn), home.fill(truth)
    for thing in EXAMPLE["solid"]:
        a, b = a - home.fill(thing), b - home.fill(thing)
    return 1 - len(a & b) / max(1, len(a | b))


@pytest.fixture(scope="module")
def straight() -> dict:
    """Return the example home's data, from a robot whose map is straight."""
    return tool.digest(robot_answers(EXAMPLE))


def test_example_plan_is_sound() -> None:
    """Accept the example home that comes with the card."""
    wrong, look, sizes = tool.check(tool.read_plan(EXAMPLE), None)
    assert wrong == []
    assert look == []
    assert len(sizes) == len(EXAMPLE["rooms"])


def test_digest(straight: dict) -> None:
    """Find the cell size, the dock and the zones in a robot's records."""
    assert straight["map"]["cell_cm"] == 4
    assert straight["tilt"] == 0
    assert straight["dock"]["at"] == pytest.approx(EXAMPLE["dock"]["at"], abs=1)
    assert straight["dock"]["faces"] == 180
    assert [z["name"] for z in straight["zones"]] == [
        r["name"] for r in EXAMPLE["rooms"]
    ]
    assert straight["runs"] == 1


def test_generation_4_records(straight: dict) -> None:
    """Get the same home from the records of a Generation 4 robot."""
    answers = robot_answers(EXAMPLE)
    x, y = EXAMPLE["dock"]["at"]
    grid = answers["map"]
    del grid["dock"]
    grid["base"] = [x * 40 - 3000, y * 40 - 4500, 180]
    grid["metadata"] = {"resolution": 40, "origin_x": -3000, "origin_y": -4500}
    answers["maps"] = [
        {"id": "map-0", "name": None, "promoted": False},
        {"id": "map-1", "name": "Home", "promoted": True},
    ]
    zones = answers["boundaries"]["boundaries"]
    for zone in zones:
        zone["function"] = "cleaning"
    zones.append({**zones[0], "name": "Stairs", "function": "nogo"})
    timing = {"start": "2026-01-05T09:00:00Z"}
    answers["runs"] = [{"id": "run-1", "floorplan": "map-1", "timing": timing}]
    path = answers["run"]["run-1"]
    path["rle"] = [[int(v not in (100, 128, 200)), n] for v, n in path["rle"]]
    data = tool.digest(answers)
    assert data["map"]["cell_cm"] == 4
    assert data["dock"] == {"at": EXAMPLE["dock"]["at"], "faces": 180}
    assert data["zones"] == straight["zones"]
    assert tool.unroll(data["driven"]) == tool.unroll(straight["driven"])
    grid["base"] = [tool.NO_BASE] * 3
    assert tool.digest(answers)["dock"] is None


@pytest.mark.parametrize("tilt", [0, 6.5, -17])
def test_draft_finds_the_rooms(tilt: float) -> None:
    """Draw every room and doorway close to the truth, also on an askew map."""
    data = tool.digest(robot_answers(EXAMPLE, tilt))
    assert data["tilt"] == pytest.approx(tilt, abs=0.4)
    home = tool.Home(data)
    raw, _ = tool.draft(home, 2.6)
    plan = tool.read_plan(raw)
    drawn = {room["name"]: room["outline"] for room in plan["rooms"]}
    for room in EXAMPLE["rooms"]:
        assert difference(home, drawn[room["name"]], room["name"]) < 0.025
    for one, two in (
        ("Kitchen", "Living Room"),
        ("Living Room", "Hall"),
        ("Bathroom", "Hall"),
        ("Hall", "Bedroom"),
        ("Hall", "Study"),
    ):
        assert tool.openings(drawn[one], drawn[two]), f"{one} and {two}"
    assert not tool.openings(drawn["Bedroom"], drawn["Study"])
    assert len(plan["solid"]) == 1
    assert plan["dock"]["faces"] == "left"
    wrong, _, _ = tool.check(plan, home)
    assert wrong == []


def test_draft_without_zones() -> None:
    """Guess the rooms from the doorways when the robot has no zones."""
    home = tool.Home(tool.digest(robot_answers(EXAMPLE, zones=False)))
    raw, notes = tool.draft(home, 2.6)
    assert len(raw["rooms"]) >= 4
    assert any("no zones" in note for note in notes)
    assert tool.check(tool.read_plan(raw), home)[0] == []


def test_zones_that_are_no_rooms(straight: dict) -> None:
    """Skip a zone that covers several rooms, and one inside a room."""
    everywhere = [[50, 50], [380, 50], [380, 250], [50, 250]]
    table = [[320, 170], [360, 170], [360, 202], [320, 202]]
    more = [
        {"name": "Everywhere", "corners": everywhere},
        {"name": "Desk", "corners": table},
    ]
    home = tool.Home({**straight, "zones": straight["zones"] + more})
    raw, notes = tool.draft(home, 2.6)
    names = {room["name"] for room in EXAMPLE["rooms"]}
    assert {room["name"] for room in raw["rooms"]} == names
    assert any("Everywhere" in n and "several" in n for n in notes)
    assert any("Desk" in n and "inside another" in n for n in notes)
    for room in raw["rooms"]:
        assert difference(home, room["outline"], room["name"]) < 0.025


def test_floor_without_a_zone(straight: dict) -> None:
    """Draw a room that has no zone, under a name that asks for one."""
    zones = [zone for zone in straight["zones"] if zone["name"] != "Bedroom"]
    home = tool.Home({**straight, "zones": zones})
    raw, notes = tool.draft(home, 2.6)
    unnamed = [r for r in raw["rooms"] if r["name"].startswith("Unnamed")]
    assert len(unnamed) == 1
    assert difference(home, unnamed[0]["outline"], "Bedroom") < 0.05
    assert any("belongs to no zone" in note for note in notes)


def test_doorways_end_at_the_same_place() -> None:
    """Give both rooms of a doorway the same ends, without a step beside it."""
    one = [(60, 60), (165, 60), (165, 118), (141, 118), (141, 120), (82, 120)]
    one += [(82, 118), (60, 118)]
    two = [(60, 123), (80, 123), (80, 121), (82, 121), (82, 120), (140, 120)]
    two += [(140, 123), (165, 123), (165, 240), (60, 240)]
    tool.match_doors([one, two])
    assert one[3:7] == [(140, 118), (140, 120), (81, 120), (81, 118)]
    assert two[1:5] == [(81, 123), (81, 120), (140, 120), (140, 123)]
    assert len(two) == 8


def test_check_finds_mistakes(straight: dict) -> None:
    """Report the mistakes that are easy to make when drawing by hand."""
    home = tool.Home(straight)

    def problems(change: dict, extra: dict | None = None) -> str:
        """Return what is said about the example with some outlines changed."""
        rooms = [
            {**room, "outline": change.get(room["name"], room["outline"])}
            for room in EXAMPLE["rooms"]
        ]
        plan = tool.read_plan({**EXAMPLE, "rooms": rooms, **(extra or {})})
        wrong, look, _ = tool.check(plan, home)
        return "\n".join([*wrong, *look])

    def box(left: float, top: float, right: float, bottom: float) -> list:
        """Return a plain rectangle."""
        return [[left, top], [right, top], [right, bottom], [left, bottom]]

    bow = [[225, 147], [372, 232], [372, 147], [225, 232]]
    assert problems({}) == ""
    assert "crosses itself" in problems({"Study": bow})
    assert "overlap" in problems({"Kitchen": box(60, 60, 190, 118)})
    assert "Give both the same value" in problems({"Kitchen": box(60, 60, 169, 118)})
    assert "outside the rooms" in problems({"Kitchen": box(60, 60, 120, 118)})
    uneven = [[60, 60], [165, 60], [165, 118], [141, 118], [141, 120.5]]
    uneven += [[82, 120.5], [82, 118], [60, 118]]
    assert "turn at x 141 and 140" in problems({"Kitchen": uneven})
    shut = problems({"Kitchen": box(60, 60, 165, 118)})
    assert "floor goes on between Kitchen and Living Room" in shut
    open_wall = problems({"Bedroom": box(225, 50, 350, 147)})
    assert "Bedroom and Study are open to each other" in open_wall
    assert "no floor in front" in problems({}, {"dock": {"at": [10, 10], "faces": 0}})
    assert "tilt should be 0" in problems({}, {"map": {**EXAMPLE["map"], "tilt": 5}})


def test_check_compares_the_zones(straight: dict) -> None:
    """Ask about a room without a zone, unless the plan says that it has none."""
    home = tool.Home(straight)

    def looks(zone: object, on: object = home) -> str:
        """Return what is said when the study's zone is given like this."""
        rooms = [dict(room) for room in EXAMPLE["rooms"]]
        next(room for room in rooms if room["name"] == "Study")["zone"] = zone
        return "\n".join(tool.check(tool.read_plan({**EXAMPLE, "rooms": rooms}), on)[1])

    assert looks("study ") == ""
    assert "Study: the robot has no zone of this name" in looks("Office")
    left_out = looks(False)
    assert "no zone of this name" not in left_out
    assert "zone “Study” has no room on the plan" in left_out
    assert "Study and Bedroom have the same zone" in looks("Bedroom")
    elsewhere = [{"name": "Study", "corners": EXAMPLE["rooms"][0]["outline"]}]
    moved = tool.Home({**straight, "zones": elsewhere})
    assert "Study: its zone covers only 0%" in looks("Study", moved)
    assert "has no zones" in looks("Study", tool.Home({**straight, "zones": []}))


def test_files_and_commands(tmp_path: Path, capsys: pytest.CaptureFixture) -> None:
    """Go through the commands the way the guide does."""
    raw, home = tmp_path / "raw.json", tmp_path / "home.private.json"
    plan, png = tmp_path / "plan.private.json", tmp_path / "look.private.png"
    raw.write_text(json.dumps(robot_answers(EXAMPLE)), encoding="utf-8")
    assert tool.main(["fetch", str(home), "--raw", str(raw)]) == 0
    assert "Z1 Kitchen" in capsys.readouterr().out
    assert tool.main(["draft", str(home), str(plan)]) == 0
    assert tool.main(["draft", str(home), str(plan)]) == 2
    assert tool.main(["check", str(plan), str(home)]) == 0
    crop = ["--crop", "50", "50", "180", "130"]
    for extra in ([], ["--plan", str(plan)], ["--plan", str(plan), *crop]):
        assert tool.main(["picture", str(home), str(png), *extra]) == 0
    data = png.read_bytes()
    width, height = struct.unpack(">II", data[16:24])
    start = data.index(b"IDAT")
    size = struct.unpack(">I", data[start - 4 : start])[0]
    pixels = zlib.decompress(data[start + 4 : start + 4 + size])
    assert len(pixels) == (width + 1) * height
    capsys.readouterr()
    assert tool.main(["spans", str(home), "--rows", "80", "90", "--step", "10"]) == 0
    assert capsys.readouterr().out.startswith("y 80: ")
    assert tool.main(["card", str(plan), "--entity", "vacuum.robot"]) == 0
    text = capsys.readouterr().out
    assert text.startswith("type: custom:vacuula-blueprint-card\nentity: vacuum.robot")
    assert '- name: "Kitchen"' in text
    assert tool.main(["card", str(plan), "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["plan"]["rooms"]
    saved = tmp_path / "card.private.yaml"
    assert tool.main(["card", str(plan), str(saved), "--entity", "vacuum.robot"]) == 0
    assert saved.read_text(encoding="utf-8") == text
    more = ["--title", "Robbie", "--no-fonts"]
    assert tool.main(["card", str(plan), *more]) == 0
    assert 'card\ntitle: "Robbie"\nfonts: false\nplan:\n' in capsys.readouterr().out
    assert tool.main(["card", str(plan), "--json", *more]) == 0
    assert json.loads(capsys.readouterr().out)["fonts"] is False


def test_fetch_asks_only_to_read(monkeypatch: pytest.MonkeyPatch) -> None:
    """Read one robot through Home Assistant's API without changing anything."""
    answers, asked = robot_answers(EXAMPLE), []

    def call(path: str, body: dict) -> object:
        """Answer like Home Assistant."""
        asked.append((path, body.get("resource")))
        if path == "/api/template":
            return [["vacuum.robot", "device-1"]]
        assert body["device_id"] == "device-1"
        found = answers[body["resource"]]
        if body["resource"] == "run":
            found = found[body["run_id"]]
        return {"service_response": {"data": found}}

    monkeypatch.setattr(tool, "call", call)
    data = tool.digest(tool.read_robot(None, None))
    assert data["entity"] == "vacuum.robot"
    assert {path.split("?")[0] for path, _ in asked} == {
        "/api/template",
        "/api/services/vacuula_client/get_data",
    }


def test_sign_in(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Take the address and token from the file, or else from the environment."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("HA_URL", raising=False)
    monkeypatch.setenv("HA_TOKEN", "from-environment")
    with pytest.raises(tool.PlanError, match="HA_URL"):
        tool.call("/api/template", {})
    monkeypatch.setenv("HA_URL", "https://homeassistant.test/")
    assert tool.sign_in() == ("https://homeassistant.test", "from-environment")
    saved = {"url": "homeassistant.test:8123/", "token": "from-file"}
    Path(tool.LOGIN).write_text(json.dumps(saved), encoding="utf-8")
    assert tool.sign_in() == ("http://homeassistant.test:8123", "from-file")
    Path(tool.LOGIN).write_text('{"url": "homeassistant.test"}', encoding="utf-8")
    with pytest.raises(tool.PlanError, match="url and token"):
        tool.sign_in()


def test_look_around(monkeypatch: pytest.MonkeyPatch) -> None:
    """Say which Home Assistant answers, and what it lacks."""
    found = {
        "/api/config": {"version": "2026.10.2"},
        "/api/services": [{"domain": "light"}, {"domain": "vacuula_client"}],
    }
    monkeypatch.setattr(tool, "call", found.get)
    monkeypatch.setattr(tool, "sign_in", lambda: ("http://home.test", "a-secret"))
    assert tool.look_around() == "Home Assistant: 2026.10.2 at http://home.test"
    found["/api/config"] = {"version": "2026.9.4"}
    assert "older than 2026.10.2" in tool.look_around()
    found["/api/services"] = [{"domain": "vacuula"}]
    with pytest.raises(tool.PlanError, match=r"older than 0\.2\.0"):
        tool.look_around()
    found["/api/services"] = [{"domain": "light"}]
    with pytest.raises(tool.PlanError, match="isn't set up"):
        tool.look_around()
