#!/usr/bin/env python3
"""第一批工具（array 的值、cursor、span、point、lookup、counter、stack）的校验契约：每个操作指到的格子、行、节点、游标都得在。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox.json").read_text(encoding="utf-8"))
results = []


def errors(spec):
    R = build_zoom.Report()
    build_zoom.validate(spec, R)
    build_zoom.validate_scene(spec, R)
    return R.err


def check(name, ok, detail=""):
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def case(name, mutate, expect):
    v = copy.deepcopy(GOOD)
    mutate(v["scene"])
    E = errors(v)
    check(name, (not E) if expect is None else any(expect in e for e in E), E[:3])


def ent(sc, i):
    return next(e for e in sc["entities"] if e["id"] == i)


def then(*ops):
    """Run these ops after everything the scene does (row 3 is on top of the stack again by then)."""
    return lambda sc: sc["steps"][-1]["beats"].append(list(ops))


def with_tree_and_map(*ops):
    def f(sc):
        sc["entities"] += [
            {"id": "tr", "type": "tree", "x": 20, "y": 700, "w": 200, "h": 200, "title": "t", "nodes": [{"id": "n1", "label": "a"}]},
            {"id": "mp", "type": "map", "x": 300, "y": 700, "w": 200, "h": 150, "title": "m", "rows": [{"id": "r", "label": "k"}]}]
        then(*ops)(sc)
    return f


case("the whole scene replays with no errors", lambda sc: None, None)
check("the scene source is the scene in the fixture", json.loads((ROOT / "scenes/toolbox.json").read_text(encoding="utf-8")) == GOOD["scene"])

# array: cells
P = {"op": "put", "ent": "table", "at": [3, 11], "v": "x"}
case("put by [row, col] and by flat index", then(P, dict(P, at=47), {"op": "clear", "ent": "table", "at": 47}), None)
case("put past the last cell", then(dict(P, at=48)), "table has no cell 48")
case("put past the last column", then(dict(P, at=[0, 12])), "table has no cell [0, 12]")
case("put at a negative index", then(dict(P, at=-1)), "table has no cell -1")
case("clear outside the array", then({"op": "clear", "ent": "table", "at": [4, 0]}), "table has no cell [4, 0]")
case("put with no value", then(dict(P, v="")), "put needs a value")
case("put for an item nobody declared", then(dict(P, who="ghost")), "unknown item ghost")
case("put into something that is not an array", then(dict(P, ent="rows", at=0)), "put needs ent to be array")
case("row labels must match the rows", lambda sc: ent(sc, "table").update(rowLabels=["a"]), "rowLabels has 1 labels for 4")
case("an array too low for its lanes", lambda sc: ent(sc, "table").update(h=120), "make it taller")

# cursor
C = {"op": "cursor", "ent": "table", "id": "rd", "at": 5}
case("a cursor that does not exist", then(dict(C, id="wr")), "unknown cursor wr")
case("a cursor sent outside the array", then(dict(C, at=[4, 0])), "cursor rd cannot go to [4, 0]")
case("a cursor that starts nowhere", lambda sc: ent(sc, "table")["cursors"][0].pop("at"), "cursor rd needs an id and an at")
case("the old cursor op 'mark' is refused (mark now belongs to graph)", then({"op": "mark", "ent": "table", "k": "rd", "v": 5}), "mark needs ent to be graph")
case("the old field 'markers' is refused", lambda sc: ent(sc, "table").update(markers=[]), "unknown field markers")

# span
S = {"op": "span", "ent": "table", "id": "s", "row": 1, "from": 2, "to": 5}
case("a span, changed by its id, then taken off", then(S, dict(op="span", ent="table", id="s", to=8), {"op": "span", "ent": "table", "id": "s", "off": True}), None)
case("a span whose from is after its to", then(dict(S, **{"from": 6})), "from 6 is after to 5")
case("a change that turns a span inside out", then(S, {"op": "span", "ent": "table", "id": "s", "to": 1}), "from 2 is after to 1")
case("a span past the end of the row", then(dict(S, to=12)), "is outside table")
case("a span on a row that is not there", then(dict(S, row=4)), "is outside table")
case("taking off a span that is not there", then({"op": "span", "ent": "table", "id": "s", "off": True}), "span s is not on table")

# point and lookup
T, M = ["tr", "n1"], ["mp", "r"]
case("pointers and lookups between cells, rows, nodes and entities",
     with_tree_and_map({"op": "point", "id": "q", "from": T, "to": M}, {"op": "point", "id": "q", "to": ["pool", 3]}, {"op": "lookup", "path": [["sched"], T, M, ["pool", 3]]}), None)
for what, ref in (("cell", ["pool", 24]), ("row", ["mp", "zz"]), ("node", ["tr", "zz"]), ("entity", ["ghost"])):
    case("a pointer to a %s that does not exist" % what, with_tree_and_map({"op": "point", "id": "q", "from": T, "to": ref}), "pointer q: to names no cell")
    case("a lookup through a %s that does not exist" % what, with_tree_and_map({"op": "lookup", "path": [T, ref]}), "lookup goes through")
case("a new pointer needs both ends", then({"op": "point", "id": "q", "from": ["pool", 1]}), "pointer q: to names no cell")
case("taking off a pointer that is not there", then({"op": "point", "id": "q", "off": True}), "pointer q is not there")
case("a node cannot go while a pointer is on it", with_tree_and_map({"op": "point", "id": "q", "from": M, "to": T}, {"op": "unnode", "ent": "tr", "id": "n1"}), "pointer q still points at node n1")
case("a lookup of one place", then({"op": "lookup", "path": [["pool", 1]]}), "at least two places")

# counter
case("a transfer of more than there is", then({"op": "transfer", "from": "own", "to": "free", "n": 1}), "transfer of 1 from own, which only has 0")
case("a transfer follows what count did before it", then({"op": "count", "ent": "own", "set": 3}, {"op": "transfer", "from": "own", "to": "free", "n": 3}), None)
case("a transfer to something that is not a counter", then({"op": "transfer", "from": "free", "to": "pool", "n": 1}), "from one counter to another")
case("count takes by or set, not both", then({"op": "count", "ent": "own", "by": 1, "set": 2}), "either by or set")
case("count on something that is not a counter", then({"op": "count", "ent": "pool", "by": 1}), "count needs ent to be counter")
case("an item cannot sit in a counter", then({"op": "move", "item": "B", "to": ["own"]}), "items cannot sit in a counter")

# stack
case("popping from the top, one after another", then({"op": "gone", "item": "r3"}, {"op": "move", "item": "r2", "to": ["sched"]}), None)
case("moving an item out of the middle of a stack", then({"op": "move", "item": "r2", "to": ["sched"]}), "r2 is not on top of stack rows (top is r3)")
case("dropping an item from the middle of a stack", then({"op": "gone", "item": "r1"}), "r1 is not on top of stack rows")
case("a stack has no front to push to", then({"op": "move", "item": "B", "to": ["rows"], "front": True}), "front does not apply to a stack")

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
