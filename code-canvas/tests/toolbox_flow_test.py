#!/usr/bin/env python3
"""循环、流水线、分派、状态机的契约：下一站是哪、轮数加不加、归哪条支路、有没有这条转换，由重放按规矩算出来；不合规矩的操作报 ERROR。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox-flow.json").read_text(encoding="utf-8"))
results = []


def check(name, ok, detail=""):
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def errors(spec):
    R = build_zoom.Report()
    build_zoom.validate(spec, R)
    build_zoom.validate_scene(spec, R)
    return R.err


def named(ids, **more):
    return [dict({"id": i, "label": i}, **more.get(i, {})) for i in ids]


def ways(*L):
    return [{"from": a, "to": b, "on": on} for a, b, on in L]


def lab(*ops, **fields):
    """The demo scene, then one of every tool in several shapes, then these ops as one more step. `fields`: entity id -> fields to change (None: take it off)."""
    v = copy.deepcopy(GOOD)
    sc, at = v["scene"], [0]

    def box(i, typ, w, h, **k):
        at[0] += w + 50
        return dict({"id": i, "type": typ, "title": i, "x": at[0] - w - 50, "y": 900, "w": w, "h": h}, **k)
    extra = [box("lp", "loop", 320, 260, stations=named("abcd")), box("lt", "loop", 320, 260, stations=named("abc"), by="th"),
             box("pp", "pipeline", 700, 160, stages=named("abc")), box("on", "pipeline", 700, 160, stages=named("abc"), onion=True),
             box("ex", "pipeline", 700, 160, stages=named("abc"), exclusive=True), box("ox", "pipeline", 700, 160, stages=named("abc"), onion=True, exclusive=True),
             box("ma", "dispatch", 520, 260, by="match", key="k", branches=named("abc", a={"when": ["x", 7]}, b={"when": {"lo": 0, "hi": 100}}, c={"default": True})),
             box("nd", "dispatch", 520, 260, by="match", key="k", branches=named("ab", a={"when": ["x"]}, b={"when": ["x", "y"]})),
             box("ha", "dispatch", 520, 260, by="hash", key="k", branches=named("abc")), box("ro", "dispatch", 520, 260, by="round", branches=named("abc")),
             box("sm", "statemachine", 560, 240, start="a", final=["d"], states=named("abcd"), transitions=ways(("a", "b", "go"), ("a", "c", "far"), ("a", "c", "jump"), ("b", "a", "back"), ("b", "b", "again"), ("c", "d", "end"))),
             box("th", "thread", 200, 135), box("lk", "lock", 180, 100), box("be", "bell", 170, 100), box("ch", "channel", 260, 64, cap=2, **{"from": "ext", "to": "th"}),
             box("st", "stack", 120, 118), box("li", "list", 300, 130, nodes=named("n")), box("ext", "external", 150, 120)]
    for e in extra:
        for k, val in fields.get(e["id"], {}).items():
            e.pop(k, None) if val is None else e.update({k: val})
    sc["entities"] += extra
    for i in ("i1", "i2", "i3", "i4"):
        sc["items"][i] = {"label": i}
    sc["items"]["big"] = {"label": "big", "kind": "req"}
    sc["steps"].append({"text": "t", "focus": ["lp"], "beats": [[{"op": "spawn", "item": i, "at": ["ext"]} for i in ("i1", "i2", "i3", "i4", "big")], list(ops)]})
    return v


def refused(name, ops, expect, **fields):
    E = errors(lab(*ops, **fields))
    check(name, len(E) == 1 and expect in E[0] if ops else any(expect in e for e in E), E[:3])


def rule(name, ops, look, want, **fields):
    """The ops are fine, and afterwards look(state of the entities) == want."""
    v = lab(*ops, **fields)
    E = errors(v)
    got = None if E else look(build_zoom.replay_scene(v["scene"], build_zoom.Report())["ent"])
    check(name, not E and got == want, (E[:3], got))


def O(op, ent=None, **k):
    return dict({"op": op}, **(dict(k, ent=ent) if ent else k))


def adv(ent, n=1, item=None, **k):
    return [O("advance", ent, **dict({"item": item} if item else {}, **k)) for _ in range(n)]


def mv(i, *to):
    return O("move", item=i, to=list(to))


def loop(ent="lp"):
    return lambda s: (s[ent]["at"], s[ent]["round"], s[ent]["skipped"], s[ent]["stopped"])


def spot(ent, i=None):
    def look(s):
        p = s[ent]["inside"].get(i) if i else s[ent]["mark"]
        return p and (p["stage"], p["dir"])
    return look


check("the demo scene has no errors and no warnings", not errors(GOOD), errors(GOOD)[:3])
check("the scene of the fixture is scenes/toolbox-flow.json", GOOD["scene"] == json.loads((ROOT / "scenes/toolbox-flow.json").read_text(encoding="utf-8")))
check("the lab scene itself is fine", not errors(lab()), errors(lab())[:3])
end = build_zoom.replay_scene(GOOD["scene"], build_zoom.Report())["ent"]
check("the demo ends as its text says: 4 rounds, left; closed; two to the same branch; nobody left inside", end["el"]["round"] == 4 and end["el"]["stopped"] and end["conn"]["cur"] == "closed" and end["route"]["counts"] == {"biz": 2, "ping": 0, "bad": 0} and not end["mw"]["inside"], end)

# loop
rule("loop: nothing has started", [], loop(), (None, 0, [], False))
rule("loop: the first advance goes to the first station, round 1", adv("lp"), loop(), ("a", 1, [], False))
rule("loop: one station further", adv("lp", 3), loop(), ("c", 1, [], False))
rule("loop: from the last station to the first is a new round", adv("lp", 5), loop(), ("a", 2, [], False))
rule("loop: ahead: what lies between is skipped", adv("lp") + adv("lp", to="d"), loop(), ("d", 1, ["b", "c"], False))
rule("loop: skipped twice in one round", adv("lp", to="b") + adv("lp", to="d"), loop(), ("d", 1, ["a", "c"], False))
rule("loop: to the next one skips nothing", adv("lp") + adv("lp", to="b"), loop(), ("b", 1, [], False))
rule("loop: a new round forgets what was skipped", adv("lp") + adv("lp", to="d") + adv("lp"), loop(), ("a", 2, [], False))
rule("loop: back to the first (continue) is a new round", adv("lp", 2) + adv("lp", to="a"), loop(), ("a", 2, [], False))
rule("loop: to the station it is at is a whole round", adv("lp") + adv("lp", to="a"), loop(), ("a", 2, [], False))
rule("loop: back to one in the middle: the new round skips what lies before it", adv("lp", 3) + adv("lp", to="b"), loop(), ("b", 2, ["a"], False))
rule("loop: break", adv("lp", 2) + [O("break", "lp")], loop(), (None, 1, [], True))
rule("loop: expect is right", adv("lp", expect="a") + adv("lp", to="c", expect="c"), loop(), ("c", 1, ["b"], False))
refused("loop: expect is wrong", adv("lp") + adv("lp", expect="c"), "lp goes to b, and the scene expects c")
refused("loop: advance after break", adv("lp") + [O("break", "lp")] + adv("lp"), "loop lp has been left")
refused("loop: break twice", adv("lp") + [O("break", "lp"), O("break", "lp")], "loop lp has been left")
refused("loop: break before it started", [O("break", "lp")], "has not started")
refused("loop: no such station", adv("lp", to="z"), "lp has no station z")
refused("loop: an item cannot go round", adv("lp", item="i1"), "items cannot sit in a loop")
refused("loop: an item cannot be moved into it", [mv("i1", "lp")], "items cannot sit in a loop")
lock = [O("acquire", "lk", who="ext"), O("acquire", "lk", who="th")]
rule("loop: its thread waited and was let go", adv("lt") + lock + [O("release", "lk", who="ext")] + adv("lt"), loop("lt"), ("b", 1, [], False))
for what, ops in (("a lock", lock), ("a bell", [O("wait", "be", who="th")]), ("a channel", [O("recv", "ch")])):
    refused("loop: its thread sleeps on " + what, adv("lt") + ops + adv("lt"), "th is blocked on")
    refused("loop: nor can it leave while asleep on " + what, adv("lt") + ops + [O("break", "lt")], "cannot break until it is let go")
rule("loop: another thread's sleep does not matter", lock + adv("lp"), loop(), ("a", 1, [], False))
refused("loop: by is no thread", [], "by must name a thread of the scene, got ext", lt={"by": "ext"})
refused("loop: by is nobody", [], "by must name a thread of the scene, got zz", lt={"by": "zz"})
refused("loop: two stations are too few", [], "2 stations cannot be drawn; it takes 3 to 8", lp={"stations": named("ab")})
refused("loop: nine stations are too many", [], "9 stations cannot be drawn", lp={"stations": named("abcdefghi"), "w": 900, "h": 700})
rule("loop: eight stations", adv("lp", 9), loop(), ("a", 2, [], False), lp={"stations": named("abcdefgh"), "w": 365, "h": 300})
refused("loop: too small for its stations", [], "too small for 8 stations", lp={"stations": named("abcdefgh")})
refused("loop: no stations", [], "needs stations", lp={"stations": None})
refused("loop: two stations with one id", [], "two stations have the same id", lp={"stations": named("aab")})
refused("loop: an id with a slash", [], "a text without a slash", lp={"stations": named(["a/b", "c", "d"])})

# pipeline
rule("pipeline: in at the first stage", adv("pp", item="i1"), spot("pp", "i1"), ("a", "in"))
rule("pipeline: on to the last", adv("pp", 3, item="i1"), spot("pp", "i1"), ("c", "in"))
refused("pipeline: past the last", adv("pp", 4, item="i1"), "i1 is through pp; take it out with move")
rule("pipeline: out of the last stage", adv("pp", 3, item="i1") + [mv("i1", "ext")], spot("pp", "i1"), None)
rule("pipeline: and in again", adv("pp", 3, item="i1") + [mv("i1", "ext")] + adv("pp", item="i1"), spot("pp", "i1"), ("a", "in"))
refused("pipeline: taken out half way", adv("pp", 2, item="i1") + [mv("i1", "ext")], "i1 has not finished pp: it is at b")
refused("pipeline: sent off half way", adv("pp", item="i1") + [O("send", "ch", item="i1")], "i1 has not finished pp")
refused("pipeline: into another one half way", adv("pp", item="i1") + adv("on", item="i1"), "i1 has not finished pp")
refused("pipeline: to a dispatch half way", adv("pp", item="i1") + [O("choose", "ma", key="x", item="i1")], "i1 has not finished pp")
rule("pipeline: from the end of one into another", adv("pp", 3, item="i1") + adv("on", item="i1"), lambda s: (s["pp"]["inside"], spot("on", "i1")(s)), ({}, ("a", "in")))
rule("pipeline: gone from anywhere", adv("pp", 2, item="i1") + [O("gone", item="i1")], lambda s: s["pp"]["inside"], {})
refused("pipeline: not in by move", [mv("i1", "pp")], "an item enters pipeline pp through advance, not move")
refused("pipeline: not in by spawn", [O("gone", item="i1"), O("spawn", item="i1", at=["pp"])], "an item enters pipeline pp through advance, not spawn")
refused("pipeline: turn is for an onion", adv("pp", item="i1") + [O("turn", "pp", item="i1")], "pp is not an onion")
rule("onion: at the innermost stage", adv("on", 3, item="i1"), spot("on", "i1"), ("c", "in"))
rule("onion: from there back out", adv("on", 4, item="i1"), spot("on", "i1"), ("b", "out"))
rule("onion: out to the first stage", adv("on", 5, item="i1"), spot("on", "i1"), ("a", "out"))
refused("onion: past the way out", adv("on", 6, item="i1"), "i1 is through on; take it out with move")
rule("onion: taken out after the way out", adv("on", 5, item="i1") + [mv("i1", "ext")], spot("on", "i1"), None)
refused("onion: not from the innermost", adv("on", 3, item="i1") + [mv("i1", "ext")], "i1 has not finished on: it is at c, on its way in")
refused("onion: nor from the first stage on the way in", adv("on", item="i1") + [mv("i1", "ext")], "i1 has not finished on: it is at a, on its way in")
rule("onion: turn in the middle", adv("on", 2, item="i1") + [O("turn", "on", item="i1", expect="b")], spot("on", "i1"), ("b", "out"))
rule("onion: and then outwards", adv("on", 2, item="i1") + [O("turn", "on", item="i1")] + adv("on", item="i1"), spot("on", "i1"), ("a", "out"))
rule("onion: turned at the first stage it can leave at once", adv("on", item="i1") + [O("turn", "on", item="i1"), mv("i1", "ext")], spot("on", "i1"), None)
refused("onion: turn on the way out", adv("on", 4, item="i1") + [O("turn", "on", item="i1")], "on its way out of on already")
refused("onion: turn at the innermost", adv("on", 3, item="i1") + [O("turn", "on", item="i1")], "at the innermost stage c")
refused("onion: turn without being in", [O("turn", "on", item="i1")], "i1 is not in on")
rule("the marker without an item goes the same way", adv("on", 4), spot("on"), ("b", "out"))
rule("the marker turns", adv("on", 2) + [O("turn", "on")], spot("on"), ("b", "out"))
refused("the marker stops at the end", adv("pp", 4), "the marker is through pp")
refused("the marker is not in", [O("turn", "on")], "the marker is not in on")
refused("pipeline: expect is wrong", adv("pp", item="i1") + adv("pp", item="i1", expect="c"), "i1 goes to b of pp, and the scene expects c")
rule("pipeline: three at one stage", [q for i in ("i1", "i2", "i3") for q in adv("pp", item=i)], lambda s: len(s["pp"]["inside"]), 3)
refused("pipeline: four at one stage", [q for i in ("i1", "i2", "i3", "i4") for q in adv("pp", item=i)], "3 are at a of pp already, more than that cannot be drawn")
refused("pipeline: the marker counts as well", [q for i in ("i1", "i2", "i3") for q in adv("pp", item=i)] + adv("pp"), "3 are at a of pp already")
rule("onion: the two ways of a stage are two places", adv("on", 5, item="i1") + [q for i in ("i2", "i3", "i4") for q in adv("on", item=i)], lambda s: len(s["on"]["inside"]), 4)
refused("pipeline: side by side they need the room", adv("pp", item="i1") + adv("pp", item="i2"), "too narrow for i1, i2 side by side at a", pp={"w": 320})
refused("pipeline: one wide item needs the room, too", adv("pp", item="big"), "too narrow for big", pp={"w": 320})
rule("exclusive: one behind the other", adv("ex", 2, item="i1") + adv("ex", item="i2"), lambda s: (spot("ex", "i1")(s), spot("ex", "i2")(s)), (("b", "in"), ("a", "in")))
refused("exclusive: the next one is taken", adv("ex", 2, item="i1") + adv("ex", 2, item="i2"), "i2 cannot go to b of ex: i1 is there")
refused("exclusive: the marker takes a place", adv("ex") + adv("ex", item="i1"), "i1 cannot go to a of ex: the marker is there")
rule("exclusive onion: in and out pass each other", adv("ox", 4, item="i1") + adv("ox", 2, item="i2"), lambda s: (spot("ox", "i1")(s), spot("ox", "i2")(s)), (("b", "out"), ("b", "in")))
refused("exclusive onion: no turn into a taken way", adv("ox", 4, item="i1") + adv("ox", 2, item="i2") + [O("turn", "ox", item="i2")], "i2 cannot go to b (out) of ox: i1 is there")
refused("pipeline: an item that is not there yet", [O("gone", item="i1")] + adv("pp", item="i1"), "used before spawn")
refused("pipeline: one stage", [], "1 stages cannot be drawn; it takes 2 to 7", pp={"stages": named("a")})
refused("pipeline: eight stages", [], "8 stages cannot be drawn", pp={"stages": named("abcdefgh")})
refused("pipeline: too small", [], "too small for 3 stages", pp={"w": 200})
refused("pipeline: too low", [], "too small for 3 stages", on={"h": 120})
refused("pipeline: onion is true or false", [], "onion is true or false", pp={"onion": "yes"})
refused("pipeline: exclusive is true or false", [], "exclusive is true or false", pp={"exclusive": 1})
refused("only the top leaves a stack, also into a pipeline", [mv("i1", "st"), mv("i2", "st")] + adv("pp", item="i1"), "i1 is not on top of stack st")
rule("the top leaves a stack into a pipeline", [mv("i1", "st"), mv("i2", "st")] + adv("pp", item="i2") + [mv("i1", "ext")], spot("pp", "i2"), ("a", "in"))
refused("a channel is left through recv, not advance", [O("send", "ch", item="i1")] + adv("pp", item="i1"), "it can only leave through recv")
rule("an item that went into a pipeline does not hold its node any more", [mv("i1", "li", "n")] + adv("pp", item="i1") + [O("remove", "li", id="n")], lambda s: s["li"]["nodes"], [])

# dispatch
pick = lambda ent, **k: O("choose", ent, **k)
last = lambda ent: lambda s: s[ent]["last"]["branch"]
rule("match: a value", [pick("ma", key="x")], last("ma"), "a")
rule("match: a number in a list comes before the range below it", [pick("ma", key=7)], last("ma"), "a")
rule("match: the range holds its lower end", [pick("ma", key=0)], last("ma"), "b")
rule("match: just inside", [pick("ma", key=99.9)], last("ma"), "b")
rule("match: not its upper end: the default", [pick("ma", key=100)], last("ma"), "c")
rule("match: a text is in no range", [pick("ma", key="50")], last("ma"), "c")
rule("match: of two that fit the first one", [pick("nd", key="x")], last("nd"), "a")
rule("match: the default is asked last, wherever it stands", [pick("ma", key="x")], last("ma"), "b", ma={"branches": named("abc", a={"default": True}, b={"when": ["x"]}, c={"when": ["y"]})})
refused("match: nothing fits, no default", [pick("nd", key="z")], "z matches no branch of nd, and it has no default")
refused("match: no key", [pick("ma")], "needs key")
refused("match: takes no hash", [pick("ma", key="x", hash=3)], "on a dispatch by hash and only there")
refused("match: expect is wrong", [pick("ma", key="x", expect="b")], "x goes to a on ma, and the scene expects b")
rule("match: expect is right; it counts", [pick("ma", key="x", expect="a"), pick("ma", key="x"), pick("ma", key="q")], lambda s: s["ma"]["counts"], {"a": 2, "b": 0, "c": 1})
rule("hash: hash % branches", [pick("ha", key="u", hash=7)], last("ha"), "b")
refused("hash: no hash", [pick("ha", key="u")], "hash is a whole number >= 0")
refused("hash: a negative one", [pick("ha", key="u", hash=-1)], "hash is a whole number >= 0")
refused("hash: no key", [pick("ha", hash=1)], "needs key")
refused("hash: another hash for the same key", [pick("ha", key="u", hash=7), pick("ha", key="u", hash=8)], "the hash of u was 7 before, and is 8 now")
rule("hash: the same key again", [pick("ha", key="u", hash=7), pick("ha", key="u", hash=7)], lambda s: s["ha"]["counts"]["b"], 2)
rule("round: one after the other", [pick("ro"), pick("ro", expect="b")], lambda s: (s["ro"]["next"], last("ro")(s)), (2, "b"))
rule("round: and round again", [pick("ro")] * 4, lambda s: (s["ro"]["next"], last("ro")(s), s["ro"]["counts"]), (1, "a", {"a": 2, "b": 1, "c": 1}))
refused("round: expect is wrong", [pick("ro", expect="b")], "goes to a on ro, and the scene expects b")
refused("round: takes no hash", [pick("ro", hash=1)], "on a dispatch by hash and only there")
rule("an item waits on the branch, then moves on", [pick("ma", key="x", item="i1")], lambda s: s["ma"]["parked"], {"i1": "a"})
rule("and leaves it", [pick("ma", key="x", item="i1"), mv("i1", "ext")], lambda s: s["ma"]["parked"], {})
rule("from a branch into a pipeline", [pick("ma", key="x", item="i1")] + adv("pp", item="i1"), lambda s: (s["ma"]["parked"], spot("pp", "i1")(s)), ({}, ("a", "in")))
rule("two on a branch", [pick("ma", key="x", item="i1"), pick("ma", key="x", item="i2")], lambda s: len(s["ma"]["parked"]), 2)
refused("three on a branch", [pick("ma", key="x", item=i) for i in ("i1", "i2", "i3")], "2 wait on branch a of ma already, more than that cannot be drawn")
refused("two on a branch need the room", [pick("ma", key="x", item=i) for i in ("i1", "i2")], "too narrow for i1, i2 side by side at a", ma={"w": 320})
refused("dispatch: not in by move", [mv("i1", "ma")], "an item enters dispatch ma through choose, not move")
refused("dispatch: one branch", [], "1 branches cannot be drawn; it takes 2 to 6", ro={"branches": named("a")})
refused("dispatch: seven branches", [], "7 branches cannot be drawn", ro={"branches": named("abcdefg"), "w": 900})
refused("dispatch: by what?", [], "by must be match, hash or round, got size", ma={"by": "size"})
refused("dispatch: what does it look at?", [], "needs key: the name of what it looks at", ha={"key": None})
refused("dispatch: two defaults", [], "only one branch can be the default, got a, b", ma={"branches": named("ab", a={"default": True}, b={"default": True})})
refused("dispatch: a branch without a condition", [], "branch b needs either when or default", ma={"branches": named("ab", a={"when": ["x"]})})
refused("dispatch: an empty range", [], "when must be a list of values or {lo, hi} with lo < hi", ma={"branches": named("ab", a={"when": {"lo": 5, "hi": 5}}, b={"default": True})})
refused("dispatch: when is for match", [], "when and default are for by: match", ha={"branches": named("ab", a={"when": ["x"]})})
refused("dispatch: too low", [], "too small for 3 branches", ro={"h": 160})
refused("dispatch: a condition that cannot be written", [], "too narrow to write what leads to branch a", nd={"w": 240, "branches": named("ab", a={"when": ["LIST_OFFSETS", "FETCH_SNAPSHOT"]}, b={"default": True})})

# state machine
cur = lambda s: (s["sm"]["cur"], s["sm"]["last"])
rule("it starts in start", [], cur, ("a", None))
rule("go by what happens", [O("go", "sm", on="go")], cur, ("b", {"from": "a", "to": "b", "on": "go"}))
rule("go by where to", [O("go", "sm", to="b")], cur, ("b", {"from": "a", "to": "b", "on": "go"}))
rule("both, and they agree", [O("go", "sm", to="c", on="jump")], cur, ("c", {"from": "a", "to": "c", "on": "jump"}))
rule("a transition to itself", [O("go", "sm", to="b"), O("go", "sm", on="again")], cur, ("b", {"from": "b", "to": "b", "on": "again"}))
refused("both, and they do not agree", [O("go", "sm", to="b", on="jump")], "sm is in a, and there is no transition jump -> b from there; what there is: go -> b, far -> c, jump -> c")
refused("no such transition from here", [O("go", "sm", on="end")], "there is no transition end from there; what there is: go -> b, far -> c, jump -> c")
refused("no way there", [O("go", "sm", to="d")], "there is no transition -> d from there")
refused("two ways there", [O("go", "sm", to="c")], "2 transitions lead from a to c on sm; say which one with on: far, jump")
refused("on from a final state", [O("go", "sm", on="far"), O("go", "sm", on="end"), O("go", "sm", to="a")], "sm is in d, a final state")
refused("go where?", [O("go", "sm")], "go needs on (what happens) or to")
refused("an item cannot be a state", [O("go", "sm", to="b", item="i1")], "items cannot sit in a statemachine")
refused("an item cannot be moved into it", [mv("i1", "sm")], "items cannot sit in a statemachine")
refused("start is no state", [], "start must name one of the states, got z", sm={"start": "z"})
refused("no start", [], "start must name one of the states, got None", sm={"start": None})
refused("a transition from nowhere", [], "from names no state: z", sm={"transitions": ways(("z", "a", "x"))})
refused("a transition to nowhere", [], "to names no state: z", sm={"transitions": ways(("a", "z", "x"))})
refused("final is no state", [], "final must be a list of its states", sm={"final": ["z"]})
refused("two ways from one state on the same thing", [], 'two transitions leave a on "x"', sm={"transitions": ways(("a", "b", "x"), ("a", "c", "x"))})
rule("the same thing from two states is fine", [O("go", "sm", on="x"), O("go", "sm", on="x")], lambda s: s["sm"]["cur"], "c", sm={"transitions": ways(("a", "b", "x"), ("b", "c", "x"))})
refused("a transition without on", [], "on being a text", sm={"transitions": [{"from": "a", "to": "b"}]})
refused("one state", [], "1 states cannot be drawn; it takes 2 to 8", sm={"states": named("a"), "transitions": [], "final": []})
refused("nine states", [], "9 states cannot be drawn", sm={"states": named("abcdefghi"), "transitions": []})
refused("thirteen transitions", [], "13 transitions cannot be drawn; it takes at most 12", sm={"h": 900, "transitions": ways(*[("a", "b", "t%d" % i) for i in range(13)])})
rule("twelve transitions", [O("go", "sm", on="t11")], lambda s: s["sm"]["cur"], "b", sm={"h": 900, "transitions": ways(*[("a", "b", "t%d" % i) for i in range(12)])})
refused("too low for its arcs", [], "too low for 4 states and 6 transitions", sm={"h": 130})
refused("too narrow", [], "too narrow for 4 states", sm={"w": 150})
rule("eight states in two rows", [O("go", "sm", to="h")], lambda s: s["sm"]["cur"], "h", sm={"states": named("abcdefgh"), "w": 420, "h": 300, "transitions": ways(("a", "h", "x"), ("h", "a", "y"))})

for op, typs in build_zoom.FLOW_OPS.items():
    refused("%s on something else" % op, [O(op, "th")], "%s needs ent to be %s, and th is a thread" % (op, " or ".join(typs)))
refused("an op without ent", [O("advance")], "advance needs ent")
refused("an op on an unknown entity", [O("go", "zz", to="a")], "unknown entity zz")
refused("a pointer cannot point at a stage", [O("point", id="p", **{"from": ["th"], "to": ["pp", "a"]})], "names no cell, row, node or entity")

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
