// The rules of the scene tools are written twice: replay_scene in build_zoom.py (what the validator believes) and init / apply in
// template/zoom.html (what the reader sees). This plays the same random scenes through both and compares the state after every single step.
// The scenes are made in Python: random ops, of which only those the validator accepts are kept. Fixed seeds, so every run is the same.
// Usage: node tests/toolbox_parity.mjs
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');
const root = dirname(dirname(fileURLToPath(import.meta.url))), RUNS = 40;

const PY = String.raw`
import json, random, sys
sys.path.insert(0, sys.argv[1])
import build_zoom as z
RUNS = int(sys.argv[2])
O = lambda op, ent=None, **k: dict({"op": op}, **(dict(k, ent=ent) if ent else k))
box = lambda i, typ, w=600, h=400, **k: dict({"id": i, "type": typ, "title": i, "x": 0, "y": 0, "w": w, "h": h}, **k)
WHO = ["w1", "w2", "w3", "a", "b", "c"]                       # three threads, three items
PEOPLE = [box(i, "thread") for i in WHO[:3]] + [box("ext", "external")]
ITEMS = {i: {"label": i} for i in "abcdef"}
SPAWN = [O("spawn", item=i, at=["ext"]) for i in "abcdef"]
A = "abcdefghijklmnopqrst"

# per tool: r -> (entities, items, setup, make(r) -> a random op, legal or not)
def stack(r):
    return [box("s", "stack"), box("s2", "stack")] + PEOPLE, ITEMS, SPAWN, lambda r: r.choice(
        [O("move", item=r.choice("abcdef"), to=[r.choice(["s", "s", "s2", "ext"])]), O("gone", item=r.choice("abcdef")), O("spawn", item=r.choice("abcdef"), at=["s"])])
def counter(r):
    n = lambda: r.randint(0, 4)
    return [box("n1", "counter", value=r.randint(0, 5)), box("n2", "counter")], {}, [], lambda r: r.choice(
        [O("count", r.choice(["n1", "n2"]), by=r.randint(-2, 3)), O("count", "n1", set=n()), O("transfer", **{"from": "n1", "to": "n2", "n": 1 + n()}),
         O("transfer", **{"from": "n2", "to": "n1", "n": 1 + n()}), O("cas", r.choice(["n1", "n2"]), expect=n(), set=n()), O("cas", "n1", expect=n(), set=n())])
def lock(r):
    kind = r.choice(["mutex", "rw", "rw", "spin", "permits"])
    e = box("l", "lock", **({"permits": 2} if kind == "permits" else {"kind": kind}))
    return [e] + PEOPLE, ITEMS, SPAWN, lambda r: r.choice(
        [O("acquire", "l", who=r.choice(WHO), **({"mode": r.choice("rrw")} if kind == "rw" else {})), O("release", "l", who=r.choice(WHO))])
def bell(r):
    kind = r.choice(["cond", "event", "latch"])
    return [box("b1", "bell", kind=kind, **({"count": r.randint(1, 5)} if kind == "latch" else {}))] + PEOPLE, ITEMS, SPAWN, lambda r: r.choice(
        [O("wait", "b1", who=r.choice(WHO))] * 3 + [O("ring", "b1"), O("ring", "b1", all=True), O("reset", "b1"), O("state", r.choice(WHO[:3]), s="idle", on="x")])
def channel(r):
    many = r.random() < .5
    e = box("c1", "channel", cap=r.choice([0, 0, 1, 2]), **{"from": ["w1", "w2"] if many else "w1", "to": ["w3", "ext"] if many else "w3"})
    who = lambda L: {"who": r.choice(L)} if many or r.random() < .3 else {}
    return [e] + PEOPLE, ITEMS, SPAWN, lambda r: r.choice(
        [O("send", "c1", item=r.choice("abcdef"), **who(["w1", "w2"]))] * 6 + [O("recv", "c1", **who(["w3", "ext"]))] * 6 + [O("move", item=r.choice("abcdef"), to=["ext"])] + ([O("close", "c1")] if r.random() < .3 else []))
def future(r):
    f = lambda: r.choice(["f1", "f2"])
    return PEOPLE, dict(ITEMS, f1={"label": "f1", "kind": "future"}, f2={"label": "f2", "kind": "future"}), SPAWN + [O("spawn", item=i, at=["ext"]) for i in ("f1", "f2")], lambda r: r.choice(
        [O("await", item=f(), who=r.choice(WHO))] * 6 + [O("then", item=f(), label="cb%d" % r.randint(1, 9))] * 3 + [O("resolve", item=f(), v="1"), O("reject", item=f(), v="no"), O("gone", item=f()), O("spawn", item=f(), at=["ext"]), O("move", item=f(), to=["w1"])])
def timer(r):
    return [box("t", "timer", kind=r.choice(["once", "every"]))], {}, [], lambda r: r.choice(
        [O("arm", "t", **{"for": "%d s" % r.randint(1, 9)}), O("tick", "t", left=r.choice([0, .25, .5, .75])), O("tick", "t", left=.5), O("fire", "t"), O("cancel", "t")])
def gate(r):
    if r.random() < .5:
        of = r.randint(1, 6)
        return [box("g", "gate", votes={"of": of, "need": r.randint(1, of)})] + PEOPLE, ITEMS, SPAWN, lambda r: r.choice([O("vote", "g", who=r.choice(WHO), yes=r.random() < .5)] * 9 + [O("reset", "g")])
    rules = [{"id": i, "a": "x", "b": "y", "cmp": r.choice(list(z.CMP))} for i in "mno"[:r.randint(1, 3)]]
    return [box("g", "gate", rules=rules)], {}, [], lambda r: r.choice([O("check", "g", rule=r.choice(rules)["id"], a=r.randint(1, 3), b=r.randint(1, 3))] * 9 + [O("reset", "g")])
def version(r):
    v = lambda: "v%d" % r.randint(0, 5)
    return [box("v", "version", versions=[{"id": "v0", "label": "0"}, {"id": "v1", "label": "1"}], current=r.choice(["v0", "v1"]))] + PEOPLE, ITEMS, SPAWN, lambda r: r.choice(
        [O("fork", "v", id=v(), label="x", **{"from": v()}), O("edit", "v", id=v(), label="y%d" % r.randint(1, 9)), O("edit", "v", id=v(), note="n"), O("swap", "v", to=v()), O("pin", "v", id=v(), who=r.choice(WHO)),
         O("unpin", "v", id=v(), who=r.choice(WHO)), O("drop", "v", id=v()), O("drop", "v", id=v())])
def linked(r):
    i = lambda: r.choice(A[:9])
    return [box("L", "list", h=600, double=r.random() < .5, nodes=[{"id": q, "label": q} for q in A[:r.randint(0, 4)]])] + PEOPLE, ITEMS, SPAWN, lambda r: r.choice(
        [O("insert", "L", id=i(), label="x", after=i())] * 2 + [O("insert", "L", id=i(), label="x", at=r.choice(["head", "tail"])), O("remove", "L", id=i()), O("tofront", "L", id=i()), O("tofront", "L", id=i()),
         O("node", "L", id=i(), set={"note": "n%d" % r.randint(1, 9)}), O("move", item="a", to=["L", i()]), O("move", item="a", to=["ext"])])
def skiplist(r):
    lv, i, k = r.randint(1, 5), lambda: r.choice(A[:10]), lambda: r.choice([r.randint(-2, 12), r.randint(-2, 12), 2.5])
    keys = sorted(r.sample(range(12), r.randint(0, 5)))
    return [box("S", "skiplist", levels=lv, nodes=[{"id": A[j], "key": q, "h": r.randint(1, lv)} for j, q in enumerate(keys)])], {}, [], lambda r: r.choice(
        [O("find", "S", key=k())] * 5 + [O("insert", "S", id=i(), key=k(), h=r.randint(1, lv), label="x")] * 4 + [O("remove", "S", id=i())] * 2 + [O("find", "S", off=True)])
def heap(r):
    kind, i, k = r.choice(["min", "max"]), lambda: r.choice(A), lambda: r.randint(1, 6)   # few different keys: many ties
    more = r.choice([4, 9])
    keys = sorted([k() for _ in range(r.randint(0, 13))], reverse=kind == "max")
    return [box("H", "heap", kind=kind, items=[{"id": A[j], "key": q} for j, q in enumerate(keys)])], {}, [], lambda r: r.choice(
        [O("push", "H", id=i(), key=k())] * more + [O("pop", "H"), O("pop", "H"), O("rekey", "H", id=i(), key=k()), O("rekey", "H", id=i(), key=k()), O("remove", "H", id=i())])
def hashtable(scheme):
    def make(r):
        n, key = r.randint(2, 6), lambda: r.choice(A[:9])
        hashes = {q: r.randint(0, 11) for q in A}
        e = box("T", "hashtable", buckets=n, scheme=scheme, entries=[{"key": q, "value": "0", "hash": hashes[q]} for q in r.sample(A[:9], r.randint(0, n))])
        def op(r):
            q = key()
            return r.choice([O("insert", "T", key=q, value=str(r.randint(1, 99)), hash=hashes[q])] * 5 + [O("remove", "T", key=q)] * 4 + [O("find", "T", key=q, hash=hashes[q])] * 4 + [O("find", "T", off=True)] + ([O("rehash", "T", buckets=r.randint(3, 14))] if r.random() < .3 else []))
        return [e], {}, [], op
    return make

def buffer(full):
    def make(r):
        n = r.randint(2, 5)
        more = r.choice([3, 5])                                   # some runs fill up, others run dry
        return [box("R", "ring", slots=n, full=full)] + PEOPLE, ITEMS, SPAWN, lambda r: r.choice([O("enq", "R", v="v%d" % r.randint(1, 99), **({"who": r.choice(WHO)} if r.random() < .5 else {}))] * more + [O("deq", "R")] * 3)
    return make
def places(r):
    n, i = r.choice([5, 12, 40]), lambda: r.choice(A[:7])
    return [box("R", "ring", slots=n, cursors=[{"id": "c", "at": 0}])], {}, [], lambda r: r.choice(
        [O("place", "R", id=i(), at=r.randrange(n), label="x", **({"kind": r.choice(["node", "node", "key"])} if r.random() < .8 else {}))] * 4 + [O("unplace", "R", id=i())] * 2
        + [O("find", "R", **{"from": r.randrange(n)})] * 5 + [O("find", "R", off=True), O("cursor", "R", id="c", at=r.randrange(n)), O("enq", "R", v="1"), O("deq", "R")])
def log(full):
    def make(r):
        B, lo = r.choice([4, 8, 16]), r.choice([0, 0, 6])
        e = box("G", "log", range=[lo, 400], cursors=[{"id": "c", "at": lo}], **({"blockSize": B, "onFull": full} if full else {}))
        def op(r):
            to = r.choice([lo, r.randint(lo, 120), r.randint(lo, 120)])
            if r.random() < .6:                                   # aim: at a place where a record starts, or the end
                g = op.scene and replay(op.scene)[0]["ent"]["G"]
                to = r.choice([q["segs"][0][0] for q in g["recs"]] + [g["end"]] * (1 + len(g["recs"]))) if g else to
            return r.choice([O("append", "G", id="r%d" % r.randint(1, 40), size=r.choice([1, 2, 3, B - 1, B, B, 2 * B + 1, r.randint(1, 3 * B)]), label="x")] * 4 + [O("truncate", "G", to=to)] * 2 + [O("cursor", "G", id="c", at=to)] * 3)
        op.scene = None
        return [e], {}, [], op
    return make
def record(r):
    sub = [{"id": "p", "label": "p", "size": 3}, {"id": "q", "label": "q", "size": 5}]
    F = [{"id": "a", "label": "a", "size": 4}, {"id": "b", "label": "b", "size": 8, "fields": sub}, {"id": "c", "label": "c", "size": 8, "fields": sub}]
    return [box("D", "record", fields=F, cursors=[{"id": "c", "at": 0}])], {}, [], lambda r: r.choice(
        [O("write", "D", field=r.choice(["a", "b", "b.p", "b.q", "c.p", "c.q"]), v=r.choice(["", "1", "22", 7]))] * 5 + [O("zoom", "D", field=r.choice("bc")), O("zoom", "D", off=True), O("cursor", "D", id="c", at=r.randint(0, 20))])
def callstack(r):
    i, k = lambda: r.choice(A[:9]), lambda: r.choice(["x", "y"])
    return [box("C", "callstack", frames=[{"id": q, "fn": q, "vars": {"x": 0}} for q in A[:r.randint(0, 3)]])], {}, [], lambda r: r.choice(
        [O("call", "C", id=i(), fn="f", **({"vars": {k(): r.randint(1, 9)}} if r.random() < .5 else {}))] * 7 + [O("return", "C"), O("return", "C", v="r%d" % r.randint(1, 9)), O("return", "C", v=r.randint(1, 9), into=k()), O("local", "C", k=k(), v=r.randint(1, 9)), O("local", "C", k=k(), v="t"),
         O("throw", "C", v="E", catch=i()), O("throw", "C", v="E", catch=i())] + ([O("throw", "C", v="E")] if r.random() < .5 else []))

def tensor(r):
    n, k, m = r.randint(1, 4), r.randint(2, 4), r.randint(2, 5)
    v = lambda: r.choice([r.randint(-3, 9), round(r.uniform(-2, 2), 2), r.uniform(-1, 1)])
    def T(i, *shape):
        def vals(s):
            return [vals(s[1:]) for _ in range(s[0])] if s else v()
        return box(i, "tensor", shape=list(shape), **({"values": vals(shape)} if r.random() < .8 else {}))
    L = [T("A", n, k), T("B", k, m), T("C", n, m), T("D", n, m), T("P", n, 1), T("Q", n, m - 1), T("m1", m), T("n1", n), T("k1", k), T("cube", 2, n, m), T("free", 2, 3, 2), T("two", 2 * n, m)]
    names = [e["id"] for e in L]
    size = {e["id"]: e["shape"] for e in L}
    def op(r):
        a, d = r.choice(names), r.randint(0, 2)
        at = lambda i: [r.randrange(q) for q in size[i]]
        i = r.randint(0, 5)
        return r.choice([O("take", r.choice(["C", "D"]), dim=0, index=i, into="m1"), O("take", r.choice(["C", "D"]), dim=1, index=i, into="n1"), O("take", "cube", dim=0, index=r.randint(0, 1), into=r.choice("CD")), O("take", a, dim=d, index=i, into=r.choice(names)),
                         O("split", "C", dim=1, into=r.choice([["P", "Q"], ["Q", "P"]])), O("split", "two", dim=0, into=["C", "D"]), O("concat", "D", dim=1, **{"from": r.choice([["P", "Q"], ["Q", "P"]])}), O("concat", "two", dim=0, **{"from": r.choice([["C", "D"], ["D", "D"]])}),
                         O("add", "C", **{"from": ["C", "D"]}), O("add", r.choice("CD"), broadcast=True, **{"from": [r.choice("CD"), "m1"]}), O("add", "cube", broadcast=True, **{"from": ["cube", "m1"]}), O("matmul", "C", **{"from": ["A", "B"]}), O("matmul", "D", **{"from": ["A", "B"]}),
                         O("reshape", "free", shape=r.choice([[2, 3, 2], [3, 4], [12], [4, 3], [1, 12], [6, 2], [2, 2, 3]])), O("reshape", "free", shape=[r.randint(1, 6), r.randint(1, 6)]), O("put", a, at=at(a), v=v()), O("put", "free", at=[r.randint(0, 3) for _ in range(r.randint(1, 3))], v=v()), O("clear", a, at=at(a)), O("clear", "C", at=at("C")), O("clear", "D", at=at("D")), O("clear", "cube", at=at("cube")),
                         O("slice", a, id="s", dim=d, **{"from": r.randint(0, 2), "to": r.randint(0, 3)}), O("slice", "free", id=r.choice("st"), dim=d, **{"from": 0, "to": 0}), O("slice", "C", id="s", dim=1, **{"from": 0, "to": 1}), O("slice", "C", id="s", off=True), O("slice", "C", id="s", off=True), O("slice", "free", id="s", off=True)])
    return L, {}, [], op
def dist(r):
    n, few = r.randint(2, 11), r.random() < .6                    # few different values: many ties
    ids = A[:n]
    v = lambda: r.choice([0, 1, 1.5, 2]) if few else round(r.uniform(-4, 6), 2)
    e = box("S", "dist", items=[{"id": i, "label": i, "v": v()} for i in ids])
    def op(r):
        us = [r.random(), 0, .5, .25, .999999]
        x = op.scene and replay(op.scene)[0]["ent"]["S"]
        if x and x["prob"]:                                       # aim at the borders between two bars
            t = 0
            for q in x["bars"]:
                if not q["cut"]:
                    t += q["v"]
                    us += [t, round(t, 6), t - 1e-6, t + 1e-6]
        us = [u for u in us if 0 <= u < 1]
        ps, t = [min(1, u) for u in us if u > 0], 0
        if x and x["prob"]:                                       # and at what the highest ones make together
            for q in sorted((q["v"] for q in x["bars"] if not q["cut"]), reverse=True):
                t += q
                ps += [min(1, t), min(1, round(t, 12))] * 2
        return r.choice([O("score", "S", id=r.choice(ids), v=v())] * 5 + [O("scale", "S", div=r.choice([.5, .7, 1.3, 2]))] * 2 + [O("cut", "S", top=r.randint(1, n + 1))] + ([O("softmax", "S")] if r.random() < .5 else []) + [O("cut", "S", p=r.choice(ps))] * 2 + [O("pick", "S", how="max")] * 2 + [O("pick", "S", u=r.choice(us))] * 9)
    op.scene = None
    return [e], {}, [], op
def buckets(mode):
    def make(r):
        marks = sorted(r.sample([.5, 1, 2, 3, 4, 8, 16, 33, 64], r.randint(1, 6)))
        ratio = r.choice([None, 1, 1.5, 2, 3])
        v = lambda: r.choice([r.choice(marks), r.randint(1, 80), r.randint(1, 12), round(r.uniform(.1, 9), 2), r.choice(marks) / (ratio or 2)])
        return [box("K", "buckets", h=600, marks=marks, mode=mode, **({"maxRatio": ratio} if ratio else {}))], {}, [], lambda r: r.choice([O("land", "K", id=r.choice(A[:12]), v=v())] * 3 + [O("remove", "K", id=r.choice(A[:12]))] * 2)
    return make
def graph(kind):
    def make(r):
        n = r.randint(2, 7)
        ids, pairs = list(A[:n]), []
        r.shuffle(ids)
        for _ in range(r.randint(1, 2 * n)):
            p = sorted(r.sample(A[:n], 2)) if kind != "cyclic" else [r.choice(ids), r.choice(ids)]
            if p not in pairs:
                pairs.append(p)
        e = box("G", "graph", 2400, 2400, dir=r.choice(["LR", "TB"]), nodes=[{"id": i, "label": i} for i in ids], edges=pairs, **({"cyclic": True} if kind == "cyclic" else {"order": kind}))
        i = lambda: r.choice(A[:n + 2])
        return [e], {}, [], lambda r: r.choice([O("visit", "G", id=i())] * 9 + [O("edge", "G", **{"from": i(), "to": i()})] * 5 + [O("edge", "G", off=True, **{"from": i(), "to": i()})] * 5 + [O("sort", "G")] * 2 + [O("find", "G", cycle=True)] * 3
            + [O("find", "G", off=True), O("node", "G", id=i(), label="x"), O("node", "G", id=i(), set={"note": "n%d" % r.randint(1, 9), "color": "c3"}), O("unnode", "G", id=i()), O("unnode", "G", id=i()), O("mark", "G", ids=[i(), i()], color="c5", label="x"), O("mark", "G", ids=[i()])] + ([O("mark", "G", off=True)] if r.random() < .5 else []))
    return make

def loop(r):
    n = r.randint(3, 8)
    e = box("L", "loop", 1200, 900, stations=[{"id": i, "label": i} for i in A[:n]], **({"by": "w1"} if r.random() < .5 else {}))
    return [e, box("l", "lock"), box("ext", "external")] + [box("w1", "thread")], {}, [], lambda r: r.choice([O("advance", "L")] * 8 + [O("advance", "L", to=r.choice(A[:n]))] * 6 + [O("acquire", "l", who=r.choice(["w1", "ext"])), O("release", "l", who=r.choice(["w1", "ext"]))] + ([O("break", "L")] if r.random() < .15 else []))
def pipeline(**kind):
    def make(r):
        n = r.randint(2, 7)
        e = box("P", "pipeline", 2400, 400, stages=[{"id": i, "label": i} for i in A[:n]], **kind)
        def op(r):
            i = {} if r.random() < .25 else {"item": r.choice("abcdef")}
            return r.choice([O("advance", "P", **i)] * 9 + [O("turn", "P", **i)] * 2 + [O("move", item=r.choice("abcdef"), to=[r.choice(["ext", "s"])])] * 5 + ([O("gone", item=r.choice("abcdef"))] if r.random() < .3 else []) + [O("spawn", item=r.choice("abcdef"), at=["ext"])])
        return [e, box("s", "stack")] + PEOPLE, ITEMS, SPAWN, op
    return make
def dispatch(by):
    def make(r):
        n = r.randint(2, 6)
        B = [{"id": i, "label": i} for i in A[:n]]
        if by == "match":
            for q in B:
                lo = r.randint(0, 9)
                q["when"] = {"lo": lo, "hi": lo + r.randint(1, 4)} if r.random() < .5 else r.sample([0, 1, 2.5, 3, "x", "y", "z"], r.randint(1, 3))
            if r.random() < .6:
                q = r.choice(B)
                del q["when"]
                q["default"] = True
        e = box("D", "dispatch", 2400, 400, by=by, branches=B, **({} if by == "round" else {"key": "k"}))
        def op(r):
            k = r.choice([0, 1, 2, 2.5, 3, 5, 9, 12, "x", "y", "z", "q"])
            own = {"key": "u%d" % (r.randint(0, 9)), "hash": r.randint(0, 40)} if by == "hash" else {"key": k} if by == "match" or r.random() < .2 else {}
            return r.choice([O("choose", "D", **own)] * 3 + [O("choose", "D", item=r.choice("abcdef"), **own)] * 4 + [O("move", item=r.choice("abcdef"), to=["ext"]), O("gone", item=r.choice("abcdef")), O("spawn", item=r.choice("abcdef"), at=["ext"])])
        return [e] + PEOPLE, ITEMS, SPAWN, op
    return make
def machine(r):
    n = r.randint(2, 8)
    T = [{"from": i, "to": r.choice(A[:n]), "on": "p"} for i in A[:n]]   # a way out of every state (no final one: that would only cut the walk short), then some more
    for _ in range(r.randint(0, 12 - n)):
        t = {"from": r.choice(A[:n]), "to": r.choice(A[:n]), "on": r.choice("pqrs")}
        if not any(q["from"] == t["from"] and q["on"] == t["on"] for q in T):
            T.append(t)
    return [box("M", "statemachine", 2400, 2400, start=r.choice(A[:n]), states=[{"id": i, "label": i} for i in A[:n]], transitions=T)], {}, [], lambda r: r.choice(
        [O("go", "M", on=r.choice("pqrs")), O("go", "M", to=r.choice(A[:n])), O("go", "M", on=r.choice("pqrs"), to=r.choice(A[:n]))])

def replay(sc, upto=None):
    R = z.Report()
    return z.replay_scene(sc, R, upto), R.err

out = []
for ti, (tool, make) in enumerate([("stack", stack), ("counter", counter), ("lock", lock), ("bell", bell), ("channel", channel), ("future", future), ("timer", timer), ("gate", gate), ("version", version),
                                   ("list", linked), ("skiplist", skiplist), ("heap", heap), ("hashtable · chain", hashtable("chain")), ("hashtable · probe", hashtable("probe")),
                                   ("ring · error", buffer("error")), ("ring · overwrite", buffer("overwrite")), ("ring · places", places), ("log · split", log("split")), ("log · pad", log("pad")), ("log · no blocks", log(None)),
                                   ("record", record), ("callstack", callstack), ("tensor", tensor), ("dist", dist), ("buckets · up", buckets("up")), ("buckets · down", buckets("down")), ("graph · topo", graph("topo")), ("graph · reverse", graph("reverse")), ("graph · cyclic", graph("cyclic")),
                                   ("loop", loop), ("pipeline · plain", pipeline()), ("pipeline · onion", pipeline(onion=True)), ("pipeline · exclusive", pipeline(exclusive=True)), ("pipeline · exclusive onion", pipeline(onion=True, exclusive=True)),
                                   ("dispatch · match", dispatch("match")), ("dispatch · hash", dispatch("hash")), ("dispatch · round", dispatch("round")), ("statemachine", machine)]):
    for run in range(RUNS):
        r = random.Random(1000 * ti + run)
        ents, items, setup, op = make(r)
        sc = {"entities": ents, "items": items, "wires": [], "setup": setup, "steps": []}
        assert not replay(sc)[1], (tool, run, replay(sc)[1])
        want, tries = r.randint(10, 30), 0
        while len(sc["steps"]) < want and tries < 600:
            tries += 1
            if hasattr(op, "scene"):
                op.scene = sc
            sc["steps"].append({"text": "t", "beats": [[op(r)]]})
            if replay(sc)[1]:
                sc["steps"].pop()
        out.append({"tool": tool, "run": run, "scene": sc, "states": [json.loads(json.dumps(replay(sc, n)[0])) for n in range(len(sc["steps"]) + 1)]})
print(json.dumps(out))
`;
const runs = JSON.parse(execFileSync('python3', ['-c', PY, root, String(RUNS)], {maxBuffer: 1 << 30}));

// both sides in one shape. Optional fields that were never given are null in Python and absent in JS: neither is kept
const bare = v => Array.isArray(v) ? v.map(q => q ?? null).map(bare) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter(k => v[k] != null).sort().map(k => [k, bare(v[k])])) : v;
const pick = (x, ...ks) => Object.fromEntries(ks.map(k => [k, x[k]]));
const FIELDS = {thread: ['state', 'on'], lock: ['held', 'waitq'], bell: ['waitq', 'rung', 'left'], channel: ['sendq', 'recvq', 'closed'], timer: ['armed', 'left', 'for', 'fired'], gate: ['res', 'votes', 'verdict'], version: ['pins'],
  list: ['nodes'], skiplist: ['nodes', 'found'], heap: ['items', 'swaps'], hashtable: ['buckets', 'entries', 'slots', 'found'],
  ring: ['slots', 'r', 'w', 'len', 'places', 'found', 'cur'], log: ['recs', 'pads', 'start', 'end', 'cur'], record: ['vals', 'open', 'cur'], callstack: ['frames', 'last'],
  tensor: ['shape', 'vals', 'slices'], dist: ['bars', 'prob', 'pick'], buckets: ['drops'], graph: ['nodes', 'edges', 'layer', 'order', 'visited', 'marks', 'found'],
  loop: ['at', 'round', 'skipped', 'stopped'], pipeline: ['mark'], dispatch: ['last', 'counts', 'next'], statemachine: ['cur', 'last']};
// numbers that were worked out (sums, products, exp) may differ in the last digits: equal when within 1e-9
const same = (a, b) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 : a && b && typeof a === 'object' && typeof b === 'object' ? Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => k in b && same(a[k], b[k])) : a === b;
const shape = (sc, ent, hand, pile, vs, n, fut, seats) => bare({hand, fut, ents: Object.fromEntries(sc.entities.map(e => [e.id, {...pick(ent[e.id], ...(FIELDS[e.type] || [])), ...((e.type === 'channel' || e.type === 'stack') && {pile: pile(e.id)}), ...(e.type === 'version' && {vs: vs(e.id)}), ...(e.type === 'counter' && {n: n(e.id)}), ...((e.type === 'pipeline' || e.type === 'dispatch') && {seats: seats(e)})}]))});
const ver = v => pick(v, 'id', 'label', 'note', 's');
const fromPy = (sc, s) => shape(sc, s.ent, s.hand, id => s.ent[id].buf || s.stacks[id], id => Object.values(s.ent[id].vs).map(ver), id => s.counts[id], s.fut,
  e => e.type === 'dispatch' ? s.ent[e.id].parked : Object.fromEntries(Object.entries(s.ent[e.id].inside).map(([i, p]) => [i, p.dir + '.' + p.stage])));
const fromJs = (sc, s) => { const hand = {}; for (const k in s.loc) for (const i of s.loc[k]) hand[i] = k.split('/')[0];
  return shape(sc, s.ent, hand, id => s.loc[id + '/hand'] || [], id => s.ent[id].vs.map(ver), id => s.ent[id].n, Object.fromEntries(Object.entries(s.item).filter(([, v]) => v.fut).map(([k, v]) => [k, v.fut])),
    e => Object.fromEntries(Object.entries(s.loc).filter(([k]) => k.startsWith(e.id + '/')).flatMap(([k, L]) => L.map(i => [i, k.slice(e.id.length + 1)])))); };

const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-links.json'), 'utf8')), f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-parity-')), 'page.html');
writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/')));
const b = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? {executablePath: process.env.CANVAS_TEST_CHROMIUM} : {});
const p = await b.newPage(); await p.goto('file://' + f); await p.waitForTimeout(500);
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + got)); ok ? pass++ : fails++; };

const stats = {}, see = (k, n = 1) => stats[k] = (stats[k] || 0) + n;
for (const tool of [...new Set(runs.map(r => r.tool))]) {
  const mine = runs.filter(r => r.tool === tool); let bad = 0, steps = 0, first = '';
  for (const {run, scene, states} of mine) {
    let snaps; try { snaps = await p.evaluate(sc => __zoom.replay(sc), scene); } catch (e) { bad++; first ||= `run ${run}: the page failed: ${e.message}`; continue; }
    for (let n = 0; n < states.length; n++) { steps++;
      const A = fromPy(scene, states[n]), C = fromJs(scene, snaps[n]), a = JSON.stringify(A), c = JSON.stringify(C);
      if (a !== c && same(A, C)) see('numbers that differ in the last digits only');
      if (a !== c && !same(A, C)) { bad++; first ||= `run ${run}, after step ${n}\n  entities ${JSON.stringify(scene.entities)}\n  ops ${scene.steps.slice(0, n).map(s => JSON.stringify(s.beats[0][0])).join('\n      ')}\n  python ${a}\n  page   ${c}`; break; }
      // which corners the random scenes really got into
      const op = n && scene.steps[n - 1].beats[0][0], x = op && states[n].ent[op.ent], was = op && states[n - 1].ent[op.ent]; if (!op) continue;
      if (x?.waitq?.length > 1) see(tool + ': two in the queue'); if (x?.sendq?.length) see('channel: a sender waits'); if (x?.recvq?.length) see('channel: a receiver waits'); if (op.op === 'close') see('channel: closed');
      if (op.op === 'cas') see(states[n - 1].counts[op.ent] === op.expect ? 'cas: goes in' : 'cas: fails'); if (op.op === 'drop') see('version: dropped');
      if ((op.op === 'resolve' || op.op === 'reject') && states[n - 1].fut[op.item].waiters.length > 1) see('future: wakes several'); if (op.op === 'gone' && tool === 'stack') see('stack: gone from it');
      if (x?.verdict) see('gate: ' + x.verdict); if (op.op === 'fire') see('timer: fired');
      if (tool === 'heap') { if (x.swaps.length > 1) see('heap: several swaps'); if (op.op === 'pop' && was.items.length > 3 && was.items[1].key === was.items[2].key) see('heap: equal children'); if (x.items.length === 15) see('heap: full'); }
      if (tool === 'skiplist' && op.op === 'find' && !op.off) see(x.found.hit ? 'skiplist: found' : 'skiplist: not found');
      if (tool.startsWith('hashtable')) { if (op.op === 'find' && !op.off) { see(`${tool}: ${x.found.hit ? 'found' : 'not found'}`); if (x.slots && x.found.path.some((s, i) => i && s < x.found.path[i - 1])) see('probe: a search goes round the end'); if (x.slots && x.found.path.some(s => x.slots[s] && x.slots[s].key === null)) see('probe: a search passes a tombstone'); }
        if (op.op === 'rehash') { see(tool + ': rehash'); if (was.slots?.some(s => s && s.key === null)) see('probe: rehash drops tombstones'); }
        if (op.op === 'insert' && was.slots && x.slots.some((s, i) => s?.key === op.key && was.slots[i] && was.slots[i].key === null)) see('probe: a tombstone used again'); if (op.op === 'insert' && was.entries.some(q => q.key === op.key)) see(tool + ': a value changed'); if (x.slots && x.entries.length === x.buckets) see('probe: full'); }
      if (tool === 'list' && op.op === 'tofront' && was.nodes[0].id === op.id) see('list: tofront of the first');
      if (tool.startsWith('ring')) { const n = x.slots.length; if (op.op === 'enq') { if (x.w === 0) see(tool + ': writing goes round'); if (was.len === n) see(tool + ': the oldest is overwritten'); if (x.len === n) see(tool + ': full'); } if (op.op === 'deq') { if (x.r === 0) see(tool + ': reading goes round'); if (!x.len) see(tool + ': empty again'); }
        if (x.found) see(x.found.at === x.found.from ? 'ring: found where it starts' : x.found.at < x.found.from ? 'ring: a search goes round the end' : 'ring: found further on'); if (was.found && !x.found && op.op !== 'find') see('ring: the way is cleared'); if (new Set(x.places.map(p => p.at)).size < x.places.length) see('ring: two at one position'); }
      if (tool.startsWith('log')) { const B = scene.entities[0].blockSize, last = x.recs[x.recs.length - 1]; if (op.op === 'append') { if (last.segs.length > 1) see(tool + ': cut in two'); if (last.segs.length > 2) see(tool + ': over three blocks'); if (B && x.end % B === 0) see(tool + ': a block exactly full'); if (x.pads.length > was.pads.length) see(tool + ': padded'); if (B && was.end % B === 0 && last.segs.length === 1) see(tool + ': starts a block'); }
        if (op.op === 'truncate') { see(tool + ': truncated'); if (!x.recs.length && was.recs.length) see(tool + ': truncated to the end'); if (x.pads.length < was.pads.length) see('log · pad: padding goes too'); } if (op.op === 'cursor') see(tool + ': a cursor moves'); }
      if (tool === 'record') { if (op.op === 'write') see(op.v === '' ? 'record: cleared' : op.field.includes('.') ? 'record: a nested field' : 'record: written'); if (op.op === 'zoom') see(op.off ? 'record: folded' : was.open && was.open !== op.field ? 'record: another one unfolded' : 'record: unfolded'); }
      if (tool === 'callstack') { if (op.op === 'throw') see(op.catch ? x.last.gone.length > 1 ? 'callstack: caught further down' : 'callstack: caught right below' : 'callstack: nobody catches it'); if (op.op === 'return') see('into' in op ? 'callstack: return into' : !x.frames.length ? 'callstack: the last one returns' : 'callstack: return'); if (op.op === 'local') see('callstack: local'); if (x.frames.length > 5) see('callstack: deep'); }
      if (tool === 'tensor') { const E = states[n].ent, full = i => Object.keys(E[i].vals).length === E[i].shape.reduce((a, b) => a * b, 1), some = i => Object.keys(E[i].vals).length > 0;
        if (op.op === 'add' || op.op === 'matmul') see(`tensor: ${op.op}${op.broadcast ? ' one row' : ''} ${some(op.ent) ? 'with numbers' : 'only the shape'}`); if (op.op === 'take') { see('tensor: take from dim ' + op.dim); if (some(op.into) && !full(op.into)) see('tensor: take with holes'); }
        if (['split', 'concat', 'reshape', 'put', 'clear'].includes(op.op)) see('tensor: ' + op.op); if (op.op === 'slice') see(op.off ? 'tensor: slice off' : 'tensor: slice'); if (op.op === 'reshape' && Object.keys(was.slices).length) see('tensor: reshape drops the frames'); }
      if (tool === 'dist') { const live = was.bars.filter(q => !q.cut), top = Math.max(...live.map(q => q.v)); if (op.op === 'softmax') see(live.length < was.bars.length ? 'dist: softmax after a cut' : 'dist: softmax'); if (op.op === 'scale') see('dist: scale');
        if (op.op === 'cut') { const kept = x.bars.filter(q => !q.cut).length; see(op.top ? was.prob ? 'dist: cut top of probabilities' : 'dist: cut top of scores' : 'dist: cut p'); if (kept < live.length) { const v = was.bars.filter((q, i) => !q.cut && !x.bars[i].cut).map(q => q.v), w = was.bars.filter((q, i) => !q.cut && x.bars[i].cut).map(q => q.v); if (w.includes(Math.min(...v))) see('dist: cut between equals'); } if (op.p) { const s = [...live].sort((a, b) => b.v - a.v).slice(0, kept).reduce((a, q) => a + q.v, 0); if (Math.abs(s - op.p) < 1e-9) see('dist: cut p exactly enough'); } }
        if (op.op === 'pick') { if (op.how) see(live.filter(q => q.v === top).length > 1 ? 'dist: highest of equals' : 'dist: highest'); else { see('dist: by u'); let s = 0; for (const q of live) { s += q.v; if (Math.abs(s - op.u) < 1e-9) see('dist: u right on a border'); else if (Math.abs(s - op.u) < 2e-6) see('dist: u next to a border'); } if (x.pick.id !== live[0].id) see('dist: by u, not the first'); } } }
      if (tool.startsWith('buckets') && op.op === 'land') { const q = x.drops[x.drops.length - 1]; see(`${tool}: ${q.mark == null ? 'no mark' : !q.ok ? 'too much' : q.mark === q.v ? 'exactly' : 'the next one'}`); if (q.ok && scene.entities[0].maxRatio > 1 && q.mark / q.v === scene.entities[0].maxRatio) see(tool + ': just within the ratio'); }
      if (tool.startsWith('graph')) { if (op.op === 'edge') see(tool + (op.off ? ': an edge goes' : ': an edge comes')); if (op.op === 'sort') see(String(x.order) === String(x.nodes.map(q => q.id)) ? 'graph: sorted as declared' : 'graph: sorted otherwise'); if (op.op === 'visit') see(tool + ': visit'); if (op.op === 'find' && !op.off) see(x.found.cycle ? x.found.cycle.length > 1 ? 'graph: a cycle' : 'graph: a cycle of one' : 'graph: no cycle');
        if (op.op === 'unnode') see('graph: a node goes'); if (op.op === 'mark') see(op.off ? 'graph: mark off' : 'graph: mark'); if (Math.max(...Object.values(x.layer)) > 2) see('graph: four layers'); if (was.found && !x.found && op.op !== 'find') see('graph: the cycle is forgotten'); if (was.order && !x.order) see('graph: the order is forgotten'); }
      if (tool === 'loop' && op.op === 'advance') { const n = scene.entities[0].stations.length, on = scene.entities[0].stations.map(q => q.id), i = on.indexOf(was.at), k = on.indexOf(x.at); see('loop: ' + (i < 0 ? op.to && k ? 'starts further on' : 'starts' : x.round > was.round ? i === n - 1 && !k ? 'goes round' : k === i ? 'a whole round' : k ? 'back into the middle' : 'continue' : k > i + 1 ? 'skips ahead' : 'one further')); if (was.skipped.length && x.skipped.length > was.skipped.length && x.round === was.round) see('loop: skips twice'); }
      if (op.op === 'break') see('loop: left');
      if (tool.startsWith('pipeline')) { const S = scene.entities[0].stages, P = q => q ? q.inside[op.item] || (op.item ? null : q.mark) : null, a = P(was || states[n - 1].ent.P), c = P(states[n].ent.P), who = op.item ? '' : ' without an item';
        if (op.op === 'advance') { see(tool + (a ? ': one further' : ': in') + who); if (a?.dir === 'in' && c.dir === 'out') see(tool + ': round at the innermost'); if (Object.values(x.inside).filter(q => q.stage === c.stage && q.dir === c.dir).length === 3) see(tool + ': three side by side'); }
        if (op.op === 'turn') see(tool + ': turned' + who); if (op.op === 'move' && a && !c) see(tool + ': out at the end'); if (op.op === 'gone' && a) see(tool + (a.stage === S[S.length - 1].id ? ': gone at the last' : ': gone half way')); }
      if (tool.startsWith('dispatch')) { const B = scene.entities[0].branches; if (op.op === 'choose') { const q = B.find(q => q.id === x.last.branch); see(tool + (op.item ? ': with an item' : ': without an item')); if (tool.endsWith('match')) see('dispatch · match: ' + (q.default ? 'the default' : Array.isArray(q.when) ? 'a value' : 'a range')); if (tool.endsWith('round') && !x.next) see('dispatch · round: round again'); if (Object.values(x.parked).filter(b => b === q.id).length === 2) see(tool + ': two on a branch'); if (op.item && was.parked[op.item]) see(tool + ': chosen again'); }
        if (op.op === 'move' && states[n - 1].ent.D.parked[op.item]) see(tool + ': moved on'); }
      if (tool === 'statemachine') { see(op.on === undefined ? 'statemachine: by to' : op.to === undefined ? 'statemachine: by on' : 'statemachine: by both'); if (x.last.from === x.last.to) see('statemachine: to itself'); } }
  }
  check(`${tool}: ${mine.length} scenes, ${steps} states, the same on both sides`, !bad && mine.length === RUNS && mine.every(r => r.scene.steps.length >= 10), bad ? `${bad} scenes differ; the first: ${first}` : 'too few or too short');
}
const CORNERS = ['lock: two in the queue', 'bell: two in the queue', 'channel: a sender waits', 'channel: a receiver waits', 'channel: closed', 'cas: goes in', 'cas: fails', 'version: dropped', 'future: wakes several', 'stack: gone from it', 'gate: open', 'gate: shut', 'gate: wait', 'timer: fired',
  'heap: several swaps', 'heap: equal children', 'heap: full', 'skiplist: found', 'skiplist: not found', 'list: tofront of the first', ...['chain', 'probe'].flatMap(s => ['found', 'not found', 'rehash', 'a value changed'].map(k => `hashtable · ${s}: ${k}`)),
  'probe: a search goes round the end', 'probe: a search passes a tombstone', 'probe: a tombstone used again', 'probe: rehash drops tombstones', 'probe: full',
  ...['error', 'overwrite'].flatMap(s => ['writing goes round', 'reading goes round', 'full', 'empty again'].map(k => `ring · ${s}: ${k}`)), 'ring · overwrite: the oldest is overwritten', 'ring: found where it starts', 'ring: a search goes round the end', 'ring: found further on', 'ring: the way is cleared', 'ring: two at one position',
  ...['split', 'pad'].flatMap(s => ['a block exactly full', 'starts a block', 'truncated', 'truncated to the end', 'a cursor moves'].map(k => `log · ${s}: ${k}`)), 'log · split: cut in two', 'log · split: over three blocks', 'log · pad: padded', 'log · pad: padding goes too', 'log · no blocks: truncated',
  'record: written', 'record: cleared', 'record: a nested field', 'record: unfolded', 'record: another one unfolded', 'record: folded', ...['caught further down', 'caught right below', 'nobody catches it', 'return into', 'the last one returns', 'return', 'local', 'deep'].map(k => 'callstack: ' + k),
  ...['add with numbers', 'add only the shape', 'add one row with numbers', 'matmul with numbers', 'matmul only the shape', 'take from dim 0', 'take from dim 1', 'take with holes', 'split', 'concat', 'reshape', 'put', 'clear', 'slice', 'slice off', 'reshape drops the frames'].map(k => 'tensor: ' + k),
  ...['softmax', 'softmax after a cut', 'scale', 'cut top of scores', 'cut top of probabilities', 'cut p', 'cut p exactly enough', 'cut between equals', 'highest', 'highest of equals', 'by u', 'by u, not the first', 'u right on a border', 'u next to a border'].map(k => 'dist: ' + k),
  'buckets · up: no mark', 'buckets · up: too much', 'buckets · up: exactly', 'buckets · up: the next one', 'buckets · up: just within the ratio', 'buckets · down: no mark', 'buckets · down: exactly', 'buckets · down: the next one',
  ...['topo', 'reverse', 'cyclic'].flatMap(k => ['visit', 'an edge comes', 'an edge goes'].map(q => `graph · ${k}: ${q}`)), ...['sorted as declared', 'sorted otherwise', 'a cycle', 'a cycle of one', 'no cycle', 'a node goes', 'mark', 'mark off', 'four layers', 'the cycle is forgotten', 'the order is forgotten'].map(k => 'graph: ' + k),
  ...['starts', 'starts further on', 'one further', 'skips ahead', 'skips twice', 'goes round', 'continue', 'a whole round', 'back into the middle', 'left'].map(k => 'loop: ' + k),
  ...['plain', 'onion', 'exclusive', 'exclusive onion'].flatMap(k => ['in', 'one further', 'one further without an item', 'out at the end', 'gone half way'].map(q => `pipeline · ${k}: ${q}`)), ...['onion', 'exclusive onion'].flatMap(k => ['round at the innermost', 'turned', 'turned without an item'].map(q => `pipeline · ${k}: ${q}`)), 'pipeline · plain: three side by side',
  ...['match', 'hash', 'round'].flatMap(k => ['with an item', 'without an item', 'two on a branch', 'chosen again', 'moved on'].map(q => `dispatch · ${k}: ${q}`)), ...['a value', 'a range', 'the default'].map(k => 'dispatch · match: ' + k), 'dispatch · round: round again', ...['by on', 'by to', 'by both', 'to itself'].map(k => 'statemachine: ' + k)];
const missed = CORNERS.filter(k => !(stats[k] >= 5)); check(`the scenes get into every one of ${CORNERS.length} corner cases, at least 5 times each`, !missed.length, JSON.stringify(missed.map(k => [k, stats[k] || 0])));
await b.close();
console.log(`states whose numbers differ in the last digits only (within 1e-9): ${stats['numbers that differ in the last digits only'] || 0}`);
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
