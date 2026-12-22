#!/usr/bin/env python3
"""时间线、关卡、版本和 counter 的 cas 的契约：关卡过不过、cas 成不成、版本能不能丢由重放按规矩算出来；不合规矩的操作报 ERROR。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox-time.json").read_text(encoding="utf-8"))
results = []


def check(name, ok, detail=""):
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def errors(spec):
    R = build_zoom.Report()
    build_zoom.validate(spec, R)
    build_zoom.validate_scene(spec, R)
    return R.err


def lab(*ops, **fields):
    """The demo scene, then one of every tool nobody has touched yet, then these ops as one more step. `fields`: entity id -> fields to change."""
    v = copy.deepcopy(GOOD)
    sc = v["scene"]
    box = lambda i, typ, x, w, h, **k: dict({"id": i, "type": typ, "title": i, "x": x, "y": 800, "w": w, "h": h}, **k)
    extra = [box("tl", "timeline", 0, 560, 160, lanes=[{"id": i, "label": i} for i in ("p", "q", "r")], cols=6),
             box("half", "timeline", 600, 560, 120, lanes=[{"id": i, "label": i} for i in ("p", "q")], cols=4, split=2),
             box("one", "gate", 1200, 260, 100, rules=[{"id": "r", "a": "x", "cmp": "<", "b": "y"}]),
             box("two", "gate", 1500, 260, 120, rules=[{"id": "m", "a": "x", "cmp": "<", "b": "y"}, {"id": "n", "a": "x", "cmp": "==", "b": "y"}]),
             box("poll", "gate", 1800, 260, 110, votes={"of": 5, "need": 3}),
             box("ver", "version", 2100, 380, 130, versions=[{"id": "v0", "label": "0"}, {"id": "v1", "label": "1"}], current="v1"),
             box("num", "counter", 2500, 190, 104, value=5), box("ev", "bell", 2700, 170, 96, kind="event"), box("mx", "lock", 2900, 170, 96),
             box("ext", "external", 3100, 150, 120)]
    for e in extra:
        for k, val in fields.get(e["id"], {}).items():
            e.pop(k, None) if val is None else e.update({k: val})
    sc["entities"] += extra
    sc["items"].update({k: {"label": k} for k in ("a", "b", "c", "d", "e", "f", "ghost")})
    sc["steps"].append({"text": "t", "focus": ["tl"], "beats": [[{"op": "spawn", "item": i, "at": ["ext"]} for i in "abcdef"], list(ops)]})
    return v


def refused(name, ops, expect, **fields):
    E = errors(lab(*ops, **fields))
    check(name, any(expect in e for e in E), E[:3])


def rule(name, ops, look, want, **fields):
    """The ops are fine, and afterwards look(state) == want."""
    v = lab(*ops, **fields)
    E = errors(v)
    got = look(build_zoom.replay_scene(v["scene"], build_zoom.Report()))
    check(name, not E and got == want, (E[:3], got))


def O(op, ent, **k):
    return dict({"op": op, "ent": ent}, **k)


check("the whole scene replays with no errors", not errors(GOOD), errors(GOOD)[:3])
check("the scene source is the scene in the fixture", json.loads((ROOT / "scenes/toolbox-time.json").read_text(encoding="utf-8")) == GOOD["scene"])
check("the untouched lab has no errors", not errors(lab()), errors(lab())[:3])


def after(n):
    return build_zoom.replay_scene(GOOD["scene"], build_zoom.Report(), n)["ent"]


check("the demo: the gate lets A in, keeps C out, then lets C in", [after(n)["gate"]["verdict"] for n in (1, 11, 15)] == ["open", "shut", "open"])
# the balance in the gate is what the pool has left at that moment
free, bad = 32, []
for i, st in enumerate(GOOD["scene"]["steps"]):
    for o in [o for b in st["beats"] for o in b]:
        if o["op"] == "check" and o["b"] != free:
            bad.append((i + 1, o["b"], free))
        if o["op"] == "segs":
            free = 32 - sum(n for _, n in o["segs"])
check("the demo: the balance in the gate is what the pool has left", not bad, bad)

# ---- timeline
F = lambda i, col, lane="p", **k: O("fill", "tl", id=i, lane=lane, col=col, label=i, **k)
span = lambda ent: lambda s: {i: (b["lane"],) + b["span"] for i, b in s["ent"][ent]["blocks"].items()}
rule("fill: one column, or from one to another, both included", [F("x", 1), F("y", 2, to=4)], span("tl"), {"x": ("p", 0, 1), "y": ("p", 1, 4)})
rule("fill: the same id again changes only what it names", [F("x", 1, who="a"), O("fill", "tl", id="x", to=3)], lambda s: (span("tl")(s), s["ent"]["tl"]["blocks"]["x"]["label"]), ({"x": ("p", 0, 3)}, "x"))
rule("fill: side by side, and the same columns on another lane", [F("x", 1), F("y", 2), F("z", 1, "q")], lambda s: len(s["ent"]["tl"]["blocks"]), 3)
rule("split: two things one after the other inside a column", [O("fill", "half", id="x", lane="p", col=[2, 1], label="x"), O("fill", "half", id="y", lane="p", col=[2, 2], to=[3, 1], label="y")],
     span("half"), {"x": ("p", 2, 3), "y": ("p", 3, 5)})
rule("split: a bare column is the whole column", [O("fill", "half", id="x", lane="p", col=2, label="x")], span("half"), {"x": ("p", 2, 4)})
rule("unfill takes it off, and the place is free again", [F("x", 1), O("unfill", "tl", id="x"), F("y", 1)], span("tl"), {"y": ("p", 0, 1)})
rule("now moves forward", [O("now", "tl", col=2), O("now", "tl", col=5)], lambda s: s["ent"]["tl"]["now"], 5)
M = lambda a, b, **k: O("msg", "tl", id="m", **dict({"from": a, "to": b}, **k))
rule("msg: within a column, or to a later one", [M(["p", 1], ["q", 1]), O("msg", "tl", id="m", to=["r", 3], lost=True)], lambda s: (s["ent"]["tl"]["msgs"]["m"]["to"], s["ent"]["tl"]["msgs"]["m"]["lost"]), (["r", 3], True))
rule("msg: off takes it away", [M(["p", 1], ["q", 1]), O("msg", "tl", id="m", off=True)], lambda s: s["ent"]["tl"]["msgs"], {})
refused("fill on a lane that is not there", [F("x", 1, "z")], "tl has no lane z")
refused("fill outside the columns", [F("x", 7)], "is outside the 6 columns")
refused("fill that ends outside the columns", [F("x", 5, to=7)], "is outside the 6 columns")
refused("columns count from 1", [F("x", 0)], "is outside the 6 columns")
refused("a part of a column that is not split", [F("x", [1, 2])], "is outside the 6 columns")
refused("to before col", [F("x", 3, to=2)], "to 2 is before col 3")
refused("two blocks overlap on a lane", [F("x", 1, to=3), F("y", 3)], "fill y overlaps x on lane p")
refused("a block grows into its neighbour", [F("x", 1), F("y", 2), O("fill", "tl", id="x", to=2)], "fill x overlaps y")
refused("two blocks overlap in half a column", [O("fill", "half", id="x", lane="p", col=2, label="x"), O("fill", "half", id="y", lane="p", col=[2, 2], label="y")], "fill y overlaps x")
refused("a block needs a label", [O("fill", "tl", id="x", lane="p", col=1)], "fill x needs a label")
refused("fill by nobody", [F("x", 1, who="ghost")], "fill needs who")
refused("unfill what is not there", [O("unfill", "tl", id="x")], "has no block x")
refused("now goes back", [O("now", "tl", col=3), O("now", "tl", col=2)], "now only moves forward")
refused("now outside the columns", [O("now", "tl", col=7)], "is outside the 6 columns")
refused("msg back in time", [M(["p", 3], ["q", 2])], "arrives before it is sent")
refused("msg back in time inside a column", [O("msg", "half", id="m", **{"from": ["p", [2, 2]], "to": ["q", [2, 1]]})], "arrives before it is sent")
refused("msg on one lane", [M(["p", 1], ["p", 2])], "starts and ends on the same lane p")
refused("msg to a lane that is not there", [M(["p", 1], ["z", 2])], "with a lane of tl")
refused("msg outside the columns", [M(["p", 1], ["q", 9])], "is outside the 6 columns")
refused("msg off that is not on", [O("msg", "tl", id="m", off=True)], "msg m is not on tl")
refused("a timeline needs lanes", [], "timeline needs lanes", tl={"lanes": []})
refused("a timeline needs cols", [], "must be a whole number >= 1", tl={"cols": None})
refused("colLabels for every column", [], "colLabels has 2 labels for 6", tl={"colLabels": ["1", "2"]})

# ---- gate
C = lambda ent="one", **k: O("check", ent, **k)
verdict = lambda i: lambda s: s["ent"][i]["verdict"]
TABLE = {"<": (True, False, False), "<=": (True, True, False), "==": (False, True, False), "!=": (True, False, True), ">=": (False, True, True), ">": (False, False, True)}
for cmp_, want in TABLE.items():
    got = []
    for a in (1, 2, 3):
        v = lab(C(rule="r", a=a, b=2), one={"rules": [{"id": "r", "a": "x", "cmp": cmp_, "b": "y"}]})
        s = build_zoom.replay_scene(v["scene"], build_zoom.Report())["ent"]["one"]
        got.append((s["res"]["r"]["ok"], s["verdict"]))
    check("gate: 1, 2, 3 %s 2" % cmp_, got == [(w, "open" if w else "shut") for w in want], got)
rule("gate: with one rule, rule can be left out; expect agrees", [C(a=1, b=2, expect=True)], verdict("one"), "open")
rule("gate: texts can be compared for equality", [C("two", rule="n", a="abc", b="abc", expect=True)], lambda s: s["ent"]["two"]["res"]["n"]["ok"], True)
rule("gate: not every rule checked yet", [C("two", rule="m", a=1, b=2)], verdict("two"), "wait")
rule("gate: every rule passes", [C("two", rule="m", a=1, b=2), C("two", rule="n", a=1, b=1)], verdict("two"), "open")
rule("gate: one that fails shuts it, whatever the others say", [C("two", rule="m", a=3, b=2)], verdict("two"), "shut")
rule("gate: checking again replaces the numbers", [C(a=3, b=2), C(a=1, b=2)], verdict("one"), "open")
rule("gate: reset clears it", [C(a=3, b=2), O("reset", "one")], lambda s: (s["ent"]["one"]["res"], s["ent"]["one"]["verdict"]), ({}, "wait"))
refused("gate: expect that the numbers contradict", [C(a=3, b=2, expect=True)], "3 < 2 is False, and the scene expects True")
refused("gate: expect a failure that passes", [C(a=1, b=2, expect=False)], "1 < 2 is True, and the scene expects False")
refused("gate: < needs numbers", [C(a="1", b=2)], "both sides of < must be numbers")
refused("gate: several rules, and none named", [C("two", a=1, b=2)], "needs rule")
refused("gate: a rule that is not there", [C(rule="z", a=1, b=2)], "has no rule z")
refused("gate: a comparison nobody knows", [], "cmp must be one of", one={"rules": [{"id": "r", "a": "x", "cmp": "=<", "b": "y"}]})
refused("gate: neither rules nor votes", [], "either rules or votes", one={"rules": None})
refused("gate: both rules and votes", [], "either rules or votes", one={"votes": {"of": 3, "need": 2}})
V = lambda *who, **k: [O("vote", "poll", who=w, yes=k.get("yes", True)) for w in who]
rule("votes: still counting", V("a", "b") + V("c", "d", yes=False), verdict("poll"), "wait")
rule("votes: enough", V("a", "b", "c"), verdict("poll"), "open")
rule("votes: can no longer be enough", V("a") + V("b", "c", "d", yes=False), verdict("poll"), "shut")
rule("votes: reset, and everybody can vote again", V("a", "b", "c") + [O("reset", "poll")] + V("a"), lambda s: (len(s["ent"]["poll"]["votes"]), s["ent"]["poll"]["verdict"]), (1, "wait"))
refused("votes: twice by the same one", V("a", "a"), "a already voted on poll")
refused("votes: more than there are", V("a", "b", "c", "d", "e", "f"), "all 5 votes on poll are in")
refused("votes: by nobody", V("ghost"), "vote needs who")
refused("votes: yes is true or false", [O("vote", "poll", who="a")], "yes: true or false")
refused("vote on a gate with rules", [O("vote", "one", who="a", yes=True)], "vote needs a gate with votes")
refused("check on a gate that counts votes", [C("poll", a=1, b=2)], "check needs a gate with rules")
refused("votes: need more than there are", [], "1 <= need <= of", poll={"votes": {"of": 3, "need": 4}})
rule("reset still works on an event", [O("ring", "ev"), O("reset", "ev")], lambda s: s["ent"]["ev"]["rung"], False)
refused("reset on anything else", [O("reset", "mx")], "reset needs ent to be bell or gate")

# ---- version
fork = O("fork", "ver", id="v2", label="2", **{"from": "v1"})
swap = lambda to: O("swap", "ver", to=to)
pin, unpin = [lambda i, who="a", op=op: O(op, "ver", id=i, who=who) for op in ("pin", "unpin")]
drop = lambda i: O("drop", "ver", id=i)
edit = lambda i, **k: O("edit", "ver", id=i, **k)
state = lambda s: {i: v["s"] for i, v in s["ent"]["ver"]["vs"].items()}
rule("version: at the start one is current, the others are old", [], state, {"v0": "old", "v1": "cur"})
rule("version: fork leaves the current one alone", [fork], state, {"v0": "old", "v1": "cur", "v2": "new"})
rule("version: one that is being built can be edited", [fork, edit("v2", label="2b"), edit("v2", note="n")], lambda s: (s["ent"]["ver"]["vs"]["v2"]["label"], s["ent"]["ver"]["vs"]["v2"]["note"]), ("2b", "n"))
rule("version: swap makes the new one current and the other old", [fork, swap("v2")], state, {"v0": "old", "v1": "old", "v2": "cur"})
rule("version: an old one nobody looks at can go", [fork, swap("v2"), drop("v1")], state, {"v0": "old", "v2": "cur"})
rule("version: it can go once the pin is off", [pin("v1"), fork, swap("v2"), unpin("v1"), drop("v1")], state, {"v0": "old", "v2": "cur"})
rule("version: one can look at two versions", [pin("v0"), pin("v1")], lambda s: len(s["ent"]["ver"]["pins"]), 2)
refused("version: edit the current one", [edit("v1", label="x")], "version v1 is current and does not change")
refused("version: edit one that was current", [fork, swap("v2"), edit("v1", label="x")], "version v1 has been current and does not change")
refused("version: drop the current one", [drop("v1")], "version v1 is current")
refused("version: drop one somebody looks at", [pin("v1"), pin("v1", "b"), fork, swap("v2"), unpin("v1"), drop("v1")], "version v1 is still pinned by b")
refused("version: fork an id that exists", [fork, fork], "already has a version v2")
refused("version: fork from nothing", [O("fork", "ver", id="v2", label="2", **{"from": "v9"})], "has no version v9")
refused("version: swap to nothing", [swap("v9")], "has no version v9")
refused("version: pin twice", [pin("v1"), pin("v1")], "a already pins v1")
refused("version: unpin without a pin", [unpin("v1")], "a does not pin v1")
refused("version: pin by nobody", [pin("v1", "ghost")], "pin needs who")
refused("version: an item goes while it still pins", [pin("v1"), {"op": "gone", "item": "a"}], "a is gone while it still holds or waits for ver")
refused("version: current must be one of them", [], "current must name one of the versions", ver={"current": "v9"})

# ---- cas
cas = lambda **k: O("cas", "num", **k)
num = lambda s: s["counts"]["num"]
rule("cas: what it saw is still there, so it goes in", [cas(expect=5, set=6, ok=True)], num, 6)
rule("cas: somebody was faster, so nothing changes", [O("count", "num", by=2), cas(expect=5, set=6, ok=False)], num, 7)
refused("cas: said to succeed, and fails", [cas(expect=4, set=6, ok=True)], "expecting 4 fails, and the scene says ok: True")
refused("cas: said to fail, and succeeds", [cas(expect=5, set=6, ok=False)], "expecting 5 succeeds, and the scene says ok: False")
refused("cas: needs both numbers", [cas(expect=5)], "cas needs expect and set")
refused("cas: on a counter only", [O("cas", "one", expect=1, set=2)], "cas needs ent to be counter")

# ---- all of them
for typ, ent in (("timeline", "tl"), ("gate", "one"), ("version", "ver")):
    refused("an item cannot sit in a " + typ, [{"op": "move", "item": "a", "to": [ent]}], "items cannot sit in a " + typ)
    refused("a %s too small to read" % typ, [], "needs at least", **{ent: {"h": 60}})
refused("an op on the wrong tool", [O("now", "one", col=1)], "now needs ent to be timeline")
refused("an op without ent", [{"op": "now", "col": 1}], "now needs ent")

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
