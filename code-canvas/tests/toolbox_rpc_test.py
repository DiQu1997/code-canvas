#!/usr/bin/env python3
"""rpc / reply / timeout 和 compare 的契约：执行了几次、谁还在等、应答算不算迟到、两样东西哪里不同，由重放按规矩算出来；不合规矩的操作报 ERROR。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox-rpc.json").read_text(encoding="utf-8"))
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


def lab(*ops, change=lambda sc: None):
    """The demo scene, then two callers, a server that calls on, and two of everything that can be compared; then these ops as one more step."""
    v = copy.deepcopy(GOOD)
    sc = v["scene"]

    def box(i, typ, x, y, w=200, h=135, **k):
        return dict({"id": i, "type": typ, "title": i, "x": x, "y": y, "w": w, "h": h}, **k)
    sub = [{"id": "p", "label": "p", "size": 3}, {"id": "q", "label": "q", "size": 5}]
    F = lambda *ids: [dict({"id": i, "label": i, "size": 8}, **({"fields": sub} if i == "in" else {})) for i in ids]
    N = lambda *L: [{"id": i, "label": t, "parent": p} for i, t, p in L]
    pair = lambda typ, x, w, h, a, b: [box(typ[:2] + "1", typ, x, 1500, w, h, **a), box(typ[:2] + "2", typ, x, 1900, w, h, **b)]
    sc["entities"] += [box("t", "thread", 0, 900), box("s", "thread", 600, 900), box("db", "external", 1200, 900), box("e", "external", 0, 1200), box("near", "external", 1500, 900), box("low", "external", 0, 1390, h=80), box("lk", "lock", 1200, 1200, 180, 100)]
    sc["entities"] += pair("array", 0, 200, 100, {"cols": 2, "rowsN": 2}, {"cols": 2, "rowsN": 2}) + [box("ar3", "array", 0, 2300, 200, 100, cols=4, rowsN=1)]
    sc["entities"] += pair("record", 300, 540, 240, {"fields": F("a", "in", "x")}, {"fields": F("in", "a", "y")})
    sc["entities"] += pair("tensor", 900, 200, 150, {"shape": [2, 2], "values": [[1, 2], [3, 4]]}, {"shape": [2, 2], "values": [[1, 2], [3, 4 + 1e-12]]}) + [box("te3", "tensor", 900, 2300, 200, 150, shape=[2, 2]), box("te4", "tensor", 1200, 2300, 240, 150, shape=[2, 3])]
    sc["entities"] += pair("tree", 1200, 300, 280, {"nodes": N(("r", "r", None), ("m", "m", "r"), ("n", "n", "r"))}, {"nodes": N(("r", "r", None), ("n", "n", "r"), ("m", "m", "r"))})
    sc["entities"] += pair("map", 1600, 235, 150, {"rows": [{"id": i, "label": i} for i in "uv"]}, {"rows": [{"id": i, "label": i} for i in "vu"]}) + [box("ma3", "map", 1600, 2300, 235, 150, rows=[{"id": "u", "label": "u"}, {"id": "z", "label": "z"}])]
    W = lambda i, a, b, **k: dict({"id": i, "a": [a, "r"], "b": [b, "l"], "kind": "ipc"}, **k)
    sc["wires"] += [W("w1", "t", "s"), W("w2", "t", "s"), W("wo", "t", "s", dedup=True), W("we", "e", "s"), W("ws", "s", "db"), W("wh", "t", "s", hidden=True), W("wn", "db", "near"), {"id": "wv", "a": ["e", "b"], "b": ["low", "t"], "kind": "ipc"}]
    sc["items"].update(A={"label": "A"}, B={"label": "B"}, A9={"label": "A"}, bare={}, G={"label": "G", "kind": "future"}, G2={"label": "G", "kind": "future"})
    sc["steps"].append({"text": "t", "focus": ["t"], "beats": [list(ops)]})
    change(sc)
    return v


def refused(name, ops, expect, **k):
    E = errors(lab(*ops, **k))
    check(name, len(E) == 1 and expect in E[0], E[:3])


def rule(name, ops, look, want):
    """The ops are fine, and afterwards look(what the replay says) == want."""
    v = lab(*ops)
    E = errors(v)
    got = None if E else look(build_zoom.replay_scene(v["scene"], build_zoom.Report()))
    check(name, not E and got == want, (E[:3], got))


rpc = lambda fate="ok", i="c", w="w1", **k: O("rpc", id=i, wire=w, fate=fate, **k)
rep = lambda fate="ok", i="c", **k: O("reply", id=i, fate=fate, **k)
out = lambda i="c", **k: O("timeout", id=i, **k)
call = lambda *ks, i="c": lambda s: tuple(s["calls"][i][k] for k in ks)
how = call("attempt", "caller", "arrived", "ran", "owed", "late")
state = lambda *L: lambda s: [(s["ent"][i]["state"], s["ent"][i]["on"]) for i in L]

check("the demo scene is clean", not errors(GOOD), errors(GOOD)[:3])
before = json.dumps(GOOD, sort_keys=True)
errors(GOOD)
check("checking a scene does not write into it", json.dumps(GOOD, sort_keys=True) == before)

# requests
rule("it gets there: carried out once, the caller waits", [rpc()], lambda s: (how(s), state("t")(s)), ((1, "wait", 1, 1, 1, 0), [("blocked", "c")]))
rule("it is lost: nothing on the other side, the caller waits all the same", [rpc("lost")], lambda s: (how(s), state("t")(s)), ((1, "wait", 0, 0, 0, 0), [("blocked", "c")]))
rule("it gets there twice: carried out twice", [rpc("dup", expect={"ran": 2})], how, (1, "wait", 2, 2, 2, 0))
rule("dedup: twice, and carried out once, but both are owed an answer", [rpc("dup", w="wo", expect={"ran": 1})], how, (1, "wait", 2, 1, 2, 0))
rule("sent again after a timeout: the second attempt, carried out again", [rpc(), out(), rpc(expect={"ran": 2})], how, (2, "wait", 2, 2, 2, 0))
rule("dedup: sent again, recognised", [rpc(w="wo"), out(), rpc(w="wo", expect={"ran": 1})], how, (2, "wait", 2, 1, 2, 0))
rule("dedup: the first one was lost, so the second is the first it sees", [rpc("lost", w="wo", expect={"ran": 0}), out(), rpc(w="wo", expect={"ran": 1})], how, (2, "wait", 1, 1, 1, 0))
rule("dedup goes by id: another call is another request", [rpc(w="wo"), rep(), rpc(i="d", w="wo", expect={"ran": 1})], lambda s: call("ran", i="d")(s), (1,))
rule("a caller that is no thread is not blocked, and can have several under way", [rpc(w="we"), rpc(i="d", w="we")], lambda s: (state("e")(s), call("caller")(s), call("caller", i="d")(s)), ([("idle", "")], ("wait",), ("wait",)))
rule("the other side is not touched by a request", [rpc()], state("s"), [("idle", "")])
rule("a hidden wire that is shown again", [O("wire", id="wh"), rpc(w="wh")], how, (1, "wait", 1, 1, 1, 0))
refused("sent again while it waits", [rpc(w="we"), rpc(w="we")], "e still waits for c; it can only send it again after a timeout")
refused("sent again by a thread while it waits", [rpc(), rpc()], "t still waits for c")
refused("a thread that waits for one call cannot make another", [rpc(), rpc(i="d")], "t is blocked on c; it cannot rpc")
refused("a thread that waits for a lock cannot call", [O("acquire", "lk", who="e"), O("acquire", "lk", who="t"), rpc()], "t is blocked on lk; it cannot rpc")
refused("a thread that waits for a call cannot do anything else", [rpc(), O("acquire", "lk", who="t")], "t is blocked on c; it cannot acquire")
refused("sent again after its answer has come", [rpc(), rep(), rpc()], "c has its answer already; a new call needs a new id")
refused("rpc: no wire", [O("rpc", id="c", fate="ok")], "rpc needs wire")
refused("rpc: an unknown wire", [rpc(w="zz")], "unknown wire zz")
refused("rpc: a hidden wire", [rpc(w="wh")], "wire wh is hidden")
refused("rpc: no id", [O("rpc", wire="w1", fate="ok")], "rpc needs id")
refused("rpc: no fate", [O("rpc", id="c", wire="w1")], "fate must be one of ['ok', 'lost', 'dup'], got None")
refused("rpc: an unknown fate", [rpc("late")], "fate must be one of ['ok', 'lost', 'dup'], got late")
refused("rpc: the same id along another wire", [rpc(), out(), rpc(w="w2")], "call c runs along w1, not w2")
refused("rpc: the id of an entity", [rpc(i="db")], "db is already the name of an entity")
refused("rpc: the id of an item", [rpc(i="A")], "A is already the name of an item")
refused("rpc: another count than the scene thinks", [rpc(), out(), rpc(expect={"ran": 1})], "c has been carried out 2 times by now, and the scene expects {'ran': 1}")
refused("rpc: a fourth call on one wire", [rpc(i=i, w="we") for i in "cdfg"], "wire we already shows c, d, f; there is no room for a call more than 3")
rule("three calls on one wire", [rpc(i=i, w="we") for i in "cdf"], lambda s: call("caller", i="f")(s), ("wait",))
refused("rpc: no room for what stands at the ends", [rpc(w="wn")], "no room for the signs at both ends of wire wn")
refused("rpc: no room below each other either", [rpc(w="wv")], "no room for the signs at both ends of wire wv")
refused("dedup is yes or no", [], "dedup is true or false, got yes", change=lambda sc: sc["wires"][-1].update(dedup="yes"))

# answers
rule("the answer comes: the caller has it and goes on", [rpc(), rep(expect="done")], lambda s: (how(s), state("t")(s)), ((1, "done", 1, 1, 0, 0), [("run", "")]))
rule("the answer is lost: the other side has answered, the caller waits", [rpc(), rep("lost", expect="lost")], lambda s: (how(s), state("t")(s)), ((1, "wait", 1, 1, 0, 0), [("blocked", "c")]))
rule("matched by id: the answer to the first attempt will do for the second", [rpc(), out(), rpc("lost"), rep(expect="done")], how, (2, "done", 1, 1, 0, 0))
rule("late: the caller has its answer already", [rpc("dup"), rep(), rep(expect="late")], how, (1, "done", 2, 2, 0, 1))
rule("late: the caller has given up and not sent it again", [rpc(), out(), rep(expect="late")], lambda s: (how(s), state("t")(s)), ((1, "timeout", 1, 1, 0, 1), [("run", "")]))
rule("late, then sent again: that one can still be answered", [rpc(), out(), rep(expect="late"), rpc(), rep(expect="done")], how, (2, "done", 2, 2, 0, 1))
rule("an answer lost to a caller that has given up is lost, not late", [rpc(), out(), rep("lost", expect="lost")], how, (1, "timeout", 1, 1, 0, 0))
rule("the other side calls on, and answers when it has its own answer", [rpc(), rpc(i="d", w="ws"), rep(i="d"), rep()], lambda s: (state("t", "s")(s), how(s)), ([("run", ""), ("run", "")], (1, "done", 1, 1, 0, 0)))
refused("reply: it never got there", [rpc("lost"), rep()], "no request c ever got to s")
refused("reply: all answered", [rpc(), rep(), rep()], "s has no request c left to answer: 1 got there, all of them answered")
refused("reply: never sent", [rep()], "no call c was ever sent")
refused("reply: an unknown fate", [rpc(), rep("dup")], "fate must be one of ['ok', 'lost'], got dup")
refused("reply: along another wire", [rpc(), rep(wire="w2")], "call c runs along w1, not w2")
refused("reply: along a wire that is hidden by now", [rpc(), O("wire", id="w1", show=False), rep()], "wire w1 is hidden")
refused("reply: the other side is asleep itself", [rpc(), rpc(i="d", w="ws"), rep()], "s is blocked on d; it cannot reply until it is let go")
refused("reply: done, thinks the scene", [rpc(), out(), rep(expect="done")], "the answer to c is late, and the scene expects done")
refused("reply: late, thinks the scene", [rpc(), rep(expect="late")], "the answer to c is done, and the scene expects late")
refused("reply: a word nobody knows", [rpc(), rep(expect="ok")], "the answer to c is done, and the scene expects ok")

# timeouts
rule("the caller gives up and goes on", [rpc("lost"), out()], lambda s: (how(s), state("t")(s)), ((1, "timeout", 0, 0, 0, 0), [("run", "")]))
rule("giving up works with a hidden wire too", [rpc(), O("wire", id="w1", show=False), out()], call("caller"), ("timeout",))
refused("timeout: never sent", [out()], "no call c was ever sent")
refused("timeout: it has its answer", [rpc(), rep(), out()], "t does not wait for c: it has its answer")
refused("timeout: twice", [rpc(), out(), out()], "t does not wait for c: it has given up already")
refused("timeout: nothing to expect", [rpc(), out(expect="late")], "timeout has nothing to expect")

# compare
cmp = lambda a, b, **k: O("compare", a=a, b=b, **({"expect": k} if k else {}))
put = lambda e, at, v: O("put", e, at=at, v=v)
sp = lambda i, *at: O("spawn", item=i, at=list(at))
found = lambda s: s["compare"] and tuple(s["compare"][k] for k in ("what", "same", "diff", "onlyA", "onlyB"))
SAME = ("values", True, [], [], [])
D = lambda *L, a=(), b=(): ("values", False, [{"at": at, "how": h} for at, h in L], list(a), list(b))

rule("array: cell by cell", [put("ar1", 0, "x"), put("ar2", 0, "x"), put("ar1", [1, 1], "y"), put("ar2", 2, "z"), cmp("ar1", "ar2", same=False, diff=2)], found, D((2, "value"), (3, "value")))
rule("array: 18 and \"18\" look the same, so they are", [put("ar1", 0, 18), put("ar2", 0, "18"), put("ar1", 1, 2.0), put("ar2", 1, 2), cmp("ar1", "ar2", same=True, diff=0)], found, SAME)
rule("array: whose a cell is does not count", [O("batch", "ar1", segs=[["q", 2]]), cmp("ar1", "ar2")], found, SAME)
rule("record: by name, not by place; a field only one has", [O("write", "re1", field="a", v="1"), cmp("re1", "re2", same=False, diff=3)], found, D(("a", "value"), a=["x"], b=["y"]))
rule("record: fields inside fields", [O("write", "re1", field="in.p", v="1"), O("write", "re2", field="in.p", v="2"), cmp("re1", "re2")], found, D(("in.p", "value"), a=["x"], b=["y"]))
rule("tensor: within 1e-9 is the same", [cmp("te1", "te2", same=True)], found, SAME)
rule("tensor: cell by cell", [put("te2", [1, 0], 9), cmp("te1", "te2", diff=1)], found, D(([1, 0], "value")))
rule("tensor: a cell without a number differs from one that has one", [O("clear", "te2", at=[0, 1]), cmp("te1", "te2", diff=1)], found, D(([0, 1], "value")))
rule("tensor: two shapes, that is all there is to say", [cmp("te1", "te4", same=False)], found, ("shape", False, [], [], []))
rule("tensor: nothing but a shape on one side", [cmp("te1", "te3", same=True, diff=0)], found, ("shape", True, [], [], []))
rule("tree: by id, not by the order of the children", [cmp("tr1", "tr2", same=True)], found, SAME)
rule("tree: another label, another parent, both, and only one has it", [O("node", "tr1", id="m", set={"label": "M"}), O("node", "tr2", id="n", set={"parent": "m"}), O("node", "tr1", id="k", label="k", parent="r"), O("node", "tr2", id="j", label="j", parent="r"), cmp("tr1", "tr2", diff=4)],
     found, D(("m", "label"), ("n", "parent"), a=["k"], b=["j"]))
rule("tree: label and parent of one node are one place", [O("node", "tr1", id="m", set={"label": "M", "parent": "n"}), cmp("tr1", "tr2", diff=1)], found, D(("m", "both")))
rule("map: by key; a copy is the same as its original", [sp("A", "ma1", "u"), O("copy", item="A", to=["ma2", "u"], **{"as": "A2"}), cmp("ma1", "ma2", same=True)], found, SAME)
rule("map: two items that say the same are the same", [sp("A", "ma1", "u"), sp("A9", "ma2", "u"), cmp("ma1", "ma2", same=True)], found, SAME)
rule("map: a copy of a thing without a label", [sp("bare", "ma1", "u"), O("copy", item="bare", to=["ma2", "u"], **{"as": "b2"}), cmp("ma1", "ma2", same=True)], found, SAME)
rule("map: another item, one more, another order", [sp("A", "ma1", "u"), sp("B", "ma2", "u"), cmp("ma1", "ma2", diff=1)], found, D(("u", "items")))
rule("map: the same two the other way round", [sp("A", "ma1", "u"), O("copy", item="A", to=["ma2", "u"], **{"as": "A2"}), sp("B", "ma1", "u"), O("copy", item="B", to=["ma2", "u"], **{"as": "B2"}), O("move", item="B2", to=["ma2", "u"], front=True), cmp("ma1", "ma2", diff=1)], found, D(("u", "items")))
rule("map: a copy that has been changed since", [sp("A", "ma1", "u"), O("copy", item="A", to=["ma2", "u"], **{"as": "A2"}), O("set", item="A2", set={"tag": "x"}), cmp("ma1", "ma2", diff=1)], found, D(("u", "items")))
rule("map: a future with a value and one without", [sp("G", "ma1", "u"), sp("G2", "ma2", "u"), O("resolve", item="G", v="7"), cmp("ma1", "ma2", diff=1)], found, D(("u", "items")))
rule("map: a row only one has", [cmp("ma1", "ma3", diff=2)], found, D(a=["v"], b=["z"]))
rule("another comparison takes the place of the first", [cmp("ar1", "ar2"), cmp("tr1", "tr2")], lambda s: (s["compare"]["a"], s["compare"]["b"]), ("tr1", "tr2"))
rule("taken away", [cmp("ar1", "ar2"), O("uncompare")], found, None)
for name, ops in (("a cell is written", [cmp("ar1", "ar2"), put("ar2", 1, "x")]), ("a cell is emptied", [put("ar1", 1, "x"), cmp("ar1", "ar2"), O("clear", "ar1", at=1)]), ("a field is written", [cmp("re1", "re2"), O("write", "re1", field="in.q", v="3")]),
                  ("a tensor is worked out anew", [cmp("te1", "te2"), O("add", "te2", **{"from": ["te1", "te1"]})]), ("a tensor gets another shape", [cmp("te3", "te1"), O("reshape", "te3", shape=[4])]), ("a node goes", [cmp("tr1", "tr2"), O("unnode", "tr1", id="n")]),
                  ("a node gets another label", [cmp("tr1", "tr2"), O("node", "tr2", id="n", set={"label": "N"})]), ("an item comes to a row", [cmp("ma1", "ma2"), sp("A", "ma2", "v")]), ("an item goes", [sp("A", "ma1", "u"), cmp("ma1", "ma2"), O("gone", item="A")]),
                  ("an item in a row is changed", [sp("A", "ma1", "u"), cmp("ma1", "ma2"), O("set", item="A", set={"tag": "x"})])):
    rule("no longer holds: " + name, ops, found, None)
for name, ops in (("a third one is changed", [cmp("te1", "te2"), put("te3", [0, 0], 1)]), ("the same value is written again", [put("ar1", 0, "x"), cmp("ar1", "ar2"), put("ar1", 0, "x")]), ("a field is unfolded", [cmp("re1", "re2"), O("zoom", "re1", field="in")]),
                  ("a part is framed", [cmp("te1", "te2"), O("slice", "te1", id="s", dim=0, **{"from": 0, "to": 0})]), ("a node gets a tag", [cmp("tr1", "tr2"), O("node", "tr1", id="m", set={"tag": "t"})])):
    rule("still holds: " + name, ops, lambda s: s["compare"] is not None, True)
refused("compare: two types", [cmp("ar1", "tr1")], "ar1 is a array and tr1 is a tree; only two of the same type can be compared")
refused("compare: a type that cannot be", [cmp("t", "s")], "a thread cannot be compared (only array, record, tensor, tree, map)")
refused("compare: with itself", [cmp("ar1", "ar1")], "a and b are both ar1")
refused("compare: an unknown entity", [cmp("ar1", "zz")], "two entities of this scene; got zz")
refused("compare: with what?", [O("compare", a="ar1")], "two entities of this scene; got None")
refused("compare: arrays of two shapes", [cmp("ar1", "ar3")], "ar1 has 2 x 2 cells and ar3 has 1 x 4; they must have the same shape")
refused("compare: the same, thinks the scene", [put("ar1", 0, "x"), cmp("ar1", "ar2", same=True)], "ar1 and ar2 are not the same, and the scene expects same: True")
refused("compare: not the same, thinks the scene", [cmp("ar1", "ar2", same=False)], "ar1 and ar2 are the same, and the scene expects same: False")
refused("compare: another count", [put("ar1", 0, "x"), cmp("ar1", "ar2", same=False, diff=2)], "differ in 1 places, and the scene expects 2")
refused("compare: nothing to count between two shapes", [cmp("te1", "te4", same=False, diff=2)], "different shapes, so there are no places to count")
refused("compare: expect says something else", [O("compare", a="ar1", b="ar2", expect=True)], "expect takes same (true or false) and diff")
refused("compare: expect with an unknown word", [cmp("ar1", "ar2", equal=True)], "expect takes same (true or false) and diff")
refused("uncompare: twice", [O("uncompare"), O("uncompare")], "nothing is compared right now")
refused("uncompare: it was dropped already", [cmp("ar1", "ar2"), put("ar1", 0, "x"), O("uncompare")], "nothing is compared right now")

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
