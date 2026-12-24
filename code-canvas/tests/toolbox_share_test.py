#!/usr/bin/env python3
"""copy / fanout / borrow 的契约：谁得到副本、谁还借着、什么时候不能动，由重放按规矩算出来；不合规矩的操作报 ERROR。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox-share.json").read_text(encoding="utf-8"))
results = []


def check(name, ok, detail=""):
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def errors(spec):
    R = build_zoom.Report()
    build_zoom.validate(spec, R)
    build_zoom.validate_scene(spec, R)
    return R.err


def O(op, ent=None, **k):
    return dict({"op": op}, **(dict(k, ent=ent) if ent else k))


def lab(*ops):
    """The demo scene, then a topic with wires to one of everything, then these ops as one more step.
    A and B are in the queue q, F is a future without a result, G one that has it."""
    v = copy.deepcopy(GOOD)
    sc, at = v["scene"], [0]

    def box(i, typ, w=200, h=135, **k):
        at[0] += w + 50
        return dict({"id": i, "type": typ, "title": i, "x": at[0] - w - 50, "y": 900, "w": w, "h": h}, **k)
    sc["entities"] += [box("q", "queue", h=46), box("t1", "thread"), box("t2", "thread"), box("ext", "external"), box("q2", "queue", h=46), box("st", "stack", h=118),
                       box("mp", "map", rows=[{"id": "r", "label": "r"}]), box("ar", "array", cols=2, rowsN=1), box("ch", "channel", 260, 64, cap=1, **{"from": "t1", "to": "t2"}), box("cz", "channel", 260, 64, **{"from": "t1", "to": "t2"}),
                       box("pp", "pipeline", 700, 160, stages=[{"id": i, "label": i} for i in "ab"]), box("di", "dispatch", 520, 260, by="round", branches=[{"id": i, "label": i} for i in "ab"]),
                       box("li", "list", 300, 130, nodes=[{"id": "n", "label": "n"}]), box("lk", "lock", 180, 100)]
    W = lambda i, a, b, **k: dict({"id": i, "a": [a, "r"], "b": [b, "l"], "kind": "data"}, **k)
    sc["wires"] += [W("w2", "q", "t2"), W("w1", "q", "t1"), W("w1b", "q", "t1"), W("we", "q", "ext", hidden=True), W("in", "ext", "q"), W("wm", "q", "mp", hidden=True), W("wa", "q", "ar", hidden=True), W("wc", "q", "ch", hidden=True), W("ws", "ext", "st")]
    for i in "ABCD":
        sc["items"][i] = {"label": i, "color": "c2"}
    sc["items"].update(F={"label": "F", "kind": "future"}, G={"label": "G", "kind": "future"}, own={"label": "mine"}, fut={"label": "fut", "kind": "future"}, plain={"label": "plain", "kind": "req"})
    sc["steps"].append({"text": "t", "focus": ["q"], "beats": [[O("spawn", item=i, at=["q"]) for i in "ABFG"] + [O("resolve", item="G", v="7")], list(ops)]})
    return v


def refused(name, ops, expect):
    E = errors(lab(*ops))
    check(name, len(E) == 1 and expect in E[0], E[:3])


def rule(name, ops, look, want):
    """The ops are fine, and afterwards look(what the replay says) == want."""
    v = lab(*ops)
    E = errors(v)
    got = None if E else look(build_zoom.replay_scene(v["scene"], build_zoom.Report()))
    check(name, not E and got == want, (E[:3], got))


mv = lambda i, *to: O("move", item=i, to=list(to))
cp = lambda i, new, *to, **k: O("copy", item=i, to=list(to), **dict(k, **{"as": new}))
fan = lambda i="A", **k: O("fanout", item=i, **k)
bor = lambda who, i="A", **k: O("borrow", item=i, who=who, **k)
back = lambda who, i="A", **k: O("unborrow", item=i, who=who, **k)
gone = lambda i: O("gone", item=i)
at = lambda *L: lambda s: [s["hand"].get(i) for i in L]
lent = lambda i="A": lambda s: [(q["who"], q["mut"]) for q in s["borrows"].get(i, [])]

check("the demo scene is clean", not errors(GOOD), errors(GOOD)[:3])
before = json.dumps(GOOD, sort_keys=True)
errors(GOOD)
check("checking a scene does not write the copies into it", json.dumps(GOOD, sort_keys=True) == before)

# copy
rule("a copy is there, and the original has not moved", [cp("A", "x1", "ext")], at("A", "x1"), ["q", "ext"])
rule("it is known whose copy it is, a copy of a copy too", [cp("A", "x1", "ext"), cp("x1", "x2", "t1")], lambda s: (s["copies"]["x1"], s["copies"]["x2"]), ("A", "x1"))
rule("a copy may be declared", [cp("A", "own", "ext", via="we")], at("own"), ["ext"])
rule("a copy goes its own way", [cp("A", "x1", "ext"), mv("x1", "t1"), gone("A"), O("set", item="x1", set={"tag": "x"})], at("A", "x1"), [None, "t1"])
rule("a copy lands on a row, on a node, on a stack", [cp("A", "x1", "mp", "r"), cp("A", "x2", "li", "n"), cp("A", "x3", "st")], lambda s: (at("x1", "x2")(s), s["stacks"]["st"]), (["mp", "li"], ["x3"]))
rule("a copy can do what an item can: hold a lock, own cells, go into a channel", [cp("A", "x1", "ext"), O("acquire", "lk", who="x1"), O("alloc", "ar", who="x1", n=1), O("release", "lk", who="x1"), O("send", "ch", item="x1")], at("x1"), ["ch"])
rule("a copy that is gone makes room for the next one of the same thing", [cp("A", "x1", "ext"), gone("x1"), cp("A", "x1", "t1")], at("x1"), ["t1"])
rule("a future that has its result can be copied, and has it too", [cp("G", "g2", "ext"), O("await", item="g2", who="t1")], lambda s: (s["fut"]["g2"]["s"], s["fut"]["g2"]["v"]), ("ok", "7"))
rule("a future that is fanned out leaves its result with the copies", [fan("G"), O("await", item="G@t1", who="t2")], lambda s: (s["fut"]["G@t1"]["s"], s["ent"]["t2"]["state"]), ("ok", "run"))
refused("copy: the original is not there", [cp("C", "x1", "ext")], "item C used before spawn")
refused("copy: nobody knows the original", [cp("zz", "x1", "ext")], "unknown item zz")
refused("copy: which one?", [O("copy", **{"as": "x1", "to": ["ext"]})], "copy needs an item")
refused("copy: called what?", [O("copy", item="A", to=["ext"])], "copy needs as")
refused("copy: there is one of that name", [cp("A", "B", "ext")], "B is already in the scene")
refused("copy: onto itself", [cp("A", "A", "ext")], "A is already in the scene")
refused("copy: nowhere", [O("copy", item="A", **{"as": "x1"})], "to must be [entity] or [map, row]")
refused("copy: into something that holds no items", [cp("A", "x1", "ar")], "items cannot sit in a array (ar)")
refused("copy: a map needs a row", [cp("A", "x1", "mp")], "map mp needs a row id")
refused("copy: a list needs a node", [cp("A", "x1", "li", "zz")], "list li needs a node")
refused("copy: a channel is entered through send", [cp("A", "x1", "ch")], "an item enters channel ch through send, not copy")
refused("copy: a pipeline is entered through advance", [cp("A", "x1", "pp")], "an item enters pipeline pp through advance, not copy")
refused("copy: along an unknown wire", [cp("A", "x1", "ext", via="zz")], "unknown wire zz")
refused("copy: a future without a result", [cp("F", "x1", "ext")], "future F has no result yet, so there is nothing to copy")
refused("copy: a plain thing cannot become a future", [cp("A", "fut", "ext")], "fut is declared as future, and what it is copied from is no future")
refused("copy: a future cannot become a plain thing", [cp("G", "plain", "ext")], "plain is declared as req, and what it is copied from is a future")
refused("copy: one id for copies of two things", [cp("A", "x1", "ext"), gone("x1"), cp("B", "x1", "ext")], "x1 already names a copy of A")
refused("copy: an id that was a thing of its own", [O("spawn", item="C", at=["ext"]), gone("C"), cp("A", "C", "ext")], "C already names a thing of its own")
refused("spawn: an id that was a copy", [cp("A", "own", "ext"), gone("own"), O("spawn", item="own", at=["ext"])], "own already names a copy of A")
refused("a copy that is gone cannot be used", [cp("A", "x1", "ext"), gone("x1"), mv("x1", "t1")], "x1 used before spawn (or after gone)")

# fanout
rule("everybody at the end of a shown wire gets one, the original is gone", [fan()], at("A", "A@t2", "A@t1", "A@ext"), [None, "t2", "t1", None])
rule("in the order the wires are declared, two wires to one place give one", [fan(expect=["t2", "t1"])], lambda s: sorted(i for i in s["copies"] if i.startswith("A@")), ["A@t1", "A@t2"])
rule("keep: the original stays", [fan(keep=True)], at("A", "A@t1"), ["q", "t1"])
rule("subscribing is showing the wire", [O("wire", id="we"), fan(expect=["t2", "t1", "ext"])], at("A@ext"), ["ext"])
rule("unsubscribing is hiding it", [O("wire", id="w2", show=False), fan(expect=["t1"])], at("A@t2"), [None])
rule("one of two wires to the same place is enough", [O("wire", id="w1", show=False), fan(expect=["t2", "t1"])], at("A@t1"), ["t1"])
rule("only along some wires", [fan(wires=["w1"], expect=["t1"])], at("A@t1", "A@t2"), ["t1", None])
rule("a hidden wire does not count, named or not", [fan(wires=["w1", "we"], expect=["t1"])], at("A@ext"), [None])
rule("nobody listens: it is lost, and that is no mistake", [fan(wires=["we"], expect=[])], at("A"), [None])
rule("nobody listens, but it is kept", [fan(wires=[], keep=True, expect=[])], at("A"), ["q"])
rule("where it is now counts, not where it was", [mv("A", "ext"), fan(expect=["q", "st"])], lambda s: (at("A@q")(s), s["stacks"]["st"]), (["q"], ["A@st"]))
rule("the wires a channel brings along do not count", [mv("A", "t1"), fan(expect=[])], at("A"), [None])
rule("copies can be handed on, and used up, and made again", [fan(), mv("A@t1", "ext"), gone("A@t2")], at("A@t1", "A@t2"), ["ext", None])
rule("an id of a fanout is free again once that copy is gone", [fan(keep=True), gone("A@t1"), gone("A@t2"), fan()], at("A", "A@t1"), [None, "t1"])
rule("out of a pipeline half way, like gone", [O("advance", "pp", item="A"), fan(expect=[])], lambda s: s["ent"]["pp"]["inside"], {})
refused("fanout: not there", [fan("C")], "item C used before spawn")
refused("fanout: gone after it", [fan(), mv("A", "ext")], "A used before spawn (or after gone)")
refused("fanout: which one?", [O("fanout")], "fanout needs an item")
refused("fanout: other subscribers than the scene thinks", [fan(expect=["t1", "t2"])], "A goes to ['t2', 't1'], and the scene expects ['t1', 't2']")
refused("fanout: a wire that does not lead away from it", [fan(wires=["in"])], "wire in does not lead away from q, where A is")
refused("fanout: an unknown wire", [fan(wires=["zz"])], "unknown wire zz")
refused("fanout: wires is a list", [fan(wires="w1")], "wires must be a list")
refused("fanout: keep is yes or no", [fan(keep="yes")], "keep is true or false")
for w, typ in (("wm", "map"), ("wa", "array"), ("wc", "channel")):
    refused("fanout: a %s cannot take one" % typ, [O("wire", id=w), fan()], "a %s cannot take one" % typ)
refused("fanout: a copy from before is still there", [fan(keep=True), fan()], "A@t2 is already in the scene")
refused("fanout: a future without a result", [fan("F")], "future F has no result yet")
refused("fanout: not from the middle of a stack", [mv("A", "st"), mv("B", "st"), fan()], "A is not on top of stack st")
rule("fanout: from the middle of a stack when it is kept", [mv("A", "st"), mv("B", "st"), fan(keep=True)], lambda s: s["stacks"]["st"], ["A", "B"])
refused("fanout: a channel is left through recv", [O("send", "ch", item="A"), fan()], "it can only leave through recv")
refused("fanout: it still holds a lock", [O("acquire", "lk", who="A"), fan()], "A is gone while it still holds or waits for lk")

# borrow
rule("several borrow, in the order they came; it stays where it is", [bor("t1"), bor("ext"), bor("B")], lambda s: (lent()(s), at("A")(s)), ([("t1", False), ("ext", False), ("B", False)], ["q"]))
rule("given back", [bor("t1"), bor("t2"), back("t1", expect=1)], lent(), [("t2", False)])
rule("all given back: it can move", [bor("t1"), back("t1", expect=0), mv("A", "ext")], at("A"), ["ext"])
rule("alone, exclusively", [bor("t1", mut=True)], lent(), [("t1", True)])
rule("exclusively after the others, and the others after that", [bor("t1"), back("t1"), bor("t2", mut=True), back("t2"), bor("t1"), bor("t2")], lent(), [("t1", False), ("t2", False)])
rule("a borrowed one can be copied, kept in a fanout, and changed", [bor("t1", mut=True), cp("A", "x1", "ext"), fan(keep=True), O("set", item="A", set={"tag": "x"})], lambda s: (at("A", "x1", "A@t1")(s), lent()(s), lent("x1")(s)), (["q", "ext", "t1"], [("t1", True)], []))
rule("the borrower is an item that goes: given back by itself", [bor("B"), bor("t1"), gone("B"), back("t1", expect=0), mv("A", "ext")], lent(), [])
rule("the borrower is handed on to the subscribers: given back too", [bor("B"), fan("B"), mv("A", "ext")], lent(), [])
rule("the borrower may move", [bor("B"), mv("B", "ext")], lent(), [("B", False)])
rule("a new round starts with nobody", [bor("t1"), back("t1"), gone("A"), O("spawn", item="A", at=["q"])], lent(), [])
STILL = "A is still borrowed by t1; it cannot %s until they give it back"
for op, o in (("gone", gone("A")), ("move", mv("A", "ext")), ("fanout", fan()), ("spawn", O("spawn", item="A", at=["ext"])), ("send", O("send", "ch", item="A")), ("advance", O("advance", "pp", item="A")), ("choose", O("choose", "di", item="A"))):
    refused("borrowed: it cannot %s" % op, [bor("t1"), o], STILL % op)
refused("borrowed in a pipeline: it cannot go on", [O("advance", "pp", item="A"), bor("t1"), O("advance", "pp", item="A")], STILL % "advance")
refused("borrowed in a channel: nobody can take it out", [O("send", "ch", item="A"), bor("ext"), O("recv", "ch")], "A is still borrowed by ext")
refused("borrowed at the entrance of a channel: it cannot be taken", [O("send", "cz", item="A"), bor("ext"), O("recv", "cz")], "A is still borrowed by ext")
refused("the one that borrows is no reason to stay, all are named", [bor("t1"), bor("t2"), mv("A", "ext")], "A is still borrowed by t1, t2")
refused("an entity does not give back by itself", [bor("t1"), O("state", "t1", s="idle"), gone("A")], STILL % "gone")
refused("exclusively while somebody borrows it", [bor("t1"), bor("t2", mut=True)], "t2 wants A for itself (mut), and t1 still borrows it")
refused("nobody else while it is exclusive", [bor("t1", mut=True), bor("t2")], "t1 borrows A exclusively (mut)")
refused("two exclusively", [bor("t1", mut=True), bor("t2", mut=True)], "t1 borrows A exclusively (mut)")
refused("twice by the same", [bor("t1"), bor("t1")], "t1 already borrows A")
refused("borrow: itself", [bor("A")], "A cannot borrow itself")
refused("borrow: by nobody", [O("borrow", item="A")], "borrow needs who")
refused("borrow: by a queue", [bor("q2")], "borrow needs who: a thread, an external or an item")
refused("borrow: by an item that is not there", [bor("C")], "borrow needs who: a thread, an external or an item")
refused("borrow: what is not there", [bor("t1", "C")], "item C used before spawn")
refused("borrow: which one?", [O("borrow", who="t1")], "borrow needs an item")
refused("borrow: mut is yes or no", [bor("t1", mut="yes")], "mut is true or false")
refused("unborrow: not borrowed", [back("t1")], "t1 does not borrow A")
refused("unborrow: by somebody else", [bor("t1"), back("t2")], "t2 does not borrow A")
refused("unborrow: twice", [bor("t1"), back("t1"), back("t1")], "t1 does not borrow A")
refused("unborrow: not as many left as the scene thinks", [bor("t1"), bor("t2"), back("t1", expect=0)], "1 still borrow A after that, and the scene expects 0")
refused("unborrow: the item that borrowed is gone, and its borrow with it", [bor("B"), gone("B"), back("B")], "B does not borrow A")

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
