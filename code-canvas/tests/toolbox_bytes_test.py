#!/usr/bin/env python3
"""环、日志、记录、调用栈的契约：写到哪一格、记录落在哪个偏移、在哪里切开、哪一帧在跑，由重放按规矩算出来；不合规矩的操作报 ERROR。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox-bytes.json").read_text(encoding="utf-8"))
results = []


def check(name, ok, detail=""):
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def errors(spec):
    R = build_zoom.Report()
    build_zoom.validate(spec, R)
    build_zoom.validate_scene(spec, R)
    return R.err


FIELDS = [{"id": "crc", "label": "crc", "size": 4}, {"id": "len", "label": "len", "size": 2},
          {"id": "data", "label": "data", "size": 10, "fields": [{"id": "k", "label": "key", "size": 4}, {"id": "v", "label": "value", "size": 6}]}, {"id": "end", "label": "end", "size": 1}]


def lab(*ops, **fields):
    """The demo scene, then one of every tool nobody has touched yet, then these ops as one more step. `fields`: entity id -> fields to change."""
    v = copy.deepcopy(GOOD)
    sc = v["scene"]
    box = lambda i, typ, x, w, h, **k: dict({"id": i, "type": typ, "title": i, "x": x, "y": 800, "w": w, "h": h}, **k)
    cur = lambda side="t": [{"id": "c", "label": "c", "at": 0, "side": side}]
    extra = [box("er", "ring", 0, 260, 300, slots=4), box("ov", "ring", 300, 260, 300, slots=4, full="overwrite"),
             box("wh", "ring", 600, 320, 340, slots=12, cursors=cur()),
             box("sp", "log", 1000, 500, 200, range=[0, 100], blockSize=16, cursors=cur()), box("pa", "log", 1600, 500, 200, range=[0, 100], blockSize=16, onFull="pad", cursors=cur()),
             box("pl", "log", 2200, 500, 200, range=[0, 100]), box("ax", "log", 2800, 235, 150, range=[0, 100], cursors=cur()),
             box("re", "record", 3100, 500, 300, fields=copy.deepcopy(FIELDS), cursors=cur()),
             box("st", "callstack", 3700, 300, 240, frames=[{"id": "a", "fn": "a()", "vars": {"n": 1}}, {"id": "b", "fn": "b()"}]), box("e0", "callstack", 4100, 300, 240),
             box("num", "counter", 4500, 190, 104), box("ext", "external", 4800, 150, 120), box("th", "thread", 5000, 200, 135)]
    for e in extra:
        for k, val in fields.get(e["id"], {}).items():
            e.pop(k, None) if val is None else e.update({k: val})
    if "pl" not in fields and not any(o.get("ent") == "pl" for o in ops):   # a log with nothing appended to it and no cursors is nothing
        extra = [e for e in extra if e["id"] != "pl"]
    sc["entities"] += extra
    sc["items"]["it"] = {"label": "it"}
    sc["steps"].append({"text": "t", "focus": ["er"], "beats": [[{"op": "spawn", "item": "it", "at": ["ext"]}], list(ops)]})
    return v


def refused(name, ops, expect, **fields):
    E = errors(lab(*ops, **fields))
    check(name, any(expect in e for e in E), E[:3])


def rule(name, ops, look, want, **fields):
    """The ops are fine, and afterwards look(state of the entities) == want."""
    v = lab(*ops, **fields)
    E = errors(v)
    got = look(build_zoom.replay_scene(v["scene"], build_zoom.Report())["ent"])
    check(name, not E and got == want, (E[:3], got))


def O(op, ent, **k):
    return dict({"op": op, "ent": ent}, **k)


check("the whole scene replays with no errors", not errors(GOOD), errors(GOOD)[:3])
check("the scene source is the scene in the fixture", json.loads((ROOT / "scenes/toolbox-bytes.json").read_text(encoding="utf-8")) == GOOD["scene"])
check("the untouched lab has no errors", not errors(lab()), errors(lab())[:3])
last = build_zoom.replay_scene(GOOD["scene"], build_zoom.Report())["ent"]
rec = next(e for e in GOOD["scene"]["entities"] if e["id"] == "rec")
size = {o["id"]: o["size"] for o in build_zoom.scene_ops(GOOD["scene"]) if o["op"] == "append"}
check("the demo: the record's fields add up to what is appended for m1", sum(f["size"] for f in rec["fields"]) == size["m1"] == 35, size)
check("the demo: length says how long the payload is, and the texts are as long as their fields",
      (last["rec"]["vals"]["len"], len(last["rec"]["vals"]["data.k"]), len(last["rec"]["vals"]["data.v"]), len(last["rec"]["vals"]["crc"])) == ("28", 8, 20, 8), last["rec"]["vals"])

# ---- ring as a buffer
enq = lambda ent, *vs: [O("enq", ent, v=v) for v in vs]
deq = lambda ent, n=1, **k: [O("deq", ent, **k) for _ in range(n)]
vals = lambda s, ent: [q and q["v"] for q in s[ent]["slots"]]
buf = lambda ent: lambda s: (vals(s, ent), s[ent]["r"], s[ent]["w"], s[ent]["len"])
N = None
rule("ring: writes go into one slot after the other", enq("er", "a", "b"), buf("er"), (["a", "b", N, N], 0, 2, 2))
rule("ring: reading takes the oldest", enq("er", "a", "b") + deq("er", expect="a"), buf("er"), ([N, "b", N, N], 1, 2, 1))
rule("ring: the write position goes round the end", enq("er", "a", "b", "c") + deq("er", 2) + enq("er", "d", "e"), buf("er"), (["e", N, "c", "d"], 2, 1, 3))
rule("ring: so does the read position", enq("er", "a", "b", "c", "d") + deq("er", 4) + enq("er", "e") + deq("er", expect="e"), buf("er"), ([N] * 4, 1, 1, 0))
rule("ring: full: both positions in one place, and four in it", enq("er", *"abcd"), buf("er"), (list("abcd"), 0, 0, 4))
rule("ring: empty: both positions in one place, and none in it", enq("er", *"abcd") + deq("er", 4), buf("er"), ([N] * 4, 0, 0, 0))
rule("ring: overwrite: the oldest goes, and reading moves on", enq("ov", *"abcde"), buf("ov"), (["e", "b", "c", "d"], 1, 1, 4))
rule("ring: overwrite: the next one read is the oldest that is left", enq("ov", *"abcdef") + deq("ov", expect="c"), buf("ov"), (["e", "f", N, "d"], 3, 2, 3))
rule("ring: overwrite: once round and more", enq("ov", *"abcdefghi"), buf("ov"), (["i", "f", "g", "h"], 1, 1, 4))
rule("ring: not full: overwrite changes nothing", enq("ov", "a", "b"), buf("ov"), (["a", "b", N, N], 0, 2, 2))
rule("ring: who wrote it: a thread or an item", [O("enq", "er", v="a", who="th"), O("enq", "er", v="b", who="it")], lambda s: [q and q["who"] for q in s["er"]["slots"]], ["th", "it", N, N])
refused("ring: enq when full", enq("er", *"abcde"), "er is full (4 / 4)")
refused("ring: deq when empty", deq("er"), "er is empty")
refused("ring: deq once too often", enq("ov", "a") + deq("ov", 2), "ov is empty")
refused("ring: something else comes out", enq("er", "a", "b") + deq("er", expect="b"), "a comes out of er, and the scene expects b")
refused("ring: enq needs v", [O("enq", "er")], "enq needs v")
refused("ring: who has to exist", [O("enq", "er", v="a", who="zz")], "enq needs who")
refused("ring: needs slots", [], "needs slots", er={"slots": None})
refused("ring: full is error or overwrite", [], "full must be error or overwrite", er={"full": "drop"})
refused("ring: too small to read", [], "er is too small for a ring", er={"h": 150})

# ---- things on a ring
place = lambda i, at, kind="key", **k: O("place", "wh", id=i, at=at, label=i, kind=kind, **k)
nodes = [place("n1", 2, "node"), place("n2", 7, "node"), place("k", 4)]
find = lambda at, **k: O("find", "wh", **dict({"from": at}, **k))
hit = lambda s: s["wh"]["found"] and (s["wh"]["found"]["from"], s["wh"]["found"]["at"], s["wh"]["found"]["id"])
rule("ring: place, kind is key when not said", [O("place", "wh", id="t", at=3, label="任务")], lambda s: s["wh"]["places"], [{"id": "t", "at": 3, "label": "任务", "kind": "key"}])
rule("ring: several at one position", [place("a", 3), place("b", 3), place("c", 3)], lambda s: [p["at"] for p in s["wh"]["places"]], [3, 3, 3])
rule("ring: unplace", nodes + [O("unplace", "wh", id="n1")], lambda s: [p["id"] for p in s["wh"]["places"]], ["n2", "k"])
rule("ring: find: clockwise to the first node, over the keys", nodes + [find(3, expect="n2")], hit, (3, 7, "n2"))
rule("ring: find goes round the end", nodes + [find(8, expect="n1")], hit, (8, 2, "n1"))
rule("ring: find from where a node stands: that one", nodes + [find(7, expect="n2")], hit, (7, 7, "n2"))
rule("ring: find: only one node: always that one", [place("n", 5, "node"), find(6)], hit, (6, 5, "n"))
rule("ring: find: two nodes at one position: who came first", [place("n", 5, "node"), place("m", 5, "node"), find(1)], hit, (1, 5, "n"))
rule("ring: a node is gone: its keys go to the next one", nodes + [O("unplace", "wh", id="n2"), find(3, expect="n1")], hit, (3, 2, "n1"))
for name, op in (("place", place("z", 9)), ("unplace", O("unplace", "wh", id="k")), ("enq", O("enq", "wh", v="1")), ("find off", O("find", "wh", off=True))):
    rule("ring: %s clears the way" % name, nodes + [find(3), op], hit, None)
rule("ring: deq clears the way", nodes + [O("enq", "wh", v="1"), find(3), O("deq", "wh")], hit, None)
rule("ring: the way stays while others work, and while a hand turns", nodes + [find(3), O("cursor", "wh", id="c", at=9)] + enq("er", "a"), hit, (3, 7, "n2"))
rule("ring: a cursor goes anywhere on it", [O("cursor", "wh", id="c", at=11), O("cursor", "wh", id="c", at=1)], lambda s: s["wh"]["cur"], {"c": 1})
refused("ring: find without a node", [place("k", 4), find(3)], "there is no node on wh")
refused("ring: another node than expected", nodes + [find(3, expect="n1")], "the first node is n2, and the scene expects n1")
refused("ring: find from nowhere", nodes + [find(12)], "wh has no position 12")
refused("ring: place outside", [place("a", 12)], "wh has no position 12")
refused("ring: place an id that is there", [place("a", 1), place("a", 2)], "wh already has a")
refused("ring: kind is node or key", [place("a", 1, "server")], "kind must be node or key")
refused("ring: place needs a label", [O("place", "wh", id="a", at=1)], "place needs an id (a text) and a label")
refused("ring: unplace what is not there", [O("unplace", "wh", id="z")], "wh has no z")
refused("ring: more tags than there is room for", [place("t%d" % i, 3) for i in range(30)], "wh is too small for a ring of 12")
refused("ring: a cursor outside", [O("cursor", "wh", id="c", at=12)], "cannot go to 12")
refused("ring: an unknown cursor", [O("cursor", "wh", id="z", at=1)], "unknown cursor z")
refused("ring: a cursor starts outside", [], "cursor c needs an id and an at inside the ring", wh={"cursors": [{"id": "c", "at": 40}]})
refused("ring: no spans on it", [O("span", "wh", id="s", **{"from": 0, "to": 1})], "span needs ent to be array or log or record")

# ---- log
app = lambda ent, i, n, **k: O("append", ent, id=i, size=n, **k)
segs = lambda ent: lambda s: {r["id"]: r["segs"] for r in s[ent]["recs"]}
rule("log: one after the other", [app("pl", "a", 10), app("pl", "b", 5), app("pl", "c", 7)], lambda s: (segs("pl")(s), s["pl"]["end"]), ({"a": [[0, 10]], "b": [[10, 15]], "c": [[15, 22]]}, 22))
rule("log: it starts where its axis starts", [app("pl", "a", 10)], segs("pl"), {"a": [[40, 50]]}, pl={"range": [40, 100]})
rule("split: what fits is not cut", [app("sp", "a", 10)], segs("sp"), {"a": [[0, 10]]})
rule("split: fill the block, go on in the next", [app("sp", "a", 10), app("sp", "b", 9)], segs("sp"), {"a": [[0, 10]], "b": [[10, 16], [16, 19]]})
rule("split: over more than two blocks", [app("sp", "a", 10), app("sp", "b", 40)], segs("sp"), {"a": [[0, 10]], "b": [[10, 16], [16, 32], [32, 48], [48, 50]]})
rule("split: exactly full: no empty piece, and the next starts a block", [app("sp", "a", 10), app("sp", "b", 6), app("sp", "c", 1)], segs("sp"), {"a": [[0, 10]], "b": [[10, 16]], "c": [[16, 17]]})
rule("split: ends exactly at the end of the next block", [app("sp", "a", 10), app("sp", "b", 22)], segs("sp"), {"a": [[0, 10]], "b": [[10, 16], [16, 32]]})
rule("split: exactly to the end of the axis", [app("sp", "a", 100)], lambda s: s["sp"]["end"], 100)
rule("split: blocks count from 0, wherever the axis starts", [app("sp", "a", 10)], segs("sp"), {"a": [[40, 48], [48, 50]]}, sp={"range": [40, 100], "cursors": [{"id": "c", "label": "c", "at": 40}]})
pads = lambda s: (segs("pa")(s), s["pa"]["pads"], s["pa"]["end"])
rule("pad: what does not fit starts in the next block", [app("pa", "a", 10), app("pa", "b", 9)], pads, ({"a": [[0, 10]], "b": [[16, 25]]}, [[10, 16]], 25))
rule("pad: what fits exactly needs none", [app("pa", "a", 10), app("pa", "b", 6), app("pa", "c", 16)], pads, ({"a": [[0, 10]], "b": [[10, 16]], "c": [[16, 32]]}, [], 32))
rule("pad: a whole block, after something", [app("pa", "a", 1), app("pa", "b", 16)], pads, ({"a": [[0, 1]], "b": [[16, 32]]}, [[1, 16]], 32))
three = [app("pl", "a", 10), app("pl", "b", 5), app("pl", "c", 7)]
left = lambda ent: lambda s: ([r["id"] for r in s[ent]["recs"]], s[ent]["start"], s[ent]["end"])
rule("truncate: to where a record starts", three + [O("truncate", "pl", to=10)], left("pl"), (["b", "c"], 10, 22))
rule("truncate: to the end: nothing is left, and it goes on from there", three + [O("truncate", "pl", to=22), app("pl", "d", 3)], lambda s: (left("pl")(s), segs("pl")(s)), ((["d"], 22, 25), {"d": [[22, 25]]}))
rule("truncate: padding goes with it", [app("pa", "a", 10), app("pa", "b", 9), O("cursor", "pa", id="c", at=16), O("truncate", "pa", to=16)], pads, ({"b": [[16, 25]]}, [], 25))
rule("truncate: a cursor may stand right there", [app("sp", "a", 10), app("sp", "b", 9), O("cursor", "sp", id="c", at=10), O("truncate", "sp", to=10)], left("sp"), (["b"], 10, 19))
refused("truncate: in the middle of a record", three + [O("truncate", "pl", to=12)], "12 is not where a record of pl starts, and not its end (22)")
refused("truncate: at a cut inside a record", [app("sp", "a", 20), O("cursor", "sp", id="c", at=20), O("truncate", "sp", to=16)], "16 is not where a record of sp starts")
refused("truncate: past the end", three + [O("truncate", "pl", to=30)], "30 is not where a record")
refused("truncate: a cursor still stands in it", [app("sp", "a", 10), app("sp", "b", 9), O("truncate", "sp", to=10)], "cursor c still stands at 0")
refused("truncate: twice the same place back", three + [O("truncate", "pl", to=10), O("truncate", "pl", to=0)], "0 is not where a record")
refused("log: past the end of the axis", [app("sp", "a", 90), app("sp", "b", 11)], "would end at 101, past the end of the axis (100); give sp a larger range")
refused("log: padding pushes it past the end", [app("pa", "x%d" % i, 9) for i in range(7)], "past the end of the axis")
refused("pad: larger than a block", [app("pa", "a", 17)], "a (17) is larger than a whole block of pa (16)")
refused("log: an id that is there", [app("pl", "a", 1), app("pl", "a", 1)], "pl already has a")
refused("log: a size is a whole number", [app("pl", "a", 0)], "a size (a whole number >= 1)")
refused("log: who has to exist", [app("pl", "a", 1, who="zz")], "append needs who")
rule("log: a cursor goes up to the end", [app("sp", "a", 10), O("cursor", "sp", id="c", at=10)], lambda s: s["sp"]["cur"]["c"], 10)
refused("log: a cursor past the end", [app("sp", "a", 10), O("cursor", "sp", id="c", at=11)], "cursor c cannot go to 11: sp holds 0 to 10")
refused("log: a cursor back into what is gone", [app("sp", "a", 10), O("cursor", "sp", id="c", at=10), O("truncate", "sp", to=10), O("cursor", "sp", id="c", at=5)], "sp holds 10 to 10")
rule("log: without any append a cursor goes where it likes", [O("cursor", "ax", id="c", at=70)], lambda s: s["ax"]["cur"]["c"], 70)
refused("log: with records a cursor starts at the beginning", [app("sp", "a", 10)], "its cursors start at 0", sp={"cursors": [{"id": "c", "label": "c", "at": 5}]})
refused("log: onFull is split or pad", [], "onFull is split or pad", sp={"onFull": "wrap"})
refused("log: onFull needs a blockSize", [], "onFull is split or pad, and needs a blockSize", pl={"onFull": "pad"})
refused("log: blockSize is a whole number", [], "blockSize must be a whole number", sp={"blockSize": 0})
refused("log: an axis alone needs cursors", [], "needs range and cursors", ax={"cursors": None})
refused("log: needs a range", [], "needs range and cursors", sp={"range": None})
refused("log: too low for its records", [], "sp: log needs at least", sp={"h": 120})

# ---- record
rec_vals = lambda s: s["re"]["vals"]
write = lambda f, v="1": O("write", "re", field=f, v=v)
span = lambda a, b: O("span", "re", id="s", **{"from": a, "to": b})
rule("record: write", [write("len", "35"), write("data.k", "ab")], rec_vals, {"len": "35", "data.k": "ab"})
rule("record: write again, and clear", [write("len"), write("len", "2"), write("crc"), write("crc", "")], rec_vals, {"len": "2"})
rule("record: a nested field keeps its value when folded", [O("zoom", "re", field="data"), write("data.v", "x"), O("zoom", "re", off=True)], lambda s: (rec_vals(s), s["re"]["open"]), ({"data.v": "x"}, None))
rule("record: zoom", [O("zoom", "re", field="data")], lambda s: s["re"]["open"], "data")
rule("record: cursors and spans go by offset, up to the total", [O("cursor", "re", id="c", at=17), span(4, 6), span(0, 17)], lambda s: s["re"]["cur"]["c"], 17)
refused("record: a cursor past the total: the sizes are added up", [O("cursor", "re", id="c", at=18)], "cannot go to 18")
refused("record: a span past the total", [span(4, 18)], "is outside re")
refused("record: write what is not there", [write("zz")], "re has no field zz")
refused("record: write a nested one that is not there", [write("data.zz")], "re has no field data.zz")
refused("record: a nested field goes by its whole name", [write("k")], "re has no field k")
refused("record: write needs v", [O("write", "re", field="len")], "write needs v")
refused("record: zoom into a field without fields", [O("zoom", "re", field="len")], "no field len with fields inside")
refused("record: zoom into nothing", [O("zoom", "re", field="zz")], "no field zz with fields inside")


def bad_fields(change):
    F = copy.deepcopy(FIELDS)
    change(F)
    return {"fields": F}


refused("record: nested sizes do not add up", [], "the fields of data add up to 11, and its size is 10", re=bad_fields(lambda F: F[2]["fields"][0].update(size=5)))
refused("record: two fields with one id", [], "have the same id", re=bad_fields(lambda F: F[1].update(id="crc")))
refused("record: two nested fields with one id", [], "two fields of data have the same id", re=bad_fields(lambda F: F[2]["fields"][1].update(id="k")))
for v in (0, -1, 1.5, "4", None):
    refused("record: size %r" % (v,), [], "size must be a whole number", re=bad_fields(lambda F: F[0].update(size=v)))
refused("record: one level deep only", [], "nest one level deep", re=bad_fields(lambda F: F[2]["fields"][0].update(fields=[{"id": "q", "label": "q", "size": 4}])))
refused("record: needs fields", [], "must be a list of fields", re={"fields": []})
refused("record: too narrow for its fields", [], "is too narrow for the 4 fields", re={"w": 150})
refused("record: too low to unfold", [O("zoom", "re", field="data")], "record needs h >=", re={"h": 160})

# ---- call stack
call = lambda i, **k: O("call", "st", id=i, fn=i + "()", **({"vars": k} if k else {}))
frames = lambda ent: lambda s: [(f["id"], f["vars"]) for f in s[ent]["frames"]]
ret = lambda **k: O("return", "st", **k)
A, B = ("a", {"n": 1}), ("b", {})
rule("stack: the first frame is at the bottom", [], frames("st"), [A, B])
rule("stack: call puts one on top", [call("c", x=1)], frames("st"), [A, B, ("c", {"x": 1})])
rule("stack: only the running one gets the local", [O("local", "st", k="n", v=5), call("c"), O("local", "st", k="n", v=6)], frames("st"), [A, ("b", {"n": 5}), ("c", {"n": 6})])
rule("stack: after a return it is the one below", [call("c"), ret(), O("local", "st", k="n", v=7)], frames("st"), [A, ("b", {"n": 7})])
rule("stack: return into", [ret(v="ok", into="n")], frames("st"), [("a", {"n": "ok"})])
rule("stack: return a value without into changes no variable", [ret(v="ok")], frames("st"), [A])
rule("stack: down to nothing", [ret(), ret(v=1)], frames("st"), [])
rule("stack: throw goes down to who catches it", [call("c"), call("d"), O("throw", "st", v="E", catch="a")], lambda s: (frames("st")(s), s["st"]["last"]), ([A], {"op": "throw", "v": "E", "catch": "a", "gone": ["d", "c", "b"]}))
rule("stack: throw to the one right below", [O("throw", "st", v="E", catch="a")], frames("st"), [A])
rule("stack: nobody catches: all gone", [call("c"), O("throw", "st", v="E")], lambda s: (frames("st")(s), s["st"]["last"]["catch"], s["st"]["last"]["gone"]), ([], None, ["c", "b", "a"]))
rule("stack: afterwards it can start again", [O("throw", "st", v="E"), call("c")], lambda s: (frames("st")(s), s["st"]["last"]), ([("c", {})], None))
rule("stack: an id is free again after its return", [ret(), call("b")], frames("st"), [A, B])
refused("stack: return from an empty one", [O("return", "e0")], "e0 is empty")
refused("stack: local on an empty one", [O("local", "e0", k="n", v=1)], "e0 is empty")
refused("stack: throw on an empty one", [O("throw", "e0", v="E")], "e0 is empty")
refused("stack: into needs a frame below", [ret(), ret(v=1, into="n")], "and a frame below that gets it")
refused("stack: into needs a value", [ret(into="n")], "return with into needs v")
refused("stack: caught by the running one", [O("throw", "st", v="E", catch="b")], "catch must name a frame of st below the running one, got b")
refused("stack: caught by nobody there", [O("throw", "st", v="E", catch="z")], "catch must name a frame of st below the running one, got z")
refused("stack: throw needs v", [O("throw", "st", catch="a")], "throw needs v")
refused("stack: call an id that is there", [call("a")], "st already has a frame a")
refused("stack: call needs fn", [O("call", "st", id="c")], "call needs an id (a text), fn")
refused("stack: local needs k and v", [O("local", "st", k="n")], "local needs k")
refused("stack: starts with one id twice", [], "two frames have the same id", st={"frames": [{"id": "a", "fn": "a"}] * 2})
refused("stack: frames need fn", [], "each with id, fn", st={"frames": [{"id": "a"}]})
refused("stack: too small to read", [], "needs at least 200 x 160", st={"h": 100})

# ---- all of them
for ent, el, pre, gone in (("pl", "a", three, O("truncate", "pl", to=10)), ("st", "b", [], ret()), ("re", "data.k", [O("zoom", "re", field="data")], O("zoom", "re", off=True))):
    to = {"op": "point", "id": "pt", "from": ["num"], "to": [ent, el]}
    rule("%s: a pointer and a lookup reach one of its elements" % ent, pre + [to, {"op": "lookup", "path": [["num"], [ent, el]]}, {"op": "point", "id": "pt", "off": True}, gone], lambda s: 1, 1)
    refused("%s: a pointer to what is not there" % ent, pre + [dict(to, to=[ent, "zz"])], "names no cell, row, node or entity")
    refused("%s: a lookup through what is not there" % ent, pre + [{"op": "lookup", "path": [["num"], [ent, "zz"]]}], "does not exist at this point")
    refused("%s: an element goes while a pointer is on it" % ent, pre + [to, gone], "pointer pt still points at %s in %s" % (el, ent))
rule("record: a pointer to a field that is always there", [{"op": "point", "id": "pt", "from": ["num"], "to": ["re", "len"]}], lambda s: 1, 1)
refused("record: a pointer into a field that is folded", [{"op": "point", "id": "pt", "from": ["num"], "to": ["re", "data.k"]}], "names no cell, row, node or entity")
for ent, typ in (("er", "ring"), ("sp", "log"), ("re", "record"), ("st", "callstack")):
    refused("an item cannot sit in a " + typ, [{"op": "move", "item": "it", "to": [ent]}], "items cannot sit in a " + typ)
for op, typ in build_zoom.BYTE_OPS.items():
    refused("%s on something else" % op, [O(op, "num")], "%s needs ent to be %s, and num is a counter" % (op, typ))
refused("an op without ent", [{"op": "enq", "v": 1}], "enq needs ent")

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
