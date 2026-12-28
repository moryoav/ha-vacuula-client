"""Turn a robot's own map into a plan for the Vacuula blueprint card.

Needs Python 3.10 or newer and no packages. AGENT_GUIDE.md explains the whole job.

    python plan_tool.py fetch home.private.json
    python plan_tool.py draft home.private.json plan.private.json
    python plan_tool.py picture home.private.json look.private.png
    python plan_tool.py spans home.private.json --rows 60 120
    python plan_tool.py check plan.private.json home.private.json
    python plan_tool.py card plan.private.json card.private.yaml

Only `fetch` talks to Home Assistant, and it only reads. It takes the address and a
long-lived access token from login.private.json in the current folder, or else from
HA_URL and HA_TOKEN in the environment. It prints the address, never the token.

All coordinates are cells of the robot's map: x to the right, y down. When that map is
askew against the walls, `tilt` says by how many degrees clockwise. Everything here is
then shown and drawn as if the map were turned back, so walls run straight.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import struct
import sys
import unicodedata
import urllib.error
import urllib.request
import zlib
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from contextlib import suppress
from dataclasses import dataclass
from functools import cached_property
from itertools import combinations, groupby, starmap
from operator import sub
from pathlib import Path
from statistics import fmean, median

Cell = tuple[int, int]
Point = tuple[float, float]
Shape = list[Point]

FACES = {"right": 0, "down": 90, "left": 180, "up": 270}
LOGIN = "login.private.json"  # {"url": "http://...:8123", "token": "..."}
OLDEST = (2026, 10, 2)  # the first Home Assistant that the integration works with
NO_BASE = 2147483647  # what a Generation 4 robot says for "no dock on this map"
DOOR = 10  # cells; rooms whose floor meets over less than this have no opening
LEG = 40  # cells; smaller things in the middle of the floor are legs, not islands


class PlanError(Exception):
    """Something the person or agent running the tool has to put right."""


# ---------------- sets of cells ----------------
class Mask:
    """A set of map cells: one whole number per row, one bit per cell."""

    def __init__(self, width: int, rows: list[int]) -> None:
        """Keep the rows, top to bottom."""
        self.width = width
        self.rows = rows

    def __and__(self, other: Mask) -> Mask:
        """Return the cells in both."""
        pairs = zip(self.rows, other.rows, strict=True)
        return Mask(self.width, [a & b for a, b in pairs])

    def __or__(self, other: Mask) -> Mask:
        """Return the cells in either."""
        pairs = zip(self.rows, other.rows, strict=True)
        return Mask(self.width, [a | b for a, b in pairs])

    def __sub__(self, other: Mask) -> Mask:
        """Return the cells that are not in the other."""
        pairs = zip(self.rows, other.rows, strict=True)
        return Mask(self.width, [a & ~b for a, b in pairs])

    def __bool__(self) -> bool:
        """Tell whether there is any cell."""
        return any(self.rows)

    def __len__(self) -> int:
        """Count the cells."""
        return sum(row.bit_count() for row in self.rows)

    def __contains__(self, cell: tuple[int, int]) -> bool:
        """Tell whether a cell, given as column and row, is in the set."""
        x, y = cell
        inside = 0 <= y < len(self.rows) and x >= 0
        return inside and bool(self.rows[y] >> x & 1)

    def inverse(self) -> Mask:
        """Return every cell that is not in the set."""
        full = (1 << self.width) - 1
        return Mask(self.width, [full & ~row for row in self.rows])

    def grow(self, times: int = 1) -> Mask:
        """Add the cells around the edge, corners too."""
        full, rows = (1 << self.width) - 1, self.rows
        for _ in range(times):
            wide = [0, *((r | r << 1 | r >> 1) & full for r in rows), 0]
            rows = [
                wide[y - 1] | wide[y] | wide[y + 1] for y in range(1, len(wide) - 1)
            ]
        return Mask(self.width, rows)

    def shrink(self, times: int = 1) -> Mask:
        """Take away the cells along the edge."""
        rows = self.rows
        for _ in range(times):
            slim = [0, *(r & r << 1 & r >> 1 for r in rows), 0]
            rows = [
                slim[y - 1] & slim[y] & slim[y + 1] for y in range(1, len(slim) - 1)
            ]
        return Mask(self.width, rows)

    def without_spikes(self, by: int) -> Mask:
        """Cut off what is narrower than twice `by`, but leave corners as they are."""
        return self & self.shrink(by).grow(2 * by)

    def reach(self, seed: Mask) -> Mask:
        """Return the cells that hang together with the seed."""
        rows, changed = (self & seed).rows, True
        while changed:
            changed = False
            for order in (range(len(rows)), range(len(rows) - 1, -1, -1)):
                before = 0
                for y in order:
                    now, open_cells = (rows[y] | before) & self.rows[y], self.rows[y]
                    while (wider := (now | now << 1 | now >> 1) & open_cells) != now:
                        now = wider
                    if now != rows[y]:
                        rows[y], changed = now, True
                    before = now
        return Mask(self.width, rows)

    def parts(self) -> list[Mask]:
        """Return the pieces that don't touch each other, the biggest first."""
        left, found = self, []
        while left:
            y = next(i for i, row in enumerate(left.rows) if row)
            seed = [0] * len(left.rows)
            seed[y] = left.rows[y] & -left.rows[y]
            part = left.reach(Mask(self.width, seed))
            left = left - part
            found.append(part)
        return sorted(found, key=len, reverse=True)

    def box(self) -> tuple[int, int, int, int]:
        """Return left, top, right and bottom of the area the cells span."""
        used = [y for y, row in enumerate(self.rows) if row]
        every = 0
        for y in used:
            every |= self.rows[y]
        left = (every & -every).bit_length() - 1
        return left, used[0], every.bit_length(), used[-1] + 1


# ---------------- the robot's map, laid straight ----------------
def unroll(rle: list[list[int]]) -> bytes:
    """Write out a run-length encoded grid, one byte per cell."""
    return b"".join(bytes([min(value, 255)]) * count for value, count in rle)


def roll(cells: bytes) -> list[list[int]]:
    """Run-length encode a grid."""
    out: list[list[int]] = []
    for value in cells:
        if out and out[-1][0] == value:
            out[-1][1] += 1
        else:
            out.append([value, 1])
    return out


class Home:
    """What `fetch` saved, laid straight and in plan cells."""

    def __init__(self, data: dict) -> None:
        """Turn the map back by its tilt and sort its cells."""
        grid = data["map"]
        self.entity = data.get("entity")
        self.width, self.height = grid["width"], grid["height"]
        self.cell = grid.get("cell_cm") or 4
        self.tilt = data.get("tilt") or 0
        angle = math.radians(self.tilt)
        self.cos, self.sin = math.cos(angle), math.sin(angle)
        ends = [(0, 0), (self.width, 0), (self.width, self.height), (0, self.height)]
        corners = [self.to_plan(p) for p in ends]
        self.x0 = math.floor(min(x for x, _ in corners) + 1e-6)
        self.y0 = math.floor(min(y for _, y in corners) + 1e-6)
        self.columns = math.ceil(max(x for x, _ in corners) - 1e-6) - self.x0
        self.lines = math.ceil(max(y for _, y in corners) - 1e-6) - self.y0
        cells, driven = unroll(grid["rle"]), unroll(data["driven"])
        source = list(self._source())
        self.free = self._mask(source, cells, 1)
        self.wall = self._mask(source, cells, 2)
        self.driven = self._mask(source, driven, 1)
        self.zones = [
            {**z, "corners": [self.to_plan(p) for p in z["corners"]]}
            for z in data["zones"]
        ]
        dock = data.get("dock")
        self.dock = dock and {
            "at": self.to_plan(dock["at"]),
            "faces": (dock["faces"] - self.tilt) % 360,
        }

    def to_plan(self, point: Point) -> Point:
        """Turn a point of the robot's map back around the map's middle."""
        x, y = point[0] - self.width / 2, point[1] - self.height / 2
        return (
            x * self.cos + y * self.sin + self.width / 2,
            y * self.cos - x * self.sin + self.height / 2,
        )

    def _source(self) -> Iterator[list[int]]:
        """Yield for each row of the plan where its cells are in the robot's map."""
        for row in range(self.lines):
            y = row + self.y0 + 0.5 - self.height / 2
            line = []
            for column in range(self.columns):
                x = column + self.x0 + 0.5 - self.width / 2
                a = math.floor(x * self.cos - y * self.sin + self.width / 2)
                b = math.floor(x * self.sin + y * self.cos + self.height / 2)
                inside = 0 <= a < self.width and 0 <= b < self.height
                line.append(b * self.width + a if inside else -1)
            yield line

    def _mask(self, source: list[list[int]], cells: bytes, value: int) -> Mask:
        """Collect the plan cells that hold a value on the robot's map."""
        rows = []
        for line in source:
            bits = "".join(
                "1" if i >= 0 and cells[i] == value else "0" for i in reversed(line)
            )
            rows.append(int(bits or "0", 2))
        return Mask(self.columns, rows)

    def fill(self, shape: Shape) -> Mask:
        """Return the cells whose middle lies inside an outline."""
        rows = []
        for row in range(self.lines):
            y, cuts, bits = row + self.y0 + 0.5, [], 0
            for (ax, ay), (bx, by) in edges(shape):
                if (ay > y) != (by > y):
                    cuts.append(ax + (y - ay) * (bx - ax) / (by - ay) - self.x0)
            cuts.sort()
            for a, b in zip(cuts[::2], cuts[1::2], strict=False):
                start = max(0, math.ceil(a - 0.5))
                end = min(self.columns, math.ceil(b - 0.5))
                if end > start:
                    bits |= (1 << end) - (1 << start)
            rows.append(bits)
        return Mask(self.columns, rows)

    def box(self, mask: Mask) -> tuple[int, int, int, int]:
        """Return the area some cells span, in plan cells."""
        left, top, right, bottom = mask.box()
        return left + self.x0, top + self.y0, right + self.x0, bottom + self.y0

    def area(self, cells: int) -> float:
        """Return how many square metres so many cells are."""
        return cells * (self.cell / 100) ** 2

    def where(self, part: Mask) -> str:
        """Say how much floor some cells are and where."""
        x0, y0, x1, y1 = self.box(part)
        return f"{self.area(len(part)):.1f} m² at x {x0} to {x1}, y {y0} to {y1}"

    @cached_property
    def floor(self) -> Mask:
        """The home's floor, without laser rays, legs and what lies outside."""
        seen = self.free.without_spikes(1)
        known = self.driven
        for zone in self.zones:
            known = known | self.fill(zone["corners"])
        if known & seen:
            seen = seen & known.grow(8)  # the laser also looks through windows
            seen = seen.reach(known & seen)
        else:
            seen = max(seen.parts(), key=len, default=seen)
        for hole in self.holes(seen):
            if len(hole) < LEG:
                seen = seen | hole
        return seen.without_spikes(2)

    def holes(self, floor: Mask) -> list[Mask]:
        """Return the pieces that have floor all around them."""
        found = []
        for part in floor.inverse().parts():
            left, top, right, bottom = part.box()
            inside = left > 0 and top > 0
            if inside and right < self.columns and bottom < self.lines:
                found.append(part)
        return found


# ---------------- geometry ----------------
def edges(shape: Shape) -> list[tuple[Point, Point]]:
    """Return an outline's sides, the last one back to the first point."""
    return list(zip(shape, [*shape[1:], shape[0]], strict=True))


def signed_area(shape: Shape) -> float:
    """Return an outline's area, positive when it runs clockwise on the page."""
    return sum(ax * by - ay * bx for (ax, ay), (bx, by) in edges(shape)) / 2


def tidy_number(value: float) -> float:
    """Round to a tenth and drop a needless decimal."""
    value = round(value, 1)
    return int(value) if value == int(value) else value


def trace(mask: Mask) -> list[tuple[Point, Cell]]:
    """Walk clockwise round the outside of a piece, along its cells' edges.

    Returns every corner of a cell passed, with the cell beyond the edge that follows.
    """
    y = next(i for i, row in enumerate(mask.rows) if row)
    x = (mask.rows[y] & -mask.rows[y]).bit_length() - 1
    start, way, steps = (x, y), (1, 0), []
    while not steps or (x, y) != start:
        # turn right as soon as the piece ends there, left when it goes on there
        for dx, dy in ((-way[1], way[0]), way, (way[1], -way[0])):
            ahead = (x + min(dx, 0), y + min(dy, 0))
            inside = (ahead[0] - (dy > 0), ahead[1] - (dx < 0))
            beyond = (ahead[0] - (dy < 0), ahead[1] - (dx > 0))
            if inside in mask and beyond not in mask:
                way = (dx, dy)
                break
        steps.append(((float(x), float(y)), beyond))
        x, y = x + way[0], y + way[1]
    return steps


@dataclass
class Line:
    """A straight stretch of an edge: its direction and a point it runs through."""

    way: Point
    through: Point
    length: float

    def foot(self, point: Point) -> Point:
        """Return where on the line a point falls when it is moved straight to it."""
        (dx, dy), (x, y) = self.way, self.through
        along = (point[0] - x) * dx + (point[1] - y) * dy
        return x + dx * along, y + dy * along

    def corner(self, after: Line, near: Point) -> Shape:
        """Return the corner with the next line, or the two ends of a step."""
        (ax, ay), (bx, by) = self.way, after.way
        cross = ax * by - ay * bx
        if abs(cross) > 0.15:
            dx, dy = (b - a for a, b in zip(self.through, after.through, strict=True))
            along = (dx * by - dy * bx) / cross
            meet = (self.through[0] + ax * along, self.through[1] + ay * along)
            if math.dist(meet, near) <= 12:
                return [meet]
        return [self.foot(near), after.foot(near)]


Edge = tuple[Point, Line]  # where on the ragged edge a line begins, and the line


def fit(points: Shape, off: float) -> list[Edge]:
    """Find the few straight lines that follow a ragged edge best.

    `points` are the corners of cells passed one by one. Every line has a price, so a
    small dent is ignored, but a doorway or a cut corner is worth lines of its own.
    """
    turns = [0]
    for i in range(1, len(points) - 1):
        a, b, c = points[i - 1 : i + 2]
        if (b[0] - a[0], b[1] - a[1]) != (c[0] - b[0], c[1] - b[1]):
            turns.append(i)
    turns.append(len(points) - 1)
    sums = [(0.0,) * 6]  # of 1, x, y, xx, yy and xy along the edge up to each turn
    for i, j in zip(turns, turns[1:], strict=False):
        (ax, ay), (bx, by) = points[i], points[j]
        n, x, y = j - i, (ax + bx) / 2, (ay + by) / 2
        xx = n * x * x + (n**3 / 12 if ay == by else 0)
        yy = n * y * y + (n**3 / 12 if ax == bx else 0)
        more = (n, n * x, n * y, xx, yy, n * x * y)
        sums.append(tuple(a + b for a, b in zip(sums[-1], more, strict=True)))
    price = 4 * off * off
    best = [(0.0, 0, "")]  # cost up to a turn, where its last line begins, its kind
    for j in range(1, len(turns)):
        found, longest = (math.inf, 0, ""), 0
        for i in range(j - 1, -1, -1):
            longest = max(longest, turns[i + 1] - turns[i])
            spare = found[0] - best[i][0] - price
            if spare <= 0:
                continue
            n, x, y, xx, yy, xy = starmap(sub, zip(sums[j], sums[i], strict=True))
            xx, yy, xy = xx - x * x / n, yy - y * y / n, xy - x * y / n
            (ax, ay), (bx, by) = points[turns[i]], points[turns[j]]
            dx, dy = abs(bx - ax), abs(by - ay)
            cost, kind = (yy, "level") if dx >= dy else (xx, "upright")
            steep = min(dx, dy) >= max(4, min(12, 0.4 * max(dx, dy)))
            if steep and longest < 0.4 * n:  # small steps all the way
                slant = (xx + yy) / 2 - math.hypot((xx - yy) / 2, xy) + 0.8 * price
                if slant < cost:
                    cost, kind = slant, "slanted"
            if cost < spare:
                found = (best[i][0] + price + cost, i, kind)
        best.append(found)
    lines, j = [], len(turns) - 1
    while j:
        _, i, kind = best[j]
        piece = points[turns[i] : turns[j] + 1]
        lines.append((piece[0], _line(piece, kind)))
        j = i
    return lines[::-1]


def _line(points: Shape, kind: str) -> Line:
    """Lay a line through a stretch of a ragged edge."""
    a, b = points[0], points[-1]
    if kind == "slanted":
        x, y = (fmean(values) for values in zip(*points, strict=True))
        xx = sum((p[0] - x) ** 2 for p in points)
        yy = sum((p[1] - y) ** 2 for p in points)
        xy = sum((p[0] - x) * (p[1] - y) for p in points)
        angle = math.atan2(2 * xy, xx - yy) / 2
        return Line((math.cos(angle), math.sin(angle)), (x, y), math.dist(a, b))
    axis = 1 if kind == "level" else 0  # the coordinate that stays the same
    steps = zip(points, points[1:], strict=False)
    at = median(p[axis] for p, q in steps if p[axis] == q[axis])
    length = abs(b[1 - axis] - a[1 - axis])
    way = math.copysign(1, b[1 - axis] - a[1 - axis])
    if axis:
        return Line((way, 0), (0, at), length)
    return Line((0, way), (at, 0), length)


def border(points: Shape, off: float) -> list[Edge]:
    """Lay one line where two rooms meet, or more if they meet around a corner."""
    (ax, ay), (bx, by) = points[0], points[-1]
    dx, dy = bx - ax, by - ay
    length = max(1, math.hypot(dx, dy))
    bend = max(abs((x - ax) * dy - (y - ay) * dx) for x, y in points) / length
    if bend > max(8, 0.22 * length):
        return fit(points, 2.5 * off)
    if min(abs(dx), abs(dy)) <= 0.5 * max(abs(dx), abs(dy)):
        kind = "level" if abs(dx) > abs(dy) else "upright"
        return [(points[0], _line(points, kind))]
    middle_way = ((ax + bx) / 2, (ay + by) / 2)
    return [(points[0], Line((dx / length, dy / length), middle_way, length))]


def fit_loop(points: Shape, off: float) -> list[Edge]:
    """Find the straight lines around a piece that touches no other."""
    lines = fit([*points, points[0]], off)
    # begin again at a corner, as the first start may lie in the middle of a wall
    start = max(lines[1:] or lines, key=lambda edge: edge[1].length)[0]
    turn = points.index(start)
    points = points[turn:] + points[:turn]
    return fit([*points, points[0]], off)


def stretches(steps: list[tuple[Point, str]]) -> list[tuple[str, Shape]]:
    """Cut a room's edge into walls ("") and borders with other rooms (their name)."""

    def cut(steps: Iterable[tuple[Point, str]]) -> list[list[tuple[Point, str]]]:
        """Start a new piece wherever the name changes, all the way round."""
        steps = list(steps)
        turn = [i for i, step in enumerate(steps) if step[1] != steps[i - 1][1]]
        steps = steps[turn[0] :] + steps[: turn[0]] if turn else steps
        return [list(group) for _, group in groupby(steps, key=lambda step: step[1])]

    def rename(piece: list[tuple[Point, str]], name: str) -> list[tuple[Point, str]]:
        """Give a piece another name."""
        return [(point, name) for point, _ in piece]

    pieces = cut(steps)
    for i, piece in enumerate(pieces):  # a speck beyond an opening doesn't end it
        around = {pieces[i - 1][0][1], pieces[(i + 1) % len(pieces)][0][1]}
        if not piece[0][1] and len(piece) <= 3 and len(around) == 1:
            pieces[i] = rename(piece, around.pop())
    pieces = cut(step for piece in pieces for step in piece)
    for i, piece in enumerate(pieces):  # rooms may touch at a corner by chance
        if math.dist(piece[0][0], piece[-1][0]) + 1 < DOOR:
            pieces[i] = rename(piece, "")
    pieces = cut(step for piece in pieces for step in piece)
    following = [*pieces[1:], pieces[0]]
    return [
        (piece[0][1], [*(point for point, _ in piece), after[0][0]])
        for piece, after in zip(pieces, following, strict=True)
    ]


def outlines(rooms: dict[str, Mask], off: float) -> dict[str, Shape]:
    """Draw rooms with straight lines, and the very same ones where two rooms meet."""
    drawn: dict[str, list[Edge]] = {}
    borders: list[tuple[set[str], set[Point], list[Edge]]] = []
    for name, mask in rooms.items():
        others = [(other, m) for other, m in rooms.items() if other != name]
        steps = [
            (point, next((other for other, m in others if beyond in m), ""))
            for point, beyond in trace(mask)
        ]
        drawn[name] = []
        for other, points in stretches(steps):
            if points[0] == points[-1]:
                drawn[name] += fit_loop(points[:-1], off)
                continue
            pair, line = {name, other}, set(points)
            known = [b for b in borders if b[0] == pair and len(b[1] & line) >= DOOR]
            if known:
                lines = max(known, key=lambda border: len(border[1] & line))[2]
            else:
                lines = border(points, off) if other else fit(points, off)
                if other:  # the way the other room will come along it
                    starts = [*(start for start, _ in lines[1:]), points[-1]]
                    back = [(s, e[1]) for s, e in zip(starts, lines, strict=True)]
                    borders.append((pair, line, back[::-1]))
            drawn[name] += lines
    shared = {id(line): line for _, _, lines in borders for _, line in lines}
    around = {name: [line for _, line in lines] for name, lines in drawn.items()}
    snap(
        [line for lines in around.values() for line in lines if id(line) not in shared]
    )
    for line in shared.values():
        centre(line, list(around.values()), shared)
    shapes = {name: corners(lines) for name, lines in drawn.items()}
    match_doors(list(shapes.values()))
    return {name: without_extras(shape) for name, shape in shapes.items()}


def centre(line: Line, rooms: list[list[Line]], shared: dict[int, Line]) -> None:
    """Move the border of two rooms to the middle of the wall it goes through."""
    if 0 not in line.way:
        return
    axis = 1 if line.way[1] == 0 else 0
    faces = []
    for lines in rooms:
        for i, other in enumerate(lines):
            if other is not line:
                continue
            walls = []
            for step in (-1, 1):
                wall = lines[(i + step) % len(lines)]
                if wall.way[axis] and wall.length <= 14:  # the side of the doorway
                    wall = lines[(i + 2 * step) % len(lines)]
                if wall.way[axis] == 0 and id(wall) not in shared:
                    walls.append(wall.through[axis])
            walls = [at for at in walls if abs(at - line.through[axis]) <= 14]
            faces += [fmean(walls)] if walls else []
    at = round(fmean(faces) if faces else line.through[axis])
    line.through = (0, at) if axis else (at, 0)


def snap(lines: list[Line]) -> None:
    """Move walls that nearly line up, and face the same way, to one whole number."""
    groups: dict[Point, list[Line]] = {}
    for line in lines:
        if 0 in line.way:
            groups.setdefault(line.way, []).append(line)
    for way, group in groups.items():
        axis = 1 if way[1] == 0 else 0
        group.sort(key=lambda line: line.through[axis])
        while group:
            first = group[0].through[axis]
            near = [line for line in group if line.through[axis] <= first + 2]
            each = [[line.through[axis]] * round(line.length) for line in near]
            at = round(median(value for values in each for value in values or [first]))
            for line in near:
                line.through = (0, at) if axis else (at, 0)
            group = group[len(near) :]


def corners(lines: list[Edge]) -> Shape:
    """Return the outline that some lines make, in whole cells."""
    shape: Shape = []
    for i, (start, line) in enumerate(lines):
        for x, y in lines[i - 1][1].corner(line, start):
            shape.append((round(x), round(y)))
    return without_extras(shape)


def without_extras(shape: Shape) -> Shape:
    """Leave out the points of an outline that lie on a straight line."""
    i = 0
    while i < len(shape) and len(shape) > 3:
        (ax, ay), (bx, by) = shape[i - 1], shape[i]
        cx, cy = shape[(i + 1) % len(shape)]
        if (bx - ax) * (cy - by) == (by - ay) * (cx - bx):
            del shape[i]
            i = 0
        else:
            i += 1
    return shape


def straight_sides(shape: Shape) -> Iterator[tuple[int, float, float, float, int]]:
    """Yield the level and upright sides of an outline.

    Each as the axis it is fixed on (0 upright, 1 level), where that is, where the side
    begins and ends, and on which side of it the room lies (1 or -1).
    """
    for a, b in edges(shape):
        for axis in (0, 1):
            if a[axis] == b[axis] and a[1 - axis] != b[1 - axis]:
                forward = b[1 - axis] > a[1 - axis]
                low, high = sorted((a[1 - axis], b[1 - axis]))
                yield axis, a[axis], low, high, 1 if forward == (axis == 1) else -1


def openings(one: Shape, two: Shape) -> list[tuple[Point, Point]]:
    """Return the lines where two rooms share a border, straight or slanted."""
    found = []
    for a, b in edges(one):
        length = math.dist(a, b)
        if not length:
            continue
        ux, uy = (b[0] - a[0]) / length, (b[1] - a[1]) / length
        for c, d in edges(two):
            off = max(abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux) for p in (c, d))
            along = sorted((p[0] - a[0]) * ux + (p[1] - a[1]) * uy for p in (c, d))
            start, end = max(0.0, along[0]), min(length, along[1])
            if off <= 0.6 and end - start > 1:
                found.append(
                    (
                        (a[0] + ux * start, a[1] + uy * start),
                        (a[0] + ux * end, a[1] + uy * end),
                    )
                )
    return found


def post(
    shape: Shape, axis: int, line: float, end: float, outward: int
) -> tuple[int, int] | None:
    """Find where an outline turns off a border, at one end of an opening.

    The border runs along `axis` (0 for level) at `line`. Returns the corner's place in
    the outline and which way from there the outline goes on, or nothing when the wall
    runs on in line with the border.
    """
    for i, point in enumerate(shape):
        if abs(point[1 - axis] - line) > 0.05 or abs(point[axis] - end) > 3:
            continue
        for on in (1, -1):
            before, after = shape[(i - on) % len(shape)], shape[(i + on) % len(shape)]
            along = (point[axis] - before[axis]) * outward
            if (
                abs(before[1 - axis] - line) < 0.05 < abs(after[1 - axis] - line)
                and along > 0
            ):
                return i, on
    return None


def ends(opening: tuple[Point, Point]) -> Iterator[tuple[int, float, float, int]]:
    """Yield both ends of a level or upright opening the way `post` wants them."""
    (ax, ay), (bx, by) = opening
    if ay == by:
        yield from ((0, ay, min(ax, bx), -1), (0, ay, max(ax, bx), 1))
    elif ax == bx:
        yield from ((1, ax, min(ay, by), -1), (1, ax, max(ay, by), 1))


def match_doors(shapes: list[Shape]) -> None:
    """Let both rooms end an opening at the same place, without a small step there."""

    def moved(point: Point, axis: int, to: float) -> Point:
        """Return a point with one coordinate changed."""
        return (to, point[1]) if axis == 0 else (point[0], to)

    for one, two in combinations(shapes, 2):
        for axis, line, end, outward in [
            e for o in openings(one, two) for e in ends(o)
        ]:
            posts = []
            for shape in (one, two):
                if not (found := post(shape, axis, line, end, outward)):
                    continue
                i, on = found
                a, b, c, d = (shape[(i + k * on) % len(shape)] for k in range(4))
                step, side = b[1 - axis] - line, d[1 - axis] - c[1 - axis]
                if (
                    len(shape) > 5
                    and a[axis] == b[axis]
                    and b[1 - axis] == c[1 - axis]
                    and c[axis] == d[axis]
                    and abs(step) <= 2
                    and abs(c[axis] - b[axis]) <= 3
                    and step * side > 0
                ):
                    shape[i] = moved(a, axis, c[axis])
                    step_at = {(i + on) % len(shape), (i + 2 * on) % len(shape)}
                    shape[:] = [p for k, p in enumerate(shape) if k not in step_at]
                    found = post(shape, axis, line, end, outward)
                if found:
                    posts.append((shape, *found))
            if len(posts) < 2:
                continue
            at = round(fmean(shape[i][axis] for shape, i, _ in posts))
            for shape, i, on in posts:
                turn, after = shape[i], (i + on) % len(shape)
                shape[i] = moved(turn, axis, at)
                if shape[after][axis] == turn[axis]:
                    shape[after] = moved(shape[after], axis, at)


# ---------------- fetch ----------------
class StayHere(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect, which could hand the token to another server."""

    def redirect_request(self, *_: object) -> None:
        """Refuse."""


def sign_in() -> tuple[str, str]:
    """Return Home Assistant's address and a token for it.

    The file wins: someone wrote it for this, and the environment may hold a token for
    another Home Assistant.
    """
    saved = read(LOGIN) if Path(LOGIN).exists() else os.environ
    names = ("HA_URL", "HA_TOKEN") if saved is os.environ else ("url", "token")
    url, token = (str(saved.get(name, "")) for name in names)
    if not (url and token):
        raise PlanError(f"Save url and token in {LOGIN}, or set HA_URL and HA_TOKEN.")
    return (url if "://" in url else f"http://{url}").rstrip("/"), token


def call(path: str, body: dict | None = None) -> object:
    """Ask Home Assistant's API and return the answer."""
    url, token = sign_in()
    request = urllib.request.Request(
        url + path,
        None if body is None else json.dumps(body).encode(),
        {"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.build_opener(StayHere).open(request, timeout=60) as answer:
            return json.loads(answer.read())
    except urllib.error.HTTPError as error:
        if error.code == 401:
            why = "The token was refused, or its user is not an administrator."
        elif error.code < 400:
            why = f"Use the address it points to: {error.headers.get('Location')}"
        else:
            why = "Its log says more."
            with suppress(ValueError, KeyError, TypeError):
                why = json.loads(error.read())["message"]
        raise PlanError(f"Home Assistant answered {error.code}. {why}") from error
    except urllib.error.URLError as error:
        raise PlanError(f"Home Assistant can't be reached: {error.reason}") from error


def look_around() -> str:
    """Return which Home Assistant this is, or say that it lacks the integration."""
    version = str(call("/api/config")["version"])  # type: ignore[index]
    actions = {part["domain"] for part in call("/api/services")}  # type: ignore[union-attr]
    if "vacuula_client" not in actions:
        why = "The Vacuula Client integration isn't set up in this Home Assistant."
        if "vacuula" in actions:
            why = "Its Vacuula integration is older than 0.2.0. Update it first."
        raise PlanError(f"{sign_in()[0]}: {why}")
    about = f"Home Assistant: {version} at {sign_in()[0]}"
    if tuple(int(n) for n in re.findall(r"\d+", version)[:3]) < OLDEST:
        about += (
            f"\n  This is older than {'.'.join(map(str, OLDEST))}. Update it first."
        )
    return about


FIND_ROBOTS = """[{% for e in integration_entities('vacuula_client')
if e.startswith('vacuum.') %}["{{ e }}", "{{ device_id(e) }}"]
{{ ',' if not loop.last }}{% endfor %}]"""


def read_robot(entity: str | None, map_name: str | None) -> dict:
    """Read a robot's saved map, its zones and its past runs."""
    robots = call("/api/template", {"template": FIND_ROBOTS})
    robots = dict(robots if isinstance(robots, list) else [])
    if not robots:
        raise PlanError("No robot from the Vacuula Client integration was found.")
    if entity is None and len(robots) == 1:
        entity = next(iter(robots))
    if entity not in robots:
        raise PlanError(f"Choose one with --entity: {', '.join(robots)}")

    def get(resource: str, **more: str) -> object:
        """Ask the integration for one of the robot's records."""
        answer = call(
            "/api/services/vacuula_client/get_data?return_response",
            {"device_id": robots[entity], "resource": resource, **more},
        )
        return answer["service_response"]["data"]  # type: ignore[index]

    answers = {"entity": entity, "maps": get("maps")}
    chosen = choose_map(answers["maps"], map_name)["id"]
    answers["map"] = get("map", map_id=chosen)
    answers["boundaries"] = get("boundaries", map_id=chosen)
    answers["runs"] = get("runs")
    mine = [r for r in answers["runs"] if run_facts(r)["map"] == chosen]
    mine.sort(key=lambda r: run_facts(r)["start"], reverse=True)
    answers["run"] = {}
    for run in mine[:8]:
        run_id = run_facts(run)["id"]
        answers["run"][run_id] = get("run", run_id=run_id)
    return answers


def choose_map(maps: list[dict], name: str | None) -> dict:
    """Return the map with this name or ID, or else the one in use."""
    if not maps:
        raise PlanError("The robot has no saved map yet. Let it explore first.")
    if name:
        known = [((m["name"] or "").lower(), m["id"].lower()) for m in maps]
        wanted = [
            m for m, names in zip(maps, known, strict=True) if name.lower() in names
        ]
    else:
        wanted = [m for m in maps if m.get("promoted", m.get("enabled"))] or maps[:1]
    if not wanted:
        raise PlanError(f"Maps: {', '.join(m['name'] or m['id'] for m in maps)}")
    return wanted[0]


def run_facts(record: dict) -> dict:
    """Return what both robot generations say about a past run, in one form."""
    run = record.get("run", record)
    start = run.get("start_at") or run.get("timing", {}).get("start") or ""
    return {
        "id": run.get("id"),
        "map": record.get("persistent_map") or run.get("floorplan"),
        "start": start,
        "area": run.get("cleaned_area"),
    }


def digest(answers: dict, map_name: str | None = None) -> dict:
    """Boil the robot's records down to what drawing a plan needs."""
    info, grid = choose_map(answers["maps"], map_name), answers["map"]
    size = grid["width"], grid["height"]
    driven, sizes, used = bytearray(size[0] * size[1]), [], 0
    areas = {run_facts(r)["id"]: run_facts(r)["area"] for r in answers["runs"]}
    for run_id, run in answers["run"].items():
        if (run["width"], run["height"]) != size:
            continue
        cells = unroll(run["rle"])
        # 128 is floor Generation 3 never touched, 100 and 200 are its dock marks
        blank = {128, 100, 200} if 128 in cells else {0}
        trail = bytes(0 if value in blank else 1 for value in range(256))
        cells = cells.translate(trail)
        driven = bytearray(a | b for a, b in zip(driven, cells, strict=True))
        if areas.get(run_id) and sum(cells):
            sizes.append(math.sqrt(areas[run_id] * 10000 / sum(cells)))
        used += 1
    metadata = grid.get("metadata") or {}
    cell = metadata.get("resolution", 0) / 10 or middle(sizes) or 4
    zones = [
        {
            "name": z.get("name") or "",
            "corners": [[x * size[0], y * size[1]] for x, y in z["vertices"]],
        }
        for z in answers["boundaries"]["boundaries"]
        if z["type"] == "polygon"
        and z.get("enabled", True)
        and z.get("function") != "nogo"
    ]
    data = {
        "entity": answers.get("entity"),
        "map": {
            "name": info["name"],
            "width": size[0],
            "height": size[1],
            "cell_cm": 4 if abs(cell - 4) < 0.15 else round(cell, 2),
            "rle": grid["rle"],
        },
        "tilt": 0,
        "dock": find_dock(grid, metadata),
        "zones": zones,
        "runs": used,
        "driven": roll(bytes(driven)),
    }
    data["tilt"] = find_tilt(Home(data))
    return data


def middle(values: list[float]) -> float | None:
    """Return the middle one of some numbers."""
    return sorted(values)[len(values) // 2] if values else None


def find_dock(grid: dict, metadata: dict) -> dict | None:
    """Return where the dock is on the robot's map and which way it faces."""
    blocks = (grid.get("dock") or {}).get("marker_blocks") or {}
    if "100" in blocks and "200" in blocks:  # Generation 3
        points = []
        for mark in (blocks["100"], blocks["200"]):
            x = (mark["pixel_x_min"] + mark["pixel_x_max"] + 1) / 2
            y = (mark["pixel_y_min"] + mark["pixel_y_max"] + 1) / 2
            points.append((x, y))
        (ax, ay), (bx, by) = points
        faces = math.degrees(math.atan2(by - ay, bx - ax))
        return {"at": [(ax + bx) / 2, (ay + by) / 2], "faces": round(faces, 1)}
    base = grid.get("base")
    if metadata.get("resolution") and base and NO_BASE not in base[:2]:  # Generation 4
        step = metadata["resolution"]
        x = (base[0] - metadata["origin_x"]) / step
        y = (base[1] - metadata["origin_y"]) / step
        return {"at": [x, y], "faces": base[2] if len(base) > 2 else 0}
    if base and len(base) == 2 and all(0 <= v <= 1 for v in base):
        return {"at": [base[0] * grid["width"], base[1] * grid["height"]], "faces": 0}
    return None


def find_tilt(home: Home) -> float:
    """Return by how many degrees the walls are off the map's own axes."""
    rim = home.floor - home.floor.shrink()
    points = [
        (x, y)
        for y, row in enumerate(rim.rows)
        for x in range(rim.width)
        if row >> x & 1
    ]
    if len(points) < 50:
        return 0

    def score(degrees: float, some: list[tuple[int, int]]) -> int:
        """Tell how well the rim falls into straight lines at an angle."""
        c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
        upright = Counter(round(x * c + y * s) for x, y in some)
        level = Counter(round(y * c - x * s) for x, y in some)
        lines = [*upright.values(), *level.values()]
        return sum(n * n for n in lines)

    some = points[:: max(1, len(points) // 1500)]
    rough = max(range(-44, 46), key=lambda d: score(d, some))
    best = max(range(-12, 13), key=lambda d: score(rough + d / 10, points))
    tilt = round(rough + best / 10, 1)
    # a tenth of a degree moves a wall by less than a cell; leave such maps alone
    return 0 if score(0, points) >= 0.93 * score(tilt, points) else tilt


# ---------------- draft ----------------
def draft(home: Home, off: float) -> tuple[dict, list[str]]:
    """Draw a first plan from the map and return it with notes on what to look at."""
    notes: list[str] = []
    rooms = share(home.floor, _seeds(home, notes))
    shapes = {
        name: [(x + home.x0, y + home.y0) for x, y in shape]
        for name, shape in outlines(rooms, off).items()
    }
    plan: dict = {
        "map": {"width": home.width, "height": home.height, "cell_cm": home.cell}
    }
    if home.tilt:
        plan["map"]["tilt"] = home.tilt
    if home.dock:
        faces = home.dock["faces"]
        plan["dock"] = {
            "at": [tidy_number(v) for v in home.dock["at"]],
            "faces": min(
                FACES, key=lambda f: abs((FACES[f] - faces + 180) % 360 - 180)
            ),
        }
    plan["rooms"] = [
        {"name": name, "outline": [list(p) for p in shape]}
        for name, shape in shapes.items()
    ]
    plan["solid"], plan["marks"] = _furniture(home, list(shapes.values()), off)
    return plan, notes


def _seeds(home: Home, notes: list[str]) -> dict[str, Mask]:
    """Return a piece of floor that surely belongs to each room."""
    floor, seeds = home.floor, {}
    zones = [(z["name"], home.fill(z["corners"]) & floor) for z in home.zones]
    zones.sort(key=lambda zone: len(zone[1]))
    within = {  # for each zone, the smaller ones that lie inside it
        i: [
            j
            for j in range(i)
            if len(zones[j][1] & area) > 0.7 * max(1, len(zones[j][1]))
        ]
        for i, (_, area) in enumerate(zones)
    }
    several = {i for i, inner in within.items() if len(inner) > 1}
    for i, (name, area) in enumerate(zones):
        name = name or f"Zone {i + 1}"
        if i in several:
            notes.append(f"{name}: this zone covers several others, so it is no room.")
            continue
        if any(i in within[j] for j in within if j not in several):
            notes.append(f"{name}: this zone lies inside another, so it is no room.")
            continue
        for j, (_, other) in enumerate(zones):
            if j != i and j not in several and j not in within[i]:
                area = area - other
        part = _main_part(area)
        if part is None:
            notes.append(f"{name}: the robot saw no floor of its own in this zone.")
        else:
            seeds[name if name not in seeds else f"{name} {i + 1}"] = part
    if not seeds:
        notes.append("There are no zones, so rooms were guessed from the doorways.")
        half_door = max(4, round(44 / home.cell))
        for part in floor.shrink(half_door).parts():
            if len(part) >= LEG and (part & home.driven or not home.driven):
                seeds[f"Room {len(seeds) + 1}"] = part
        return seeds
    rest = floor
    for _, area in zones:
        rest = rest - area
    for part in rest.shrink(5).parts():
        whole = part.grow(5) & rest
        if home.area(len(whole)) >= 1:
            name = f"Unnamed {len(seeds) + 1}"
            seeds[name] = part
            notes.append(
                f"{name}: {home.where(whole)} of floor belongs to no zone. Is it a "
                "room without one, part of another room, or not part of the home?"
            )
    return seeds


def _main_part(area: Mask) -> Mask | None:
    """Return an area without the pieces it only catches through a door or a wall."""
    for by in (5, 3, 1, 0):
        part = max(area.shrink(by).parts(), key=len, default=None)
        if part is not None and len(part) >= LEG:
            for _ in range(by + 2):
                part = part.grow() & area
            return part
    return None


def share(floor: Mask, seeds: dict[str, Mask]) -> dict[str, Mask]:
    """Give every bit of floor to a room, so that rooms meet where it is narrowest."""
    rooms, left, open_floor = dict(seeds), floor, [floor]
    for seed in seeds.values():
        left = left - seed
    while open_floor[-1]:
        open_floor.append(open_floor[-1].shrink())
    for level in reversed(open_floor):  # the widest places first, doorways last
        growing = True
        while growing:
            growing = False
            for name, mask in rooms.items():
                if more := mask.grow() & level & left:
                    rooms[name], left, growing = mask | more, left - more, True
    return rooms


def _furniture(home: Home, shapes: list[Shape], off: float) -> tuple[list, list]:
    """Find islands and legs: things that stand in a room, off its walls."""
    solid, marks = [], []
    inside = Mask(home.columns, [0] * home.lines)
    for shape in shapes:
        inside = inside | home.fill(shape)
    for hole in home.holes(home.floor):
        if len(hole & inside) > 0.6 * len(hole):
            outline = outlines({"": hole}, off)[""]
            solid.append([[x + home.x0, y + home.y0] for x, y in outline])
    for speck in (home.floor - home.free).parts():
        if speck & home.wall and len(speck & home.floor.shrink(3)) == len(speck):
            x0, y0, x1, y1 = home.box(speck)
            marks.append([tidy_number((x0 + x1) / 2), tidy_number((y0 + y1) / 2)])
    return solid, marks[:80]


# ---------------- check ----------------
def read_plan(raw: dict) -> dict:
    """Return a plan with its outlines as points, or say what is wrong with it."""
    raw = raw.get("plan", raw)
    if not raw.get("rooms"):
        raise PlanError("The plan has no rooms.")
    plan = {**raw, "rooms": []}
    for i, room in enumerate(raw["rooms"], 1):
        name = room.get("name") or f"Room {i}"
        outline = [(p[0], p[1]) for p in room.get("outline", [])]
        if len(outline) < 3:
            raise PlanError(f"{name}: an outline needs at least 3 points.")
        if signed_area(outline) < 0:
            outline.reverse()
        plan["rooms"].append({**room, "name": name, "outline": outline})
    plan["solid"] = [[(p[0], p[1]) for p in s] for s in raw.get("solid", [])]
    plan["marks"] = [(p[0], p[1]) for p in raw.get("marks", [])]
    return plan


def crosses(shape: Shape) -> Point | None:
    """Return where an outline crosses or touches itself, if it does."""
    sides = edges(shape)
    for i, j in combinations(range(len(sides)), 2):
        if j == i + 1 or (i == 0 and j == len(sides) - 1):
            continue
        (a, b), (c, d) = sides[i], sides[j]
        cross = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0])
        if abs(cross) < 1e-9:
            continue
        t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / cross
        u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / cross
        if 0 <= t <= 1 and 0 <= u <= 1:
            return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
    return None


def check(plan: dict, home: Home | None) -> tuple[list[str], list[str], list[str]]:
    """Return what is wrong with a plan, what to look at, and facts about it."""
    wrong: list[str] = []
    look: list[str] = []
    size = plan.get("map", {})
    shapes: dict[str, Shape] = {}
    for room in plan["rooms"]:
        if at := crosses(room["outline"]):
            wrong.append(f"{room['name']}: the outline crosses itself {_spot(*at)}.")
        if room["name"] in shapes:
            wrong.append(f"{room['name']}: two rooms have this name.")
        shapes[room["name"]] = room["outline"]
    if {"width", "height"} - set(size):
        wrong.append("map: width and height are missing.")
    canvas = home or _blank(shapes, size.get("cell_cm") or 4)
    masks = {name: canvas.fill(shape) for name, shape in shapes.items()}
    _check_borders(shapes, masks, canvas.cell, wrong, look)
    _check_dock(plan, canvas, masks, wrong, look)
    facts = []
    for name, shape in shapes.items():
        xs, ys = zip(*shape, strict=True)
        wide, high = ((max(v) - min(v)) * canvas.cell / 100 for v in (xs, ys))
        area = canvas.area(1) * signed_area(shape)
        facts.append(f"{name}: {wide:.1f} x {high:.1f} m, {area:.1f} m²")
        if area < 0.5:
            look.append(f"{name}: only {area:.2f} m². Is that right?")
    if home is not None:
        if (size.get("width"), size.get("height")) != (home.width, home.height):
            wrong.append(f"map: the robot's map is {home.width} x {home.height} cells.")
        if abs((size.get("tilt") or 0) - home.tilt) > 0.01:
            wrong.append(f"map: tilt should be {home.tilt}, as in the robot's data.")
        _check_zones(plan, home, masks, look)
        _check_doors(home, shapes, masks, look)
        facts.append(_check_floor(plan, home, masks, look))
    return wrong, look, facts


def _spot(x: float, y: float) -> str:
    """Say where something is."""
    return f"at x {tidy_number(x)}, y {tidy_number(y)}"


def _blank(shapes: dict[str, Shape], cell: float) -> Home:
    """Return an empty map that is big enough for a plan."""
    xs, ys = zip(*(p for shape in shapes.values() for p in shape), strict=True)
    width, height = math.ceil(max(xs)) + 2, math.ceil(max(ys)) + 2
    nothing = [[0, width * height]]
    size = {"width": width, "height": height, "cell_cm": cell, "rle": nothing}
    home = Home({"map": size, "driven": nothing, "zones": []})
    home.x0, home.y0 = min(0, math.floor(min(xs)) - 2), min(0, math.floor(min(ys)) - 2)
    home.columns, home.lines = width - home.x0, height - home.y0
    return home


def _check_borders(
    shapes: dict[str, Shape],
    masks: dict[str, Mask],
    cell: float,
    wrong: list[str],
    look: list[str],
) -> None:
    """Look for rooms that overlap, nearly touch or can't be entered."""
    entered = set()
    for one, two in combinations(shapes, 2):
        both = masks[one] & masks[two]
        if len(both) >= 20:
            wrong.append(f"{one} and {two} overlap by {len(both)} cells.")
        for axis, at, low, high, room in straight_sides(shapes[one]):
            for other_axis, other, start, end, facing in straight_sides(shapes[two]):
                start, end = max(low, start), min(high, end)
                gap = (
                    (at - other) * room if (axis, room) == (other_axis, -facing) else 0
                )
                if 0.05 < gap < 1.6 and end - start >= 4:
                    fixed, along = ("x", "y") if axis == 0 else ("y", "x")
                    wrong.append(
                        f"{one} ends at {fixed} {tidy_number(at)} and {two} at {fixed} "
                        f"{tidy_number(other)}, for {along} {tidy_number(start)} to "
                        f"{tidy_number(end)}. Give both the same value where they are "
                        "open to each other, or leave 2 cells or more for a wall."
                    )
        lines = openings(shapes[one], shapes[two])
        entered |= {one, two} if lines else set()
        for a, b in lines:
            for axis, line, end, outward in ends((a, b)):
                both_ends = [
                    shape[found[0]][axis]
                    for shape in (shapes[one], shapes[two])
                    if (found := post(shape, axis, line, end, outward))
                ]
                if len(both_ends) == 2 and abs(both_ends[0] - both_ends[1]) > 0.05:
                    where = _spot(*((end, line) if axis == 0 else (line, end)))
                    values = " and ".join(str(tidy_number(v)) for v in both_ends)
                    look.append(
                        f"{one} and {two}: at the end of the opening {where} their "
                        f"outlines turn at {'xy'[axis]} {values}. Use one number."
                    )
            width = math.dist(a, b) * cell
            if width < 45:
                where = _spot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                look.append(
                    f"{one} and {two}: the opening {where} is only {width:.0f} cm wide."
                )
    for name in shapes:
        if len(shapes) > 1 and name not in entered:
            look.append(f"{name} has no opening to another room.")


def _check_dock(
    plan: dict,
    canvas: Home,
    masks: dict[str, Mask],
    wrong: list[str],
    look: list[str],
) -> None:
    """Look whether the dock stands at a wall with floor in front of it."""
    dock = plan.get("dock")
    if not dock:
        look.append("There is no dock, so the card can't draw the robot.")
        return
    faces = dock.get("faces", 0)
    angle = math.radians(FACES.get(faces, faces) if isinstance(faces, str) else faces)

    def room_at(ahead: float) -> str | None:
        """Return which room lies so many cells in front of the dock."""
        x = math.floor(dock["at"][0] + math.cos(angle) * ahead - canvas.x0)
        y = math.floor(dock["at"][1] + math.sin(angle) * ahead - canvas.y0)
        return next((name for name, mask in masks.items() if (x, y) in mask), None)

    if room_at(10) is None:
        wrong.append("dock: there is no floor in front of it. Check `at` and `faces`.")
    elif room_at(-12) == room_at(10):
        look.append("dock: it has floor behind it as well. Does it face the right way?")


def _check_zones(
    plan: dict, home: Home, masks: dict[str, Mask], look: list[str]
) -> None:
    """Look whether every room has its zone on the robot, in the right place."""
    zones = {z["name"].strip().lower(): z for z in home.zones}
    if not zones:
        look.append("The robot has no zones, so no room can be cleaned on its own.")
        return
    used: dict[str, str] = {}
    for room in plan["rooms"]:
        name = room["name"]
        if room.get("zone") is False:  # so the person wants it
            continue
        key = str(room.get("zone") or name).strip().lower()
        if key in used:
            look.append(
                f"{name} and {used[key]} have the same zone, so only one of them can "
                'be tapped. Draw them as one room, or give one of them "zone": false.'
            )
            continue
        used[key] = name
        zone = zones.pop(key, None)
        if zone is None:
            look.append(
                f"{name}: the robot has no zone of this name, so it can't be cleaned "
                'on its own. If that is meant to be, give the room "zone": false.'
            )
            continue
        shared = len(home.fill(zone["corners"]) & masks[name])
        share_of_room = shared / max(1, len(masks[name]))
        if share_of_room < 0.5:
            look.append(
                f"{name}: its zone covers only {share_of_room:.0%} of the room."
            )
    for zone in zones.values():
        look.append(
            f"The robot's zone “{zone['name']}” has no room on the plan. "
            "Only the card's weekly clean will offer it."
        )


def _check_doors(
    home: Home, shapes: dict[str, Shape], masks: dict[str, Mask], look: list[str]
) -> None:
    """Compare the openings between rooms with the floor the robot saw."""
    between = home.floor
    for mask in masks.values():
        between = between - mask
    passages = between.parts()
    for one, two in combinations(shapes, 2):
        for part in passages:
            around = part.grow()
            if min(len(around & masks[one]), len(around & masks[two])) >= DOOR - 2:
                look.append(
                    f"The floor goes on between {one} and {two}: {home.where(part)}. "
                    "Is that a doorway? Then let both rooms reach its middle."
                )
        for a, b in openings(shapes[one], shapes[two]):
            count = max(1, round(math.dist(a, b)))
            dx, dy = (b[0] - a[0]) / count, (b[1] - a[1]) / count
            spots = [
                (a[0] + dx * (i + 0.5), a[1] + dy * (i + 0.5)) for i in range(count)
            ]

            def shut(spot: Point, dx: float = dx, dy: float = dy) -> bool:
                """Tell whether the robot saw no floor on either side of the border."""
                return not any(
                    (
                        math.floor(spot[0] - dy * side - home.x0),
                        math.floor(spot[1] + dx * side - home.y0),
                    )
                    in home.floor
                    for side in (0.5, -0.5)
                )

            for closed, run in groupby(spots, key=shut):
                stretch = list(run)
                if closed and len(stretch) * home.cell >= 20:
                    (x0, y0), (x1, y1) = stretch[0], stretch[-1]
                    look.append(
                        f"{one} and {two} are open to each other on the plan, but "
                        f"the robot saw no floor {_spot(x0, y0)} to x {x1:.0f}, "
                        f"y {y1:.0f}. If that is a wall, move the rooms apart there."
                    )


def _check_floor(
    plan: dict, home: Home, masks: dict[str, Mask], look: list[str]
) -> str:
    """Compare the rooms with the floor the robot drove or, without runs, saw."""
    rooms = solid = Mask(home.columns, [0] * home.lines)
    for mask in masks.values():
        rooms = rooms | mask
    for shape in plan["solid"]:
        solid = solid | home.fill(shape)
    known, word = (home.driven, "drove") if home.driven else (home.floor, "saw")
    outside = known - rooms
    for part in outside.without_spikes(1).parts()[:6]:
        if len(part) >= LEG:
            look.append(
                f"The robot {word} {home.where(part)}, outside the rooms. "
                "Is a wall in the wrong place?"
            )
    if len(under := known & solid.shrink()) >= 20:
        look.append(f"The robot {word} through something solid: {home.where(under)}.")
    unseen = (rooms - solid - home.free.grow(2)).without_spikes(2)
    for part in unseen.parts()[:6]:
        if home.area(len(part)) >= 0.5:
            look.append(
                f"The robot saw no floor on {home.where(part)}, inside a room. "
                "Is there furniture, or does the room end before it?"
            )
    share_inside = 1 - len(outside) / max(1, len(known))
    return f"{share_inside:.0%} of the floor the robot {word} lies inside the rooms"


# ---------------- picture ----------------
COLOURS = {
    "unknown": (38, 46, 56),
    "wall": (0, 0, 0),
    "free": (214, 220, 226),
    "driven": (150, 205, 170),
    "fine": (118, 128, 138),
    "bold": (60, 90, 130),
    "paper": (255, 255, 255),
    "ink": (20, 24, 30),
    "zone": (40, 110, 230),
    "room": (220, 30, 40),
    "solid": (230, 130, 0),
    "dock": (200, 0, 200),
}
INDEX = {name: i for i, name in enumerate(COLOURS)}
GLYPHS = dict(
    zip(
        "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-.' ",
        "75557 26227 71747 71717 55711 74717 74757 71122 75757 75717 25755 65656 "
        "34443 65556 74647 74644 34553 55755 72227 11152 55655 44447 57755 65555 "
        "25552 65644 25563 65655 34216 72222 55557 55552 55775 55255 55222 71247 "
        "00700 00002 22000 00000".split(),
        strict=True,
    )
)


class Picture:
    """A drawing in a few fixed colours that can be saved as a PNG."""

    def __init__(self, width: int, height: int) -> None:
        """Start with an empty sheet."""
        self.width, self.height = width, height
        self.cells = bytearray([INDEX["paper"]]) * (width * height)

    def block(self, x: float, y: float, w: float, h: float, colour: str) -> None:
        """Fill a rectangle."""
        x, y = math.floor(x + 0.5), math.floor(y + 0.5)
        left, right = max(0, x), max(0, min(self.width, x + round(w)))
        for row in range(max(0, y), min(self.height, y + round(h))):
            start = row * self.width
            run = bytes([INDEX[colour]]) * (right - left)
            self.cells[start + left : start + left + len(run)] = run

    def line(
        self, a: Point, b: Point, colour: str, thick: int = 1, dash: int = 0
    ) -> None:
        """Draw a line, dashed when `dash` says how long the dashes are."""
        steps = max(1, math.ceil(math.dist(a, b)))
        for i in range(steps + 1):
            if not dash or i // dash % 2 == 0:
                x = a[0] + (b[0] - a[0]) * i / steps - thick / 2
                y = a[1] + (b[1] - a[1]) * i / steps - thick / 2
                self.block(x, y, thick, thick, colour)

    def outline(self, shape: Shape, colour: str, thick: int, dash: int = 0) -> None:
        """Draw lines from point to point and back to the first."""
        for a, b in edges(shape):
            self.line(a, b, colour, thick, dash)

    def text(self, x: float, y: float, words: str, colour: str, size: int = 2) -> None:
        """Write small capitals on a white ground, from their left top corner."""
        self.block(x - 2, y - 2, len(words) * 4 * size + 3, 5 * size + 4, "paper")
        for n, letter in enumerate(words):
            for row, bits in enumerate(GLYPHS.get(letter, "75157")):
                for column in range(3):
                    if int(bits) >> (2 - column) & 1:
                        left = x + (n * 4 + column) * size
                        self.block(left, y + row * size, size, size, colour)

    def save(self, path: Path) -> None:
        """Write the PNG file."""

        def chunk(kind: bytes, body: bytes) -> bytes:
            """Wrap one part of the file."""
            check_sum = zlib.crc32(kind + body)
            return (
                struct.pack(">I", len(body))
                + kind
                + body
                + struct.pack(">I", check_sum)
            )

        rows = b"".join(
            b"\0" + self.cells[y * self.width : (y + 1) * self.width]
            for y in range(self.height)
        )
        header = struct.pack(">IIBBBBB", self.width, self.height, 8, 3, 0, 0, 0)
        palette = b"".join(bytes(rgb) for rgb in COLOURS.values())
        path.write_bytes(
            b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", header)
            + chunk(b"PLTE", palette)
            + chunk(b"IDAT", zlib.compress(rows, 6))
            + chunk(b"IEND", b"")
        )


def plain_letters(name: str) -> str:
    """Return a name in the letters the picture can write, or nothing."""
    flat = unicodedata.normalize("NFKD", name)
    flat = "".join(c for c in flat if not unicodedata.combining(c)).upper()
    return flat if all(c in GLYPHS for c in flat) else ""


def picture(home: Home, plan: dict | None, crop: list[int] | None) -> Picture:
    """Draw the map with rulers, the robot's zones and, if given, the plan."""
    if crop is None:
        points = [
            p for room in (plan or {"rooms": []})["rooms"] for p in room["outline"]
        ]
        points += [p for zone in home.zones for p in zone["corners"]]
        x0, y0, x1, y1 = home.box(home.floor) if home.floor else (0, 0, 1, 1)
        xs, ys = zip((x0, y0), (x1, y1), *points, strict=True)
        crop = [math.floor(min(xs)) - 8, math.floor(min(ys)) - 8]
        crop += [math.ceil(max(xs)) + 8, math.ceil(max(ys)) + 8]
    x0, y0, x1, y1 = crop
    if x1 - x0 < 2 or y1 - y0 < 2:
        raise PlanError("--crop needs left, top, right and bottom, in cells.")
    scale = max(2, min(24, 1500 // max(x1 - x0, y1 - y0)))
    edge = 38
    sheet = Picture((x1 - x0) * scale + edge, (y1 - y0) * scale + edge)

    def place(point: Point) -> Point:
        """Return where a point of the plan is on the picture."""
        return edge + (point[0] - x0) * scale, edge + (point[1] - y0) * scale

    layers = (("driven", home.driven), ("free", home.free), ("wall", home.wall))
    for y in range(y0, y1):
        for x in range(x0, x1):
            cell = (x - home.x0, y - home.y0)
            kind = next((name for name, mask in layers if cell in mask), "unknown")
            sheet.block(*place((x, y)), scale, scale, kind)
    _rulers(sheet, crop, scale, edge)
    for zone in home.zones:
        sheet.outline([place(p) for p in zone["corners"]], "zone", 2, 8)
    if home.dock:
        x, y = place(home.dock["at"])
        angle = math.radians(home.dock["faces"])
        ahead = (x + math.cos(angle) * 14 * scale, y + math.sin(angle) * 14 * scale)
        sheet.line((x, y), ahead, "dock", 3)
        sheet.block(x - 5, y - 5, 10, 10, "dock")
    for number, zone in enumerate(home.zones, 1):
        x, y = place(min(zone["corners"], key=sum))
        name = f"Z{number} {plain_letters(zone['name'])}".strip()
        sheet.text(max(edge, x) + 8, max(edge, y) + 8, name, "zone")
    if plan:
        _draw_plan(sheet, plan, place)
    return sheet


def _rulers(sheet: Picture, crop: list[int], scale: int, edge: int) -> None:
    """Draw the grid and write the cell numbers along the top and the left."""
    x0, y0, x1, y1 = crop
    bold = next(s for s in (2, 5, 10, 20, 50, 100) if s * scale >= 40 or s == 100)
    fine = next(s for s in (1, 2, 5, 10, 25, 100) if s * scale >= 14 and bold % s == 0)
    for x in range(math.ceil(x0 / fine) * fine, x1 + 1, fine):
        at = edge + (x - x0) * scale
        sheet.line((at, edge), (at, sheet.height), "fine" if x % bold else "bold")
        if x % bold == 0:
            sheet.text(at - len(str(x)) * 4, 14, str(x), "ink")
    for y in range(math.ceil(y0 / fine) * fine, y1 + 1, fine):
        at = edge + (y - y0) * scale
        sheet.line((edge, at), (sheet.width, at), "fine" if y % bold else "bold")
        if y % bold == 0:
            sheet.text(3, at - 5, str(y), "ink")


def _draw_plan(sheet: Picture, plan: dict, place: Callable[[Point], Point]) -> None:
    """Draw a plan's rooms, solid things and legs over the map."""
    for shape in plan["solid"]:
        sheet.outline([place(p) for p in shape], "solid", 3)
    for x, y in map(place, plan["marks"]):
        sheet.line((x - 5, y - 5), (x + 5, y + 5), "solid", 2)
        sheet.line((x - 5, y + 5), (x + 5, y - 5), "solid", 2)
    for room in plan["rooms"]:
        corners_at = [place(p) for p in room["outline"]]
        sheet.outline(corners_at, "room", 3)
        for x, y in corners_at:
            sheet.block(x - 4, y - 4, 8, 8, "room")
    for number, room in enumerate(plan["rooms"], 1):
        xs, ys = zip(*room["outline"], strict=True)
        x, y = place(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2))
        name = f"{number} {plain_letters(room['name'])}".strip()
        sheet.text(x - len(name) * 6, y - 8, name, "room", 3)


# ---------------- card ----------------
def card(plan: dict, settings: dict) -> str:
    """Return the card's configuration, to paste into a dashboard."""
    raw = plan.get("plan", plan)
    out = [f"{key}: {_plain(value)}" for key, value in settings.items()]
    out.append("plan:")
    out.append(f"  map: {_flow(raw['map'])}")
    if raw.get("dock"):
        out.append(f"  dock: {_flow(raw['dock'])}")
    out.append("  rooms:")
    for room in raw["rooms"]:
        for i, (key, value) in enumerate(room.items()):
            lead = "    - " if i == 0 else "      "
            out.append(f"{lead}{key}: {_flow(value)}")
    for key in ("solid", "marks"):
        if raw.get(key):
            out.append(f"  {key}:")
            out.extend(f"    - {_flow(value)}" for value in raw[key])
    if raw.get("turn") is not None:
        out.append(f"  turn: {_flow(raw['turn'])}")
    return "\n".join(out)


def _plain(value: object) -> str:
    """Return a value in YAML, without quotes where it needs none."""
    simple = isinstance(value, str) and re.fullmatch(r"[a-z_]+[:.][a-z0-9_-]+", value)
    return str(value) if simple else _flow(value)


def _flow(value: object) -> str:
    """Return a value on one line of YAML."""
    if isinstance(value, dict):
        inner = ", ".join(f"{key}: {_flow(v)}" for key, v in value.items())
        return "{" + inner + "}"
    return json.dumps(value, ensure_ascii=False)


# ---------------- the commands ----------------
def read(path: str) -> dict:
    """Read a JSON file."""
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except OSError as error:
        raise PlanError(f"{path} can't be read: {error.strerror}") from error
    except ValueError as error:
        raise PlanError(f"{path} is not valid JSON: {error}") from error


def write_plan(path: str, plan: dict) -> None:
    """Write a plan with one point list per line, so it is easy to edit."""
    text = json.dumps(plan, ensure_ascii=False, indent=2)
    # points and lists of points on one line each
    text = re.sub(r"\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]", r"[\1, \2]", text)
    text = re.sub(
        r"\[\s+(\[-?[\d.]+, -?[\d.]+\](?:,\s+\[-?[\d.]+, -?[\d.]+\])*)\s+\]",
        lambda m: "[" + re.sub(r",\s+\[", ", [", m[1]) + "]",
        text,
    )
    Path(path).write_text(text + "\n", encoding="utf-8")


def do_fetch(args: argparse.Namespace) -> int:
    """Read the robot's records and save what a plan needs."""
    if not args.raw:
        print(look_around())
    answers = read(args.raw) if args.raw else read_robot(args.entity, args.map)
    data = digest(answers, args.map)
    Path(args.home).write_text(json.dumps(data), encoding="utf-8")
    home = Home(data)
    print(f"Robot: {data['entity'] or 'not named'}")
    print(
        f"Map: {data['map']['name']}, {home.width} x {home.height} cells of "
        f"{home.cell} cm, {home.area(len(home.floor)):.0f} m² of floor seen"
    )
    other = [m["name"] or m["id"] for m in answers["maps"]]
    if len(other) > 1:
        print(f"All saved maps: {', '.join(other)} (choose with --map)")
    print(f"Tilt: {home.tilt} degrees")
    if home.dock:
        x, y = home.dock["at"]
        print(f"Dock: {_spot(x, y)}, facing {home.dock['faces']:.0f} degrees")
    else:
        print("Dock: not on this map")
    print(f"Runs on this map whose floor is known: {data['runs']}")
    print("Zones:" if home.zones else "Zones: none")
    for number, zone in enumerate(home.zones, 1):
        print(f"  Z{number} {zone['name']} ({len(zone['corners'])} corners)")
        if len(zone["corners"]) == 10:
            print("     Look whether its shape is complete: a Generation 3 robot")
            print("     keeps the first 10 corners of a zone and drops the others")
    return 0


def do_draft(args: argparse.Namespace) -> int:
    """Write a first plan."""
    if Path(args.plan).exists() and not args.force:
        raise PlanError(f"{args.plan} exists. Use --force to write over it.")
    plan, notes = draft(Home(read(args.home)), args.off)
    write_plan(args.plan, plan)
    print(f"{len(plan['rooms'])} rooms, {len(plan['solid'])} solid things, ", end="")
    print(f"{len(plan['marks'])} legs. This is a draft: look at it and correct it.")
    print("\n".join(notes))
    return 0


def do_picture(args: argparse.Namespace) -> int:
    """Save a picture of the map."""
    home = Home(read(args.home))
    plan = read_plan(read(args.plan)) if args.plan else None
    sheet = picture(home, plan, args.crop)
    sheet.save(Path(args.png))
    print(f"{args.png}: {sheet.width} x {sheet.height} px")
    print("green: floor the robot drove, light grey: floor its laser saw, black: walls")
    print("blue dashes: the robot's zones, pink: the dock and the way it faces")
    for number, zone in enumerate(home.zones, 1):
        print(f"  Z{number} = {zone['name']}")
    if plan:
        print("red: the plan's rooms, orange: solid things and legs")
        for number, room in enumerate(plan["rooms"], 1):
            print(f"  {number} = {room['name']}")
    return 0


def do_spans(args: argparse.Namespace) -> int:
    """Print where floor begins and ends along rows or columns."""
    home = Home(read(args.home))
    mask = home.driven if args.driven else home.free
    axis = "y" if args.rows else "x"
    start, end = args.rows or args.columns
    for at in range(start, end + 1, args.step):
        length = home.columns if args.rows else home.lines
        cells = [
            (i, at - home.y0) if args.rows else (at - home.x0, i) for i in range(length)
        ]
        base = home.x0 if args.rows else home.y0
        found: list[list[int]] = []
        for i, cell in enumerate(cells):
            if cell in mask:
                if found and i - found[-1][1] <= 2:
                    found[-1][1] = i + 1
                else:
                    found.append([i, i + 1])
        shown = [f"{a + base}-{b + base}" for a, b in found if b - a >= 3]
        print(f"{axis} {at}: {'  '.join(shown) or 'no floor'}")
    return 0


def do_check(args: argparse.Namespace) -> int:
    """Say what is wrong with a plan and what to look at."""
    home = Home(read(args.home)) if args.home else None
    wrong, look, facts = check(read_plan(read(args.plan)), home)
    for title, lines in (("Wrong", wrong), ("Look at", look), ("Facts", facts)):
        if lines:
            print(f"{title}:")
            print("\n".join(f"  {line}" for line in lines))
    print("Not ready yet." if wrong else "Nothing is wrong with it.")
    return 1 if wrong else 0


def do_card(args: argparse.Namespace) -> int:
    """Print or save the card's configuration."""
    plan = read(args.plan)
    read_plan(plan)
    settings = {
        "type": "custom:vacuula-blueprint-card",
        "entity": args.entity,
        "title": args.title,
        "fonts": False if args.no_fonts else None,
    }
    settings = {key: value for key, value in settings.items() if value is not None}
    if args.json:
        config = {**settings, "plan": plan.get("plan", plan)}
        text = json.dumps(config, ensure_ascii=False)
    else:
        text = card(plan, settings)
    if args.file:
        Path(args.file).write_text(text + "\n", encoding="utf-8")
        print(f"{args.file}: the card's configuration")
    else:
        print(text)
    return 0


def main(argv: list[str] | None = None) -> int:
    """Run one of the commands."""
    first, _, rest = (__doc__ or "").partition("\n")
    parser = argparse.ArgumentParser(
        description=first,
        epilog=rest,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    commands = parser.add_subparsers(required=True, metavar="command")

    def command(
        name: str, run: Callable[[argparse.Namespace], int], about: str
    ) -> argparse.ArgumentParser:
        """Add a command."""
        sub = commands.add_parser(name, help=about, description=about)
        sub.set_defaults(run=run)
        return sub

    sub = command("fetch", do_fetch, "read the robot's map, zones and past runs")
    sub.add_argument("home", help="file to save them in; name it *.private.json")
    sub.add_argument("--entity", help="the robot, when there is more than one")
    sub.add_argument("--map", help="name or ID of the saved map, else the one in use")
    sub.add_argument("--raw", help="a file with the answers, instead of asking")
    sub = command("draft", do_draft, "draw a first plan from the map")
    sub.add_argument("home")
    sub.add_argument("plan", help="file to write the plan to")
    sub.add_argument("--off", type=float, default=2.6, help="how ragged a wall may be")
    sub.add_argument("--force", action="store_true", help="write over an old plan")
    sub = command("picture", do_picture, "draw the map with rulers, as a PNG")
    sub.add_argument("home")
    sub.add_argument("png", help="file to save the picture in")
    sub.add_argument("--plan", help="a plan to draw over it")
    sub.add_argument(
        "--crop",
        type=int,
        nargs=4,
        metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"),
        help="only this part, in cells, drawn bigger",
    )
    sub = command("spans", do_spans, "print where floor begins and ends")
    sub.add_argument("home")
    which = sub.add_mutually_exclusive_group(required=True)
    which.add_argument("--rows", type=int, nargs=2, metavar=("FROM", "TO"))
    which.add_argument("--columns", type=int, nargs=2, metavar=("FROM", "TO"))
    sub.add_argument("--step", type=int, default=4)
    sub.add_argument("--driven", action="store_true", help="only floor it drove")
    sub = command("check", do_check, "look for mistakes in a plan")
    sub.add_argument("plan")
    sub.add_argument("home", nargs="?", help="compare it with the robot's map too")
    sub = command("card", do_card, "print the card's configuration")
    sub.add_argument("plan")
    sub.add_argument("file", nargs="?", help="save it here instead of printing it")
    sub.add_argument("--entity", help="the robot")
    sub.add_argument("--title", help="the small line above the state")
    sub.add_argument(
        "--no-fonts",
        action="store_true",
        help="don't load the typefaces from Google Fonts",
    )
    sub.add_argument("--json", action="store_true", help="as JSON instead of YAML")
    args = parser.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):  # names of rooms may need any letter
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    try:
        return args.run(args)
    except PlanError as error:
        print(error, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
