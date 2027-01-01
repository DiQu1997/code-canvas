// Random scenes for the tests that play the scene rules: made in Python, random ops of which only those the validator accepts are kept.
// Fixed seeds, so every run is the same. Each entry: {tool, run, scene, states} - states is what replay_scene in build_zoom.py says after every step.
import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
const root = dirname(dirname(fileURLToPath(import.meta.url)));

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

# per tool: r -> (entities, items, setup, make(r) -> a random op, legal or not[, wires])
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

# copies, broadcasts, borrows. A few ids for the copies, so that they meet; the ones a fanout makes are used like any other
FANS = ["q", "t", "e"]                                        # a queue, a stack and an external that wires lead away from
def shared(r, more):
    ends, W = ["w1", "w2", "s", "q", "t", "e", "ext"], []
    for i in range(r.randint(3, 9)):
        W.append({"id": "k%d" % i, "a": [r.choice(FANS), "r"], "b": [r.choice(ends), "l"], "kind": "data", **({"hidden": True} if r.random() < .3 else {})})
    E = [box("q", "queue"), box("t", "stack"), box("e", "external"), box("s", "stack"), box("c1", "channel", cap=1, **{"from": "w1", "to": "w2"}), box("l", "lock")] + PEOPLE
    items = dict(ITEMS, d1={"label": "D1"}, f1={"label": "f1", "kind": "future"})
    copies = ["c1x", "c2x", "d1"]
    known = lambda: r.choice(list("abc" * 4) + ["f1"] + copies * 2 + ["%s@%s" % (r.choice(["a", "b", "c", "c1x", "f1"]), r.choice(ends)) for _ in range(6)])
    def op(r):
        return r.choice([O("move", item=known(), to=[r.choice(ends)])] * 4 + [O("gone", item=known())] * 3 + [O("spawn", item=r.choice("abc"), at=[r.choice(FANS)])] * 3 + [O("wire", id=r.choice(W)["id"], show=r.random() < .6)] * 2
                        + [O("set", item=known(), set={"tag": "t%d" % r.randint(1, 9)}), O("resolve", item="f1", v="1"), O("send", "c1", item=known()), O("recv", "c1")] + more(r, known, ends, copies, W))
    return E, items, [O("spawn", item=i, at=[r.choice(FANS)]) for i in "abc"] + [O("spawn", item="f1", at=["e"])], op, W
def copying(r):
    return shared(r, lambda r, known, ends, copies, W: [O("copy", item=known(), to=[r.choice(ends)], **{"as": r.choice(copies)})] * 14 + [O("resolve", item="f1", v="1"), O("copy", item="f1", to=[r.choice(ends)], **{"as": r.choice(copies)})] * 3)
def fanning(r):
    some = lambda W: {"wires": [w["id"] for w in r.sample(W, r.randint(0, 2))]} if r.random() < .3 else {}
    return shared(r, lambda r, known, ends, copies, W: [O("fanout", item=known(), **dict(some(W), **({"keep": True} if r.random() < .4 else {})))] * 14)
def lending(r):
    who = lambda known: r.choice(["w1", "w2", "ext", known(), "c", "c"])
    return shared(r, lambda r, known, ends, copies, W: [O("borrow", item=r.choice(["a", "b", known()]), who=who(known), **({"mut": True} if r.random() < .3 else {})) for _ in range(9)] + [O("unborrow", item=r.choice(["a", "b", known()]), who=who(known)) for _ in range(9)]
                  + [O("fanout", item="c"), O("gone", item="c"), O("move", item="c", to=[r.choice(FANS)])] * 4 + [O("fanout", item=r.choice("abc"), keep=True), O("copy", item=r.choice("abc"), to=["ext"], **{"as": "c1x"}), O("acquire", "l", who=r.choice(["w1", "a"]))])

# calls to another machine: from threads and from an external (which can have several under way), to a thread that calls on itself, along a wire that comes and goes
def calling(dedup):
    def make(r):
        W = [{"id": k, "a": [a, "r"], "b": [b, "l"], "kind": "ipc", **({"dedup": True} if dedup else {})} for k, a, b in (("k1", "w1", "srv"), ("k2", "ext", "srv"), ("k3", "srv", "db"), ("k4", "ext", "db"))]
        E = [box("srv", "thread"), box("db", "external"), box("l", "lock")] + PEOPLE
        own = {"c1": "k1", "c2": "k1", "c3": "k2", "c4": "k2", "c5": "k3", "c6": "k4", "c7": "k2", "c8": "k2"}
        def op(r):
            i = r.choice(list(own))
            S = (op.scene and replay(op.scene)[0]["calls"]) or {}
            owing, waiting, quit = [k for k in S if S[k]["owed"]] or [i], [k for k in S if S[k]["caller"] == "wait"] or [i], [k for k in S if S[k]["caller"] == "timeout"] or [i]
            send = lambda i: O("rpc", id=i, wire=own[i], fate=r.choice(["ok", "ok", "dup", "lost"]))
            return r.choice([send(i)] * 6 + [send(r.choice(quit))] * 5 + [O("reply", id=r.choice(owing), fate=r.choice(["ok", "ok", "lost"]))] * 9 + [O("timeout", id=r.choice(waiting))] * 7
                            + [O("wire", id=r.choice(["k1", "k2"]), show=r.random() < .7), O("acquire", "l", who=r.choice(["w1", "srv", "ext"])), O("release", "l", who=r.choice(["w1", "srv", "ext"])), O("state", "w1", s="idle", on="x")])
        op.scene = None
        return E, {}, [], op, W
    return make
# two things side by side, and everything that changes them
SUBS = [{"id": "p", "label": "p", "size": 3}, {"id": "q", "label": "q", "size": 5}]
def comparing(typ):
    def make(r):
        few = lambda: r.choice([1, 1, 1, 2])
        ITM, setup, own = {}, [], {}
        if typ == "array":
            E = [box(i, "array", cols=2, rowsN=2) for i in "XY"]
            own = lambda r, e: r.choice([O("put", e, at=r.randint(0, 3), v=r.choice([1, 1, "1", 1.0, 2, "x"])), O("put", e, at=[r.randint(0, 1), r.randint(0, 1)], v="x"), O("clear", e, at=r.randint(0, 3)), O("batch", e, segs=[["a", r.randint(0, 3)]])])
        if typ == "record":
            a, b, c, d = ({"id": i, "label": i, "size": 8} for i in "abcd")
            E = [box("X", "record", fields=[a, dict(b, fields=SUBS), c]), box("Y", "record", fields=r.choice([[a, dict(b, fields=SUBS), c], [dict(b, fields=SUBS), a, c], [a, b, d]]))]
            own = lambda r, e: r.choice([O("write", e, field=r.choice(["a", "b", "b.p", "b.q", "c", "d"]), v=r.choice(["", 1, 1, "1", 2]))] * 5 + [O("zoom", e, field="b"), O("zoom", e, off=True)])
        if typ == "tensor":
            vals = lambda: [[few() for _ in range(3)] for _ in range(2)]
            E = [box(i, "tensor", shape=[2, 3], **({"values": vals()} if r.random() < .6 else {})) for i in "XY"] + [box("Z", "tensor", shape=[2, 3], values=vals())]
            own = lambda r, e: r.choice([O("put", e, at=[r.randint(0, 1), r.randint(0, 2)], v=r.choice([1, 1 + 1e-12, 1 + 1e-7, 2])), O("clear", e, at=[r.randint(0, 1), r.randint(0, 2)]), O("add", e, **{"from": [r.choice("XYZ"), r.choice("XYZ")]}), O("concat", e, dim=0, **{"from": ["r1", "r2"]}),
                                         O("split", e, dim=0, into=["r1", "r2"]), O("slice", e, id="s", dim=0, **{"from": 0, "to": 0})] + [O("reshape", e, shape=r.choice([[2, 3], [2, 3], [3, 2], [6]]))] * (r.random() < .5))
            E += [box("r1", "tensor", shape=[1, 3]), box("r2", "tensor", shape=[1, 3])]
        if typ == "tree":
            nodes = [{"id": "1", "label": "1"}, {"id": "a", "label": "x", "parent": "1"}, {"id": "b", "label": "y", "parent": "1"}, {"id": "c", "label": "z", "parent": "a"}]
            E = [box(i, "tree", nodes=nodes[:r.randint(3, 4)]) for i in "XY"]
            own = lambda r, e: r.choice([O("node", e, id=r.choice("abcd"), set=r.choice([{"label": r.choice("xyz")}, {"parent": r.choice(["1", "a", "b"])}, {"tag": "t"}, {"label": "x", "parent": "1"}])), O("node", e, id=r.choice("bcd2"), label=r.choice("xyz"), parent=r.choice(["1", "a"])), O("unnode", e, id=r.choice("abcd2"))])
        if typ == "map":
            E = [box("X", "map", rows=[{"id": i, "label": i} for i in "mno"]), box("Y", "map", rows=[{"id": i, "label": i} for i in r.choice(["mno", "onm", "mnk"])]), box("s", "stack"), box("c1", "channel", cap=1, **{"from": "w1", "to": "w2"})] + PEOPLE
            ITM = dict(a={"label": "a"}, b={"label": "a"}, c={"label": "c"}, d={}, f1={"label": "f", "kind": "future"}, d1={"label": "a"}, d2={})
            setup = [O("spawn", item=i, at=["ext"]) for i in ("a", "b", "c", "d", "f1")]
            some = lambda r: r.choice(["a", "b", "c", "d", "a", "b", "d1", "d2", "g1", "f1"])
            own = lambda r, e: r.choice([O("move", item=some(r), to=[e, r.choice("mnok")], **({"front": True} if r.random() < .3 else {}))] * 6 + [O("move", item=some(r), to=["ext"])] + [O("copy", item=some(r), to=[e, r.choice("mno")], **{"as": r.choice(["d1", "d2", "g1"])})] * 3
                                        + [O("set", item=some(r), set=r.choice([{"tag": "t"}, {"tag": ""}, {"done": 1}, {"total": 2}])), O("set", item=some(r), set={"label": r.choice("ac")}), O("set", item=some(r), set={"label": r.choice("ac")}), O("gone", item=some(r)), O("spawn", item=r.choice("abcd"), at=[e, "m"]), O("resolve", item="f1", v="1"), O("send", "c1", item=some(r)), O("recv", "c1")])
        P = "XYZ" if typ == "tensor" else "XY"
        def op(r):
            a, b = r.sample(P, 2)
            return O("compare", a=a, b=b) if r.random() < .4 else O("uncompare") if r.random() < .06 else own(r, r.choice(P))
        return E, ITM, setup, op
    return make

def replay(sc, upto=None):
    R = z.Report()
    return z.replay_scene(sc, R, upto), R.err

out = []
for ti, (tool, make) in enumerate([("stack", stack), ("counter", counter), ("lock", lock), ("bell", bell), ("channel", channel), ("future", future), ("timer", timer), ("gate", gate), ("version", version),
                                   ("list", linked), ("skiplist", skiplist), ("heap", heap), ("hashtable · chain", hashtable("chain")), ("hashtable · probe", hashtable("probe")),
                                   ("ring · error", buffer("error")), ("ring · overwrite", buffer("overwrite")), ("ring · places", places), ("log · split", log("split")), ("log · pad", log("pad")), ("log · no blocks", log(None)),
                                   ("record", record), ("callstack", callstack), ("tensor", tensor), ("dist", dist), ("buckets · up", buckets("up")), ("buckets · down", buckets("down")), ("graph · topo", graph("topo")), ("graph · reverse", graph("reverse")), ("graph · cyclic", graph("cyclic")),
                                   ("loop", loop), ("pipeline · plain", pipeline()), ("pipeline · onion", pipeline(onion=True)), ("pipeline · exclusive", pipeline(exclusive=True)), ("pipeline · exclusive onion", pipeline(onion=True, exclusive=True)),
                                   ("dispatch · match", dispatch("match")), ("dispatch · hash", dispatch("hash")), ("dispatch · round", dispatch("round")), ("statemachine", machine), ("copy", copying), ("fanout", fanning), ("borrow", lending),
                                   ("rpc", calling(False)), ("rpc · dedup", calling(True)), *[("compare · " + t, comparing(t)) for t in z.PAIR_TYPES]]):
    for run in range(RUNS):
        r = random.Random(1000 * ti + run)
        ents, items, setup, op, *wires = make(r)
        sc = {"entities": ents, "items": items, "wires": wires[0] if wires else [], "setup": setup, "steps": []}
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
export const randomScenes = runs => JSON.parse(execFileSync('python3', ['-c', PY, root, String(runs)], {maxBuffer: 1 << 30}));
