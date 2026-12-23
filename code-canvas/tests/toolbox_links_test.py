#!/usr/bin/env python3
"""链表、跳表、堆、哈希表的契约：键落在哪、查找走哪条路、谁上浮谁下沉由重放按规矩算出来；不合规矩的操作报 ERROR。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox-links.json").read_text(encoding="utf-8"))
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
    extra = [box("li", "list", 0, 500, 130, nodes=[{"id": i, "label": i} for i in ("a", "b", "c")]),
             box("sk", "skiplist", 600, 600, 200, levels=3, nodes=[{"id": "n%d" % k, "key": k, "h": h} for k, h in ((10, 1), (20, 3), (30, 1), (40, 2), (50, 1))]),
             box("mi", "heap", 1300, 300, 260, items=[{"id": "h%d" % i, "key": k} for i, k in enumerate((1, 3, 3, 7, 4, 5, 9))]),
             box("ma", "heap", 1700, 300, 260, kind="max", items=[{"id": "h%d" % i, "key": k} for i, k in enumerate((9, 8, 8, 2, 4))]),
             box("ch", "hashtable", 2100, 400, 260, buckets=4, entries=[{"key": "p", "value": "1", "hash": 1}, {"key": "q", "value": "2", "hash": 5}, {"key": "r", "value": "3", "hash": 2}]),
             box("pr", "hashtable", 2600, 400, 260, buckets=4, scheme="probe", entries=[{"key": "p", "value": "1", "hash": 3}, {"key": "q", "value": "2", "hash": 7}]),
             box("em", "heap", 3100, 300, 260, items=[]), box("num", "counter", 3500, 190, 104), box("ext", "external", 3800, 150, 120),
             box("tr", "tree", 4000, 300, 260, nodes=[{"id": "t", "label": "t"}])]
    for e in extra:
        for k, val in fields.get(e["id"], {}).items():
            e.pop(k, None) if val is None else e.update({k: val})
    sc["entities"] += extra
    sc["items"]["it"] = {"label": "it"}
    sc["steps"].append({"text": "t", "focus": ["li"], "beats": [[{"op": "spawn", "item": "it", "at": ["ext"]}], list(ops)]})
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
check("the scene source is the scene in the fixture", json.loads((ROOT / "scenes/toolbox-links.json").read_text(encoding="utf-8")) == GOOD["scene"])
check("the untouched lab has no errors", not errors(lab()), errors(lab())[:3])
bad = []
for n in range(len(GOOD["scene"]["steps"]) + 1):
    s = build_zoom.replay_scene(GOOD["scene"], build_zoom.Report(), n)["ent"]
    keys = [sorted(q["key"] for q in s["idx"]["entries"]), sorted("k" + q["id"][1:] for q in s["lru"]["nodes"]), sorted(q["label"] for q in s["exp"]["items"])]
    if n not in (4, 8) and keys[0] != keys[2] or keys[0] != keys[1]:   # after steps 4 and 8 the expiry is still to be written down
        bad.append((n, keys))
check("the demo: index, list and heap hold the same keys after every step", not bad, bad)

# ---- list
ids = lambda ent: lambda s: [n["id"] for n in s[ent]["nodes"]]
ins = lambda i="d", **k: O("insert", "li", id=i, label=i, **k)
rule("list: insert after a node", [ins(after="b")], ids("li"), ["a", "b", "d", "c"])
rule("list: insert after the last one", [ins(after="c")], ids("li"), ["a", "b", "c", "d"])
rule("list: insert at the head", [ins(at="head")], ids("li"), ["d", "a", "b", "c"])
rule("list: insert at the tail", [ins(at="tail")], ids("li"), ["a", "b", "c", "d"])
rule("list: insert into an empty one", [ins(at="tail")], ids("li"), ["d"], li={"nodes": []})
rule("list: remove joins its neighbours", [O("remove", "li", id="b")], ids("li"), ["a", "c"])
rule("list: remove down to nothing, and start again", [O("remove", "li", id=i) for i in "abc"] + [ins("a", at="head")], ids("li"), ["a"])
rule("list: tofront", [O("tofront", "li", id="c")], ids("li"), ["c", "a", "b"])
rule("list: tofront of the one in front", [O("tofront", "li", id="a")], ids("li"), ["a", "b", "c"])
rule("list: node changes what it names", [O("node", "li", id="b", set={"note": "n", "color": "c3"})], lambda s: s["li"]["nodes"][1], {"id": "b", "label": "b", "note": "n", "color": "c3"})
refused("list: insert an id that is there", [ins("b", at="head")], "li already has b")
refused("list: insert after nothing", [ins(after="z")], "li has no z to come after")
refused("list: neither after nor at", [ins()], "needs either after (a node) or at")
refused("list: both after and at", [ins(after="a", at="head")], "needs either after (a node) or at")
refused("list: at is head or tail", [ins(at="middle")], "needs either after (a node) or at")
refused("list: insert needs a label", [O("insert", "li", id="d", at="head")], "needs a label")
refused("list: remove what is not there", [O("remove", "li", id="z")], "li has no z")
refused("list: tofront of what is not there", [O("tofront", "li", id="z")], "li has no z")
refused("list: change what is not there", [O("node", "li", id="z", set={"label": "x"})], "li has no z")
refused("list: a node has no parent", [O("node", "li", id="a", set={"parent": "b"})], "with label / note / color only")
refused("list: node only changes, it does not add", [O("node", "li", id="a", label="x")], "node on a list needs set")
refused("list: find is not for a list", [O("find", "li", key=1)], "find needs ent to be skiplist or hashtable")
refused("list: starts with two of the same id", [], "have the same id", li={"nodes": [{"id": "a", "label": "a"}, {"id": "a", "label": "b"}]})
refused("list: needs nodes", [], "list needs nodes", li={"nodes": None})
refused("list: every node needs a label", [], "every node needs a label", li={"nodes": [{"id": "a"}]})
refused("list: double is true or false", [], "double is true or false", li={"double": "yes"})
refused("list: more nodes than there is room for", [ins("d%d" % i, at="tail") for i in range(4)], "li is too low for 6 nodes in 2 rows")
rule("list: a second row fits when it is tall enough", [ins("d%d" % i, at="tail") for i in range(4)], lambda s: len(s["li"]["nodes"]), 7, li={"h": 190})
sit = lambda *at: {"op": "move", "item": "it", "to": list(at)}
rule("list: an item can sit on a node, and the node can go once it has left", [sit("li", "b"), sit("li", "a"), O("remove", "li", id="b")], ids("li"), ["a", "c"])
refused("list: an item needs a node that is there", [sit("li", "z")], "list li needs a node that exists")
refused("list: an item needs a node", [sit("li")], "list li needs a node that exists")
refused("list: a node goes while an item sits on it", [sit("li", "b"), O("remove", "li", id="b")], "it still sits on node b of li")

# ---- skip list
find = lambda key, **k: O("find", "sk", key=key, **k)
found = lambda ent: lambda s: s[ent]["found"] and (s[ent]["found"]["path"], s[ent]["found"]["hit"])
H = None
rule("skiplist: find walks right while it can, else down", [find(40, expect=True)], found("sk"), ([[H, 3], ["n20", 3], ["n20", 2], ["n40", 2], ["n40", 1]], True))
rule("skiplist: at the bottom it goes one by one", [find(30, expect=True)], found("sk"), ([[H, 3], ["n20", 3], ["n20", 2], ["n20", 1], ["n30", 1]], True))
rule("skiplist: a key that is not there: it stops in front of the gap", [find(45, expect=False)], found("sk"), ([[H, 3], ["n20", 3], ["n20", 2], ["n40", 2], ["n40", 1]], False))
rule("skiplist: smaller than all: straight down the head", [find(5)], found("sk"), ([[H, 3], [H, 2], [H, 1]], False))
rule("skiplist: larger than all", [find(99)], found("sk"), ([[H, 3], ["n20", 3], ["n20", 2], ["n40", 2], ["n40", 1], ["n50", 1]], False))
rule("skiplist: find in an empty one", [find(1, expect=False)], found("sk"), ([[H, 3], [H, 2], [H, 1]], False), sk={"nodes": []})
add = lambda key, h=2, i="new", **k: O("insert", "sk", id=i, key=key, h=h, **k)
level = lambda l: lambda s: [n["id"] for n in s["sk"]["nodes"] if n["h"] >= l]
for key, want in ((5, 0), (25, 2), (60, 5)):
    rule("skiplist: %d goes in at place %d" % (key, want), [add(key)], lambda s: [n["key"] for n in s["sk"]["nodes"]].index(key), want)
rule("skiplist: insert joins every level it reaches, and only those", [add(25)], lambda s: [level(l)(s) for l in (1, 2, 3)],
     [["n10", "n20", "new", "n30", "n40", "n50"], ["n20", "new", "n40"], ["n20"]])
rule("skiplist: a search afterwards goes over the new node", [add(25), find(30)], found("sk"), ([[H, 3], ["n20", 3], ["n20", 2], ["new", 2], ["new", 1], ["n30", 1]], True))
rule("skiplist: remove", [O("remove", "sk", id="n20")], lambda s: [level(l)(s) for l in (1, 3)], [["n10", "n30", "n40", "n50"], []])
rule("skiplist: the path stays through ops on others", [find(30), O("count", "num", by=1), O("tofront", "li", id="c")], lambda s: s["sk"]["found"]["hit"], True)
for name, op in (("insert", add(25)), ("remove", O("remove", "sk", id="n10")), ("find off", O("find", "sk", off=True))):
    rule("skiplist: %s clears the path" % name, [find(30), op], found("sk"), None)
refused("skiplist: expected there, and it is not", [find(45, expect=True)], "find 45: it is not in sk, and the scene expects True")
refused("skiplist: expected missing, and it is there", [find(40, expect=False)], "find 40: it is in sk, and the scene expects False")
refused("skiplist: find needs a number", [find("40")], "needs key, a number")
refused("skiplist: insert a key that is there", [add(30)], "sk already has key 30")
refused("skiplist: insert an id that is there", [add(25, i="n10")], "sk already has n10")
refused("skiplist: a tower higher than there are levels", [add(25, h=4)], "h must be a whole number from 1 to 3")
refused("skiplist: a tower of nothing", [add(25, h=0)], "h must be a whole number from 1 to 3")
refused("skiplist: remove what is not there", [O("remove", "sk", id="z")], "sk has no z")
node = lambda key, h=1, i=None: {"id": i or "n%d" % key, "key": key, "h": h}
refused("skiplist: starts out of order", [], "sorted by key", sk={"nodes": [node(3), node(1)]})
refused("skiplist: starts with a key twice", [], "sorted by key", sk={"nodes": [node(3), node(3, i="x")]})
refused("skiplist: starts with a tower too high", [], "from 1 to levels", sk={"nodes": [node(3, 4)]})
refused("skiplist: needs levels", [], "needs levels", sk={"levels": None})
refused("skiplist: too narrow for its nodes", [add(k, 1, "x%d" % k) for k in range(1, 6)], "sk is too narrow for 9 nodes", sk={"w": 340})

# ---- heap
keys = lambda ent: lambda s: [q["key"] for q in s[ent]["items"]]
hid = lambda ent: lambda s: [q["id"] for q in s[ent]["items"]]
push = lambda ent, key, i="new": O("push", ent, id=i, key=key)
rule("heap: push sifts up as far as it has to", [push("mi", 2)], lambda s: (keys("mi")(s), s["mi"]["swaps"]), ([1, 2, 3, 3, 4, 5, 9, 7], [[7, 3], [3, 1]]))
rule("heap: push of the smallest goes to the top", [push("mi", 0)], lambda s: hid("mi")(s)[0], "new")
rule("heap: push does not pass an equal parent", [push("mi", 7)], lambda s: (hid("mi")(s)[3], s["mi"]["swaps"]), ("h3", []))
rule("heap: pop puts the last one on top, and it sinks", [O("pop", "mi", expect="h0")], keys("mi"), [3, 4, 3, 7, 9, 5])
rule("heap: of two equal children the left one comes up", [O("pop", "mi")], lambda s: (hid("mi")(s)[0], s["mi"]["swaps"][0]), ("h1", [0, 1]))
rule("heap: pop to the end comes out sorted", [O("pop", "mi", expect="h%d" % i) for i in (0, 1, 2, 4, 5, 3, 6)], keys("mi"), [])
rule("heap: it does not sink below an equal child", [O("pop", "mi")], lambda s: (hid("mi")(s), s["mi"]["swaps"]), (["c", "b"], []), mi={"items": [{"id": "a", "key": 1}, {"id": "b", "key": 2}, {"id": "c", "key": 2}]})
rule("heap: max turns the comparison round", [push("ma", 10), O("pop", "ma", expect="new")], keys("ma"), [9, 8, 8, 2, 4])
rule("heap: max, equal children: the left one", [O("pop", "ma", expect="h0")], lambda s: (hid("ma")(s), keys("ma")(s)), (["h1", "h4", "h2", "h3"], [8, 4, 8, 2]))
rule("heap: rekey sifts up", [O("rekey", "mi", id="h3", key=0)], hid("mi"), ["h3", "h0", "h2", "h1", "h4", "h5", "h6"])
rule("heap: rekey sinks", [O("rekey", "mi", id="h0", key=8)], hid("mi"), ["h1", "h4", "h2", "h3", "h0", "h5", "h6"])
rule("heap: rekey that changes nothing", [O("rekey", "mi", id="h1", key=2)], lambda s: (hid("mi")(s), s["mi"]["swaps"]), (["h%d" % i for i in range(7)], []))
rule("heap: remove from the middle: the last one takes its place and sinks", [O("remove", "mi", id="h1")], hid("mi"), ["h0", "h4", "h2", "h3", "h6", "h5"])
rule("heap: remove from the middle: the last one may also have to go up", [O("remove", "mi", id="d")], hid("mi"), ["a", "g", "c", "b", "e", "f"],
     mi={"items": [{"id": i, "key": k} for i, k in zip("abcdefg", (1, 10, 2, 11, 12, 3, 4))]})
rule("heap: remove the last one", [O("remove", "mi", id="h6")], lambda s: (keys("mi")(s), s["mi"]["swaps"]), ([1, 3, 3, 7, 4, 5], []))
rule("heap: up to 15", [push("em", 15 - i, "x%d" % i) for i in range(15)], lambda s: (len(s["em"]["items"]), s["em"]["items"][0]["key"]), (15, 1))
refused("heap: a 16th", [push("em", 1, "x%d" % i) for i in range(16)], "em already holds 15 items")
refused("heap: starts with 16", [], "at most 15 items", em={"items": [{"id": "x%d" % i, "key": 1} for i in range(16)]})
refused("heap: pop from an empty one", [O("pop", "em")], "em is empty")
refused("heap: another one comes out than expected", [O("pop", "mi", expect="h1")], "h0 comes out of mi, and the scene expects h1")
refused("heap: starts as something that is not a heap", [], "h2 (1) belongs above its parent h0 (2)", mi={"items": [{"id": "h0", "key": 2}, {"id": "h1", "key": 3}, {"id": "h2", "key": 1}]})
refused("heap: a min heap is not a max heap", [], "items are not a heap", mi={"kind": "max"})
refused("heap: kind is min or max", [], "kind must be min or max", mi={"kind": "big"})
refused("heap: push an id that is there", [push("mi", 2, "h1")], "mi already has h1")
refused("heap: push needs a key", [O("push", "mi", id="x")], "push needs key, a number")
refused("heap: rekey needs a key", [O("rekey", "mi", id="h1")], "rekey needs key, a number")
refused("heap: rekey what is not there", [O("rekey", "mi", id="z", key=1)], "mi has no z")
refused("heap: remove what is not there", [O("remove", "mi", id="z")], "mi has no z")
refused("heap: insert is not for a heap", [O("insert", "mi", id="z", key=1)], "insert needs ent to be list or skiplist or hashtable")

# ---- hash table
put = lambda ent, key, h, v="v": O("insert", ent, key=key, value=v, hash=h)
look = lambda ent, key, h, **k: O("find", ent, key=key, hash=h, **k)
chain = lambda s: [[q["key"] for q in s["ch"]["entries"] if q["hash"] % s["ch"]["buckets"] == i] for i in range(s["ch"]["buckets"])]
slots = lambda s: [q and (q["key"] or "✕") for q in s["pr"]["slots"]]
rule("chain: hash % buckets, at the end of the chain", [put("ch", "s", 9), put("ch", "t", 0)], chain, [["t"], ["p", "q", "s"], ["r"], []])
rule("chain: a key that is there only gets a new value", [put("ch", "q", 5, "new")], lambda s: (chain(s), s["ch"]["entries"][1]["value"]), ([[], ["p", "q"], ["r"], []], "new"))
rule("chain: remove from the middle of a chain", [put("ch", "s", 9), O("remove", "ch", key="q")], chain, [[], ["p", "s"], ["r"], []])
rule("chain: find compares one by one", [look("ch", "q", 5, expect=True)], found("ch"), ([1, "p", "q"], True))
rule("chain: not found: to the end of the chain", [look("ch", "z", 9, expect=False)], found("ch"), ([1, "p", "q"], False))
rule("chain: not found: an empty bucket", [look("ch", "z", 3)], found("ch"), ([3], False))
rule("chain: rehash puts everything where hash % 8 says", [O("rehash", "ch", buckets=8)], chain, [[], ["p"], ["r"], [], [], ["q"], [], []])
rule("chain: rehash that brings two chains together keeps the order of arrival", [put("ch", "s", 7), put("ch", "t", 13), O("rehash", "ch", buckets=6)], chain, [[], ["s", "t"], ["r"], [], [], ["q"]], ch={"entries": [{"key": "q", "value": "2", "hash": 5}, {"key": "r", "value": "3", "hash": 2}]})
rule("probe: past the end it goes on at 0", [], slots, ["q", None, None, "p"])
rule("probe: insert takes the next free slot", [put("pr", "s", 3)], slots, ["q", "s", None, "p"])
rule("probe: find goes round and compares", [put("pr", "s", 3), look("pr", "s", 3, expect=True)], found("pr"), ([3, 0, 1], True))
rule("probe: a slot never used stops the search", [look("pr", "z", 3, expect=False)], found("pr"), ([3, 0, 1], False))
rule("probe: remove leaves a tombstone", [O("remove", "pr", key="p")], slots, ["q", None, None, "✕"])
rule("probe: a tombstone does not stop the search", [O("remove", "pr", key="p"), look("pr", "q", 7, expect=True)], found("pr"), ([3, 0], True))
rule("probe: a tombstone is used again", [O("remove", "pr", key="p"), put("pr", "s", 7)], slots, ["q", None, None, "s"])
rule("probe: all taken: it looks at each once and gives up", [put("pr", "s", 0), put("pr", "t", 0), look("pr", "z", 1, expect=False)], found("pr"), ([1, 2, 3, 0], False))
rule("probe: all taken, and a key that is there can still change", [put("pr", "s", 0), put("pr", "t", 0), put("pr", "p", 3, "new")], lambda s: s["pr"]["entries"][0]["value"], "new")
rule("probe: rehash: in the order they came, without tombstones", [put("pr", "s", 0), O("remove", "pr", key="p"), put("pr", "t", 7), O("rehash", "pr", buckets=8)], slots, ["s", "t", None, None, None, None, None, "q"])
rule("hashtable: the next op clears the path", [look("ch", "q", 5), put("ch", "s", 9)], found("ch"), None)
rule("hashtable: find off clears the path", [look("ch", "q", 5), O("find", "ch", off=True)], found("ch"), None)
refused("probe: insert when all are taken", [put("pr", k, 0) for k in "stu"], "every slot of pr is taken")
refused("probe: starts with more than there are slots", [], "do not fit in 1 slots", pr={"buckets": 1})
refused("hashtable: expected there, and it is not", [look("ch", "z", 5, expect=True)], "find z: it is not in ch")
refused("hashtable: another hash for the same key", [look("ch", "q", 6)], "the hash of q was 5 before, and is 6 now")
refused("hashtable: another hash than when it was looked for", [look("ch", "z", 6), put("ch", "z", 7)], "the hash of z was 6 before, and is 7 now")
refused("hashtable: another hash after it was removed", [O("remove", "ch", key="q"), put("ch", "q", 9)], "the hash of q was 5 before")
refused("hashtable: remove what is not there", [O("remove", "ch", key="z")], "ch has no z")
refused("hashtable: rehash to as many", [O("rehash", "ch", buckets=4)], "has 4 buckets and needs more")
refused("hashtable: rehash to fewer", [O("rehash", "ch", buckets=2)], "has 4 buckets and needs more")
refused("hashtable: more buckets than fit", [O("rehash", "ch", buckets=16)], "ch is too low for 16 buckets")
refused("hashtable: a hash is a whole number", [put("ch", "z", 1.5)], "hash (a whole number >= 0)")
refused("hashtable: a hash is not negative", [look("ch", "z", -1)], "hash (a whole number >= 0)")
refused("hashtable: insert needs a value", [O("insert", "ch", key="z", hash=1)], "needs a value")
refused("hashtable: starts with a key twice", [], "have the same key", ch={"entries": [{"key": "p", "value": "1", "hash": 1}] * 2})
refused("hashtable: needs buckets", [], "needs buckets", ch={"buckets": 0})
refused("hashtable: scheme is chain or probe", [], "scheme must be chain or probe", ch={"scheme": "open"})

# ---- all of them
for ent, el, gone in (("li", "b", O("remove", "li", id="b")), ("sk", "n20", O("remove", "sk", id="n20")), ("mi", "h0", O("pop", "mi")), ("ch", "q", O("remove", "ch", key="q"))):
    to = {"op": "point", "id": "pt", "from": ["num"], "to": [ent, el]}
    rule("%s: a pointer and a lookup reach one of its elements" % ent, [to, {"op": "lookup", "path": [["num"], [ent, el]]}, {"op": "point", "id": "pt", "off": True}, gone], lambda s: 1, 1)
    refused("%s: a pointer to what is not there" % ent, [dict(to, to=[ent, "zz"])], "names no cell, row, node or entity")
    refused("%s: a lookup through what is not there" % ent, [{"op": "lookup", "path": [["num"], [ent, "zz"]]}], "does not exist at this point")
    refused("%s: an element goes while a pointer is on it" % ent, [to, gone], "pointer pt still points at %s in %s" % (el, ent))
rule("a pointer follows its entry through a rehash", [{"op": "point", "id": "pt", "from": ["ch", "q"], "to": ["li", "b"]}, O("rehash", "ch", buckets=8)], lambda s: s["ch"]["buckets"], 8)
for ent, typ in (("sk", "skiplist"), ("mi", "heap"), ("ch", "hashtable")):
    refused("an item cannot sit in a " + typ, [sit(ent)], "items cannot sit in a " + typ)
for ent in ("li", "sk", "mi", "ch"):
    refused("%s: too small to read" % ent, [], "needs at least", **{ent: {"h": 60}})
refused("insert into something else", [O("insert", "num", id="a")], "insert needs ent to be list or skiplist or hashtable")
refused("remove from something else", [O("remove", "tr", id="t")], "remove needs ent to be list or skiplist or heap or hashtable")
refused("tofront on something else", [O("tofront", "sk", id="n10")], "tofront needs ent to be list")
refused("an op without ent", [{"op": "pop"}], "pop needs ent")
rule("node still works on a tree", [O("node", "tr", id="u", parent="t", label="u"), O("node", "tr", id="u", set={"label": "v"}), O("unnode", "tr", id="u")], lambda s: 1, 1)

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
