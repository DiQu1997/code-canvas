#!/usr/bin/env python3
"""等待和同步 5 样（lock、bell、future、channel、timer）的契约：谁拿到、谁排队、谁被叫醒由重放按规矩算出来；不合规矩的操作报 ERROR。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox-wait.json").read_text(encoding="utf-8"))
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
    extra = [box("mx", "lock", 0, 170, 96), box("sem", "lock", 200, 170, 96, permits=2), box("rw", "lock", 400, 170, 96, kind="rw"),
             box("cond", "bell", 600, 170, 96), box("ev", "bell", 800, 170, 96, kind="event"), box("la", "bell", 1000, 170, 96, kind="latch", count=2),
             box("buf", "channel", 1250, 260, 64, **{"from": ["caller", "ext"], "to": ["w1", "w2"], "cap": 2}),
             box("raw", "channel", 1600, 260, 64, **{"from": "caller", "to": "w1"}),
             box("once", "timer", 1900, 130, 110), box("every", "timer", 2100, 130, 110, kind="every"), box("ext", "external", 2300, 150, 120)]
    for e in extra + sc["entities"]:
        for k, val in fields.get(e["id"], {}).items():
            e.pop(k, None) if val is None else e.update({k: val})
    sc["entities"] += extra
    sc["items"].update({k: {"label": k} for k in "abcd"})
    sc["items"].update({"f": {"label": "f", "kind": "future"}, "ghost": {"label": "g"}})
    sc["steps"].append({"text": "t", "focus": ["mx"], "beats": [[{"op": "spawn", "item": i, "at": ["ext"]} for i in "abcdf"], list(ops)]})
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


def O(op, ent=None, who=None, **k):
    o = {"op": op}
    if ent:
        o["item" if op in ("await", "then", "resolve", "reject") else "ent"] = ent
    if who:
        o["who"] = who
    return dict(o, **k)


def names(q):
    return [p["who"] + (":" + p["mode"] if p.get("mode") else "") for p in q]


def lock(i):
    return lambda s: (names(s["ent"][i]["held"]), names(s["ent"][i]["waitq"]))


def thread(*ids):
    return lambda s: [s["ent"][i]["state"] + (" on " + s["ent"][i]["on"] if s["ent"][i]["on"] else "") for i in ids]


def both(f, g):
    return lambda s: (f(s), g(s))


check("the whole scene replays with no errors", not errors(GOOD), errors(GOOD)[:3])
check("the scene source is the scene in the fixture", json.loads((ROOT / "scenes/toolbox-wait.json").read_text(encoding="utf-8")) == GOOD["scene"])
check("the untouched lab has no errors", not errors(lab()), errors(lab())[:3])


def after(n):
    return build_zoom.replay_scene(GOOD["scene"], build_zoom.Report(), n)


check("replay stops where asked: the setup, a step, the end", [names(after(n)["ent"]["work"]["waitq"]) for n in (0, 1, 4, 6)] == [[], ["w1", "w2"], ["w2"], []])

# ---- lock
rule("mutex: the second one queues instead of getting it", [O("acquire", "mx", "w1"), O("acquire", "mx", "w2")], both(lock("mx"), thread("w1", "w2")), ((["w1"], ["w2"]), ["run", "blocked on mx"]))
rule("mutex: on release the head of the line gets it by itself", [O("acquire", "mx", "w1"), O("acquire", "mx", "w2"), O("acquire", "mx", "caller"), O("release", "mx", "w1")],
     both(lock("mx"), thread("w2", "caller")), ((["w2"], ["caller"]), ["run", "blocked on mx"]))
rule("an item can hold and wait too", [O("acquire", "mx", "a"), O("acquire", "mx", "b"), O("release", "mx", "a")], lock("mx"), (["b"], []))
rule("semaphore: two get in, the third waits, a release lets it in", [O("acquire", "sem", "a"), O("acquire", "sem", "b"), O("acquire", "sem", "c"), O("release", "sem", "a")], lock("sem"), (["b", "c"], []))
rule("spin: the same rule as a mutex", [O("acquire", "mx", "a"), O("acquire", "mx", "b")], lock("mx"), (["a"], ["b"]), mx={"kind": "spin"})
RW = [O("acquire", "rw", "a", mode="r"), O("acquire", "rw", "b", mode="r")]
rule("rw: readers share", RW, lock("rw"), (["a:r", "b:r"], []))
rule("rw: a writer waits for every reader", RW + [O("acquire", "rw", "c", mode="w"), O("release", "rw", "a")], lock("rw"), (["b:r"], ["c:w"]))
rule("rw: a reader who comes after a waiting writer does not jump the line", RW + [O("acquire", "rw", "c", mode="w"), O("acquire", "rw", "d", mode="r")], lock("rw"), (["a:r", "b:r"], ["c:w", "d:r"]))
rule("rw: the readers at the head of the line go in together, up to the next writer",
     [O("acquire", "rw", "a", mode="w"), O("acquire", "rw", "b", mode="r"), O("acquire", "rw", "c", mode="r"), O("acquire", "rw", "d", mode="w"), O("acquire", "rw", "w1", mode="r"), O("release", "rw", "a")],
     lock("rw"), (["b:r", "c:r"], ["d:w", "w1:r"]))
refused("release by someone who does not hold it", [O("acquire", "mx", "w1"), O("release", "mx", "w2")], "w2 does not hold mx")
refused("release by someone who is still in line", [O("acquire", "mx", "a"), O("acquire", "mx", "b"), O("release", "mx", "b")], "b already waits for mx")
refused("acquire while holding it", [O("acquire", "mx", "w1"), O("acquire", "mx", "w1")], "w1 already holds mx")
refused("acquire while in line for it", [O("acquire", "mx", "a"), O("acquire", "mx", "b"), O("acquire", "mx", "b")], "b already waits for mx")
refused("a rw lock needs a mode", [O("acquire", "rw", "a")], "mode is r or w on a rw lock")
refused("a mutex has no mode", [O("acquire", "mx", "a", mode="r")], "mode is r or w on a rw lock")
refused("permits is for a mutex", [], "permits is a whole number", rw={"permits": 2})
refused("a kind nobody knows", [], "kind must be one of", mx={"kind": "fair"})
refused("acquire on something that is not a lock", [O("acquire", "cond", "a")], "acquire needs ent to be lock")
refused("a who nobody declared", [O("acquire", "mx", "nobody")], "needs who")
refused("a who that is not there yet", [O("acquire", "mx", "ghost")], "needs who")
refused("a who that cannot act", [O("acquire", "mx", "table")], "needs who")
refused("a blocked thread cannot do anything else", [O("acquire", "mx", "w1"), O("acquire", "mx", "w2"), O("wait", "cond", "w2")], "w2 is blocked on mx")
refused("an item cannot go while it holds a lock", [O("acquire", "mx", "a"), {"op": "gone", "item": "a"}], "a is gone while it still holds or waits for mx")
refused("an item cannot sit in a lock", [{"op": "move", "item": "a", "to": ["mx"]}], "items cannot sit in a lock")

# ---- bell
bell = lambda i: lambda s: names(s["ent"][i]["waitq"])
W2 = lambda b: [O("wait", b, "w1"), O("wait", b, "w2")]
rule("cond: a ring wakes only the one who has waited longest", W2("cond") + [O("ring", "cond")], both(bell("cond"), thread("w1", "w2")), (["w2"], ["run", "blocked on cond"]))
rule("cond: all wakes everybody", W2("cond") + [O("ring", "cond", all=True)], both(bell("cond"), thread("w1", "w2")), ([], ["run", "run"]))
rule("cond: a ring with nobody there is lost", [O("ring", "cond"), O("wait", "cond", "w1")], bell("cond"), ["w1"])
rule("event: a ring wakes everybody, and who comes later walks through", W2("ev") + [O("ring", "ev"), O("wait", "ev", "caller")], both(bell("ev"), thread("w1", "w2", "caller")), ([], ["run"] * 3))
rule("event: after a reset one waits again", [O("ring", "ev"), O("reset", "ev"), O("wait", "ev", "w1")], both(bell("ev"), thread("w1")), (["w1"], ["blocked on ev"]))
rule("latch: nobody passes before it reaches 0", W2("la") + [O("ring", "la")], both(bell("la"), lambda s: s["ent"]["la"]["left"]), (["w1", "w2"], 1))
rule("latch: at 0 everybody passes, late ones too", W2("la") + [O("ring", "la"), O("ring", "la"), O("wait", "la", "caller")], both(bell("la"), thread("w1", "w2", "caller")), ([], ["run"] * 3))
refused("waiting twice on the same bell", [O("wait", "cond", "a"), O("wait", "cond", "a")], "a already waits for cond")
refused("a latch rung below 0", [O("ring", "la")] * 3, "latch la is already at 0")
refused("reset is for an event", [O("reset", "cond")], "reset is for an event")
refused("all is for a cond", [O("ring", "ev", all=True)], "all is for a cond")
refused("a latch needs a count", [], "has a count", la={"count": None})
refused("a cond has no count", [], "has a count", cond={"count": 3})
refused("an item cannot sit in a bell", [{"op": "move", "item": "a", "to": ["cond"]}], "items cannot sit in a bell")

# ---- future
fut = lambda s: (s["fut"]["f"]["s"], s["fut"]["f"]["v"], s["fut"]["f"]["waiters"], s["fut"]["f"]["then"])
rule("future: whoever awaits it is blocked, a callback hangs on", [O("await", "f", "w1"), O("then", "f", label="cb")], both(fut, thread("w1")), (("wait", "", ["w1"], ["cb"]), ["blocked on f"]))
rule("future: resolve wakes everybody and takes the callback", [O("await", "f", "w1"), O("await", "f", "w2"), O("then", "f", label="cb"), O("resolve", "f", v="13")], both(fut, thread("w1", "w2")), (("ok", "13", [], []), ["run", "run"]))
rule("future: reject wakes them as well", [O("await", "f", "w1"), O("reject", "f", v="no")], both(fut, thread("w1")), (("err", "no", [], []), ["run"]))
rule("future: awaiting a settled one goes straight on", [O("resolve", "f", v=0), O("await", "f", "w1")], both(fut, thread("w1")), (("ok", 0, [], []), ["run"]))
for a in ("resolve", "reject"):
    for b in ("resolve", "reject"):
        refused("%s after %s" % (b, a), [O(a, "f", v="1"), O(b, "f", v="2")], "it cannot %s again" % b)
for op, k in (("await", {"who": "w1"}), ("then", {"label": "cb"}), ("resolve", {"v": "1"}), ("reject", {"v": "1"})):
    refused("%s on an item that is not a future" % op, [O(op, "a", **k)], "needs item to be a future")
refused("a future gone while someone awaits it", [O("await", "f", "w1"), {"op": "gone", "item": "f"}], "future f is gone while w1 still await it")
refused("an item gone while it awaits", [O("await", "f", "a"), {"op": "gone", "item": "a"}], "a is gone while it still awaits f")
refused("awaiting twice", [O("await", "f", "a"), O("await", "f", "a")], "a already waits for f")
refused("resolve needs a value", [O("resolve", "f")], "resolve needs v")

# ---- channel
ch = lambda i: lambda s: (s["ent"][i]["buf"], [q["item"] for q in s["ent"][i]["sendq"]], names(s["ent"][i]["recvq"]))
send = lambda i, who="caller", c="buf": O("send", c, who, item=i)
rule("channel: a full buffer stops the sender at the entrance", [send("a"), send("b"), send("c")], both(ch("buf"), thread("caller")), ((["a", "b"], ["c"], []), ["blocked on buf"]))
rule("channel: one is taken, the one outside goes in by itself and its sender wakes", [send("a"), send("b"), send("c"), O("recv", "buf", "w1")],
     both(both(ch("buf"), thread("caller")), lambda s: s["hand"]["a"]), (((["b", "c"], [], []), ["run"]), "w1"))
rule("channel: a receiver at an empty one waits, and the next send goes straight to the first in line", [O("recv", "buf", "w1"), O("recv", "buf", "w2"), send("a")],
     both(both(ch("buf"), thread("w1", "w2")), lambda s: s["hand"]["a"]), ((([], [], ["w2"]), ["run", "blocked on buf"]), "w1"))
rule("no buffer: nothing goes in until somebody takes it", [O("send", "raw", item="a")], both(ch("raw"), thread("caller")), (([], ["a"], []), ["blocked on raw"]))
rule("no buffer: the receiver takes it from the sender's hands", [O("send", "raw", item="a"), O("recv", "raw")], both(both(ch("raw"), thread("caller", "w1")), lambda s: s["hand"]["a"]), ((([], [], []), ["run", "run"]), "w1"))
rule("no buffer: a waiting receiver gets it at once", [O("recv", "raw"), O("send", "raw", item="a")], both(ch("raw"), thread("caller", "w1")), (([], [], []), ["run", "run"]))
rule("a closed channel can still be emptied", [send("a"), O("close", "buf"), O("recv", "buf", "w1")], ch("buf"), ([], [], []))
rule("close lets waiting receivers go", [O("recv", "buf", "w1"), O("close", "buf")], both(ch("buf"), thread("w1")), (([], [], []), ["run"]))
rule("a buffer can start with something in it", [{"op": "gone", "item": "a"}, {"op": "spawn", "item": "a", "at": ["buf"]}], ch("buf"), (["a"], [], []))
refused("send after close", [O("close", "buf"), send("a")], "channel buf is closed")
refused("recv from a closed and empty channel", [O("close", "buf"), O("recv", "buf", "w1")], "closed and empty")
refused("close while a sender still waits", [O("send", "raw", item="a"), O("close", "raw")], "cannot close while caller still waits")
refused("close twice", [O("close", "buf")] * 2, "already closed")
refused("send needs who when there are several senders", [O("send", "buf", item="a")], "send on buf needs who")
refused("recv needs who when there are several receivers", [O("recv", "buf")], "recv on buf needs who")
refused("send by someone who is not at that end", [send("a", "w1")], "w1 is not at the sending end")
refused("an item leaves a channel only through recv", [send("a"), {"op": "move", "item": "a", "to": ["w1"]}], "a is in channel buf")
refused("an item enters a channel only through send", [{"op": "move", "item": "a", "to": ["buf"]}], "through send, not move")
refused("sending what is still in a channel", [send("a"), send("a")], "a is in channel buf")
refused("sending an item that does not exist yet", [send("ghost")], "used before spawn")
refused("from must be somebody", [], "from must name", raw={"from": "table"})
refused("to is required", [], "to must name", raw={"to": None})
refused("cap must be a whole number", [], "cap must be", raw={"cap": -1})

# ---- timer
tm = lambda i: lambda s: tuple(s["ent"][i][k] for k in ("armed", "left", "fired"))
A = lambda i: O("arm", i, **{"for": "5 s"})
rule("once: fires and goes idle", [A("once"), O("tick", "once", left=.4), O("fire", "once")], tm("once"), (False, 0, 1))
rule("every: fires and winds itself up again", [A("every"), O("fire", "every"), O("fire", "every")], tm("every"), (True, 1, 2))
rule("arm again starts over", [A("once"), O("tick", "once", left=.4), A("once")], tm("once"), (True, 1, 0))
rule("cancel: idle, and it never fired", [A("once"), O("cancel", "once")], tm("once"), (False, 0, 0))
for op, k in (("tick", {"left": .5}), ("fire", {}), ("cancel", {})):
    refused("%s on a timer that is not armed" % op, [O(op, "once", **k)], "timer once is not armed")
refused("time does not run backwards", [A("once"), O("tick", "once", left=.4), O("tick", "once", left=.6)], "tick needs left between")
refused("arm needs a duration", [O("arm", "once")], "arm needs for")
refused("a tool too small to read", [], "needs at least", once={"h": 60})

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
