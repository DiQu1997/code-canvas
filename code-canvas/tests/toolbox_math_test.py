#!/usr/bin/env python3
"""张量、分布、分档、图的契约：形状对不对得上、落到哪一档、抽到哪一个、谁在谁前面，由重放按规矩算出来；不合规矩的操作报 ERROR。"""
import copy
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build_zoom  # noqa: E402

GOOD = json.loads((ROOT / "tests/fixtures/zoom-toolbox-math.json").read_text(encoding="utf-8"))
results = []


def check(name, ok, detail=""):
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else "  → " + str(detail)))


def errors(spec):
    R = build_zoom.Report()
    build_zoom.validate(spec, R)
    build_zoom.validate_scene(spec, R)
    return R.err


def bars(*vs):
    return [{"id": "abcdefghijkl"[i], "label": "abcdefghijkl"[i], "v": v} for i, v in enumerate(vs)]


def nodes(ids):
    return [{"id": i, "label": i} for i in ids]


def lab(*ops, **fields):
    """The demo scene, then one of every tool in several shapes, then these ops as one more step. `fields`: entity id -> fields to change (None: take it off)."""
    v = copy.deepcopy(GOOD)
    sc, at = v["scene"], [0]

    def box(i, typ, w, h, **k):
        at[0] += w + 50
        return dict({"id": i, "type": typ, "title": i, "x": at[0] - w - 50, "y": 900, "w": w, "h": h}, **k)
    ten = lambda i, *shape, **k: box(i, "tensor", 300, 250, shape=list(shape), **k)
    extra = [ten("m", 2, 3, values=[[1, 2, 3], [4, 5, 6]]), ten("k", 3, 2, values=[[1, 0], [0, 1], [2, 2]]), ten("r3", 3, values=[10, 20, 30]), ten("cube", 2, 2, 3, values=[[[1, 2, 3], [4, 5, 6]], [[7, 8, 9], [10, 11, 12]]]),
             ten("e23", 2, 3), ten("e22", 2, 2), ten("e21", 2, 1), ten("e3", 3), ten("e2", 2), ten("e6", 6), ten("big", 32000, 768), ten("sq", 2, 3, values=[[.5, .5, .5], [1, 1, 1]]),
             box("s", "dist", 300, 240, items=bars(1, 3, 2, 3)), box("eq", "dist", 300, 240, items=bars(4, 4, 4, 4)), box("far", "dist", 300, 240, items=bars(0, 800, -800)),
             box("up", "buckets", 330, 260, marks=[2, 4, 8, 32], maxRatio=2), box("free", "buckets", 330, 260, marks=[2, 4, 8, 32]), box("down", "buckets", 330, 260, marks=[2, 4, 8, 32], mode="down"),
             box("g", "graph", 700, 400, order="topo", nodes=nodes("dcba"), edges=[["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]]),
             box("rev", "graph", 700, 400, order="reverse", nodes=nodes("abc"), edges=[["a", "b"], ["b", "c"]]),
             box("cy", "graph", 700, 400, cyclic=True, nodes=nodes("pqrs"), edges=[["p", "q"], ["q", "r"], ["r", "q"], ["r", "s"], ["s", "p"]]),
             box("num", "counter", 190, 104), box("ext", "external", 150, 120)]
    for e in extra:
        for k, val in fields.get(e["id"], {}).items():
            e.pop(k, None) if val is None else e.update({k: val})
    sc["entities"] += extra
    sc["items"]["it"] = {"label": "it"}
    sc["steps"].append({"text": "t", "focus": ["m"], "beats": [[{"op": "spawn", "item": "it", "at": ["ext"]}], list(ops)]})
    return v


def refused(name, ops, expect, **fields):
    E = errors(lab(*ops, **fields))
    check(name, any(expect in e for e in E), E[:3])


def rule(name, ops, look, want, **fields):
    """The ops are fine, and afterwards look(state of the entities) == want."""
    v = lab(*ops, **fields)
    E = errors(v)
    got = None if E else look(build_zoom.replay_scene(v["scene"], build_zoom.Report())["ent"])
    check(name, not E and got == want, (E[:3], got))


def O(op, ent, **k):
    return dict({"op": op, "ent": ent}, **k)


def grid(ent):
    """The values of a tensor in reading order; None where a cell is empty."""
    def look(s):
        x, out = s[ent], [()]
        for n in x["shape"]:
            out = [a + (i,) for a in out for i in range(n)]
        return [x["vals"].get(",".join(map(str, a))) for a in out]
    return look


near = lambda a, b: len(a) == len(b) and all(abs(p - q) < 1e-9 for p, q in zip(a, b))
check("the whole scene replays with no errors", not errors(GOOD), errors(GOOD)[:3])
check("the scene source is the scene in the fixture", json.loads((ROOT / "scenes/toolbox-math.json").read_text(encoding="utf-8")) == GOOD["scene"])
check("the untouched lab has no errors", not errors(lab()), errors(lab())[:3])
last = build_zoom.replay_scene(GOOD["scene"], build_zoom.Report())["ent"]
ent = {e["id"]: e for e in GOOD["scene"]["entities"]}
ops = build_zoom.scene_ops(GOOD["scene"])
scores = {o["id"]: o["v"] for o in ops if o["op"] == "score"}
check("the demo: the bars get the numbers that stand in the tensor", near(list(scores.values()), grid("a")(last)) and list(scores) == [q["id"] for q in ent["next"]["items"]], (scores, grid("a")(last)))
took = [o["index"] for o in ops if o["op"] == "take" and o["ent"] == "emb"]
puts = {tuple(o["at"]): o["v"] for o in ops if o["op"] == "put"}
check("the demo: what is put into the input is what was taken from the table, and zeros for the padding",
      puts == {(r, c): (ent["emb"]["values"][took[r]] if r < 3 else [0] * 4)[c] for r in range(4) for c in range(4)}, puts)
by_hand = [sum(math.fsum([ent["emb"]["values"][4][k] * ent["w"]["values"][k][j]]) for k in range(4)) + ent["b"]["values"][j] for j in range(6)]
check("the demo: the scores of A by hand", near(by_hand, grid("a")(last)), by_hand)
check("the demo: every number the texts give for a probability is the one worked out", all(
    "%g%%" % float("%.3g" % (q["v"] * 100)) in GOOD["scene"]["steps"][n - 1]["text"]
    for n in (14, 15) for q in build_zoom.replay_scene(GOOD["scene"], build_zoom.Report(), n)["ent"]["next"]["bars"] if q["id"] in ("paris", "rome", "city")))

# ---- tensor
take = lambda e, d, i, to: O("take", e, dim=d, index=i, into=to)
frm = lambda op, e, *L, **k: O(op, e, **dict({"from": list(L)}, **k))
N = None
rule("tensor: only a shape: nothing in it", [], lambda s: s["e23"]["vals"], {})
rule("take: a row", [take("m", 0, 1, "e3")], grid("e3"), [4, 5, 6])
rule("take: a column", [take("m", 1, 2, "e2")], grid("e2"), [3, 6])
rule("take: a layer", [take("cube", 0, 1, "e23")], grid("e23"), [7, 8, 9, 10, 11, 12])
rule("take: a column through all layers", [take("cube", 2, 0, "e22")], grid("e22"), [1, 4, 7, 10])
rule("take: from one that is only a shape: the target is empty again", [take("m", 0, 1, "e3"), take("e23", 0, 1, "e3")], grid("e3"), [N, N, N])
rule("take: what is there comes along, what is empty stays empty", [O("put", "e23", at=[1, 0], v=9), take("e23", 0, 1, "e3")], grid("e3"), [9, N, N])
refused("take: the target has another shape", [take("m", 0, 1, "e2")], "a slice of dim 0 of m [2, 3] has the shape [3], and e2 is [2]")
refused("take: the same number of cells is not enough", [take("cube", 0, 1, "e6")], "has the shape [2, 3], and e6 is [6]")
refused("take: a slice of one dimension is no tensor", [take("r3", 0, 1, "e2")], "has the shape []")
refused("take: an index outside", [take("m", 0, 2, "e3")], "dim 0 of m goes from 0 to 1, and there is no 2")
refused("take: a dim outside", [take("m", 2, 0, "e3")], "no dim 2")
refused("take: into something that is no tensor", [take("m", 0, 0, "num")], "into names num, which is not a tensor")
refused("take: into nothing", [O("take", "m", dim=0, index=0)], "into names None")
sl = lambda e="m", **k: O("slice", e, **dict({"id": "s"}, **k))
rule("slice: framed, moved, given a name, taken off", [sl(dim=0, **{"from": 0, "to": 1}), sl(**{"from": 1}), sl(label="x"), sl("cube", dim=2, **{"from": 0, "to": 0}), sl("cube", off=True)],
     lambda s: (s["m"]["slices"], s["cube"]["slices"]), ({"s": {"dim": 0, "from": 1, "to": 1, "label": "x"}}, {}))
refused("slice: past the end", [sl(dim=1, **{"from": 1, "to": 3})], "1 to 3 is outside dim 1 of m, which goes from 0 to 2")
refused("slice: the wrong way round", [sl(dim=1, **{"from": 2, "to": 1})], "is outside dim 1")
refused("slice: no such dim", [sl(dim=2, **{"from": 0, "to": 0})], "no dim 2")
refused("slice: take off what is not there", [sl(off=True)], "slice s is not on m")
refused("slice: needs an id", [O("slice", "m", dim=0, **{"from": 0, "to": 0})], "slice needs an id")
split = lambda e, d, *L: O("split", e, dim=d, into=list(L))
rule("split: along the columns", [split("m", 1, "e22", "e21")], lambda s: grid("e22")(s) + grid("e21")(s), [1, 2, 4, 5, 3, 6])
rule("split: one dimension", [split("e6", 0, "r3", "e3")], grid("r3"), [N, N, N])
rule("concat: puts it together again", [split("m", 1, "e22", "e21"), frm("concat", "e23", "e22", "e21", dim=1)], grid("e23"), [1, 2, 3, 4, 5, 6])
rule("concat: in the order named", [frm("concat", "e6", "r3", "r3", dim=0)], grid("e6"), [10, 20, 30, 10, 20, 30])
refused("split: the parts are not as much as the whole", [split("m", 1, "e21", "e21")], "into names a tensor twice")
refused("split: sizes do not add up", [split("cube", 0, "e23", "m")], "does not make cube [2, 2, 3]")
refused("split: more than there is", [split("m", 1, "e22", "k")], "[2, 2] + [3, 2] along dim 1 does not make m [2, 3]")
refused("split: too little", [split("e6", 0, "e3", "e2")], "[3] + [2] along dim 0 does not make e6 [6]")
refused("split: the other dimensions have to be the same", [split("k", 0, "e2", "e3")], "does not make k [3, 2]")
refused("split: into one is no split", [split("m", 1, "e23")], "at least two tensors")
refused("concat: sizes do not add up", [frm("concat", "e23", "e22", "e22", dim=1)], "[2, 2] + [2, 2] along dim 1 does not make e23 [2, 3]")
refused("concat: another dimension differs", [frm("concat", "e23", "e22", "r3", dim=1)], "does not make e23")
refused("concat: no such dim", [frm("concat", "e23", "e22", "e21", dim=2)], "no dim 2")
rule("add: cell by cell", [frm("add", "e23", "m", "sq")], grid("e23"), [1.5, 2.5, 3.5, 5, 6, 7])
rule("add: one row to every row", [frm("add", "e23", "m", "r3", broadcast=True)], grid("e23"), [11, 22, 33, 14, 25, 36])
rule("add: one row to every row of every layer", [frm("add", "cube", "cube", "r3", broadcast=True)], grid("cube"), [11, 22, 33, 14, 25, 36, 17, 28, 39, 20, 31, 42])
rule("add: into one of the two", [frm("add", "m", "m", "m")], grid("m"), [2, 4, 6, 8, 10, 12])
rule("add: one of them is only a shape: so is the result", [frm("add", "m", "m", "e23")], grid("m"), [N] * 6)
refused("add: one row without saying so", [frm("add", "e23", "m", "r3")], "write broadcast: true")
refused("add: the row is too short", [frm("add", "e23", "m", "e2", broadcast=True)], "[2, 3] + [2] -> [2, 3]")
refused("add: shapes differ", [frm("add", "e23", "m", "k")], "shapes do not match: [2, 3] + [3, 2] -> [2, 3]")
refused("add: the target has another shape", [frm("add", "e22", "m", "m")], "shapes do not match: [2, 3] + [2, 3] -> [2, 2]")
refused("add: the short one has to come second", [frm("add", "e23", "r3", "m", broadcast=True)], "shapes do not match")
refused("add: two tensors", [frm("add", "e23", "m")], "add needs from, two tensors")
rule("matmul: by hand", [frm("matmul", "e22", "m", "k")], grid("e22"), [7, 8, 16, 17])
rule("matmul: one of them is only a shape: so is the result", [frm("matmul", "e22", "e23", "k")], grid("e22"), [N] * 4)
refused("matmul: the inner sizes differ: all three shapes are named", [frm("matmul", "e22", "m", "m")], "[2, 3] · [2, 3] -> [2, 2]")
refused("matmul: the target has another shape", [frm("matmul", "e23", "m", "k")], "[2, 3] · [3, 2] -> [2, 3]")
refused("matmul: two dimensions each", [frm("matmul", "e2", "m", "r3")], "[2, 3] · [3] -> [2]")
rule("reshape: the same numbers in reading order", [O("reshape", "m", shape=[3, 2])], lambda s: (s["m"]["shape"], grid("m")(s)), ([3, 2], [1, 2, 3, 4, 5, 6]))
rule("reshape: to three dimensions and to one", [O("reshape", "m", shape=[1, 3, 2]), O("reshape", "cube", shape=[12])], lambda s: (s["m"]["vals"]["0,2,1"], grid("cube")(s)), (6, list(range(1, 13))))
rule("reshape: the frames on it are gone", [sl(dim=0, **{"from": 0, "to": 0}), O("reshape", "m", shape=[6])], lambda s: s["m"]["slices"], {})
rule("reshape: afterwards it fits where it did not", [O("reshape", "m", shape=[3, 2]), frm("matmul", "sq", "e23", "k")], lambda s: 1, 1, sq={"shape": [2, 2], "values": None})
refused("reshape: another number of cells", [O("reshape", "m", shape=[2, 2])], "[2, 3] has 6 cells and [2, 2] has 4")
refused("reshape: needs a shape", [O("reshape", "m", shape=[6, 0])], "reshape needs shape")
refused("reshape: no room for it", [O("reshape", "cube", shape=[12, 1])], "too small for the shape [12, 1]", cube={"h": 180})
rule("put and clear", [O("put", "e23", at=[1, 2], v=.25), O("put", "m", at=[0, 0], v=-1), O("clear", "m", at=[1, 1])], lambda s: grid("e23")(s) + grid("m")(s), [N, N, N, N, N, .25, -1, 2, 3, 4, N, 6])
refused("put: as many indices as dimensions", [O("put", "m", at=[1], v=1)], "m has no cell [1]")
refused("put: a flat index is no place in a tensor", [O("put", "m", at=1, v=1)], "m has no cell 1")
refused("put: outside", [O("put", "m", at=[2, 0], v=1)], "m has no cell [2, 0]: its shape is [2, 3]")
refused("clear: outside", [O("clear", "m", at=[0, 3])], "m has no cell [0, 3]")
refused("put: a number", [O("put", "m", at=[0, 0], v="x")], "put into a tensor needs v, a number")
refused("put: no who", [O("put", "m", at=[0, 0], v=1, who="it")], "takes no who")
for bad in ([], [1, 2, 3, 4], [0], [2.5], "3", None):
    refused("tensor: shape %r" % (bad,), [], "needs shape, 1 to 3 whole numbers", e6={"shape": bad})
refused("tensor: values of another shape", [], "values must be nested lists of numbers of the shape [2, 3]", m={"values": [[1, 2], [3, 4]]})
refused("tensor: values that are no numbers", [], "values must be nested lists", m={"values": [[1, 2, "3"], [4, 5, 6]]})
refused("tensor: dims name every dimension", [], "dims must name each of the 2", m={"dims": ["a"]})
refused("tensor: too small to read", [], "m is too small for the shape [2, 3]: it needs at least 124 x 110", m={"w": 100})

# ---- distribution
vs = lambda e="s": lambda s: [q["v"] for q in s[e]["bars"]]
left = lambda e="s": lambda s: [q["id"] for q in s[e]["bars"] if not q["cut"]]
hit = lambda e="s": lambda s: s[e]["pick"] and s[e]["pick"]["id"]
soft, cut, pick = O("softmax", "s"), lambda e="s", **k: O("cut", e, **k), lambda e="s", **k: O("pick", e, **k)
norm = lambda L: [v / sum(L) for v in L]


def close(name, ops, e, want):
    v = lab(*ops)
    E = errors(v)
    got = None if E else vs(e)(build_zoom.replay_scene(v["scene"], build_zoom.Report())["ent"])
    check(name, not E and near(got, want), (E[:3], got))


rule("score: one bar", [O("score", "s", id="b", v=-1)], vs(), [1, -1, 2, 3])
rule("scale: everything is divided", [O("scale", "s", div=.5)], vs(), [2, 6, 4, 6])
close("softmax: e to the v, divided by the sum", [soft], "s", norm([math.exp(v) for v in (1, 3, 2, 3)]))
rule("softmax: adds up to 1", [soft], lambda s: (abs(sum(vs()(s)) - 1) < 1e-12, s["s"]["prob"]), (True, True))
close("softmax: the highest is taken off first, so nothing overflows", [O("softmax", "far")], "far", [0, 1, 0])
rule("cut: the highest three, of equals the first", [cut(top=3)], left(), ["b", "c", "d"])
rule("cut: of two equal ones only the first", [cut(top=1)], left(), ["b"])
rule("cut: more than there are", [cut(top=9)], left(), list("abcd"))
rule("cut: scores keep their values", [cut(top=2)], vs(), [1, 3, 2, 3])
close("cut: probabilities add up to 1 again; the ones cut keep what they had", [O("softmax", "eq"), cut("eq", top=2)], "eq", [.5, .5, .25, .25])
close("softmax after a cut: only who is left takes part", [cut(top=2), soft], "s", [0, .5, 0, .5])
rule("cut p: until it is enough", [O("softmax", "eq"), cut("eq", p=.6)], left("eq"), ["a", "b", "c"])
rule("cut p: exactly enough is enough", [O("softmax", "eq"), cut("eq", p=.5)], left("eq"), ["a", "b"])
rule("cut p: from the highest down, not as declared", [soft, cut(p=.79)], left(), ["b", "d"])
rule("cut p: at least one stays", [soft, cut(p=.001)], left(), ["b"])
rule("cut p: 1 leaves all", [soft, cut(p=1)], left(), list("abcd"))
tenth = {"eq": {"items": bars(*[0] * 10), "h": 300}}
rule("cut p: eight times a tenth is 0.8, whatever the last digit says", [O("softmax", "eq"), cut("eq", p=.8)], lambda s: len(left("eq")(s)), 8, **tenth)
rule("cut: twice", [soft, cut(top=3), cut(p=.4)], left(), ["b"])
rule("pick: the highest, of equals the first", [pick(how="max", expect="b")], hit(), "b")
rule("pick: the highest that is left", [O("score", "s", id="d", v=9), pick(how="max", expect="d")], hit(), "d")
for u, want in ((0, "a"), (.24, "a"), (.25, "b"), (.49, "b"), (.5, "c"), (.75, "d"), (.999999, "d")):
    rule("pick: u = %s of four equal ones" % u, [O("softmax", "eq"), pick("eq", u=u, expect=want)], hit("eq"), want)
rule("pick: the seventh of ten equal ones starts at 0.6", [O("softmax", "eq"), pick("eq", u=.6)], hit("eq"), "g", **tenth)
rule("pick: in the order declared, over those that are cut", [soft, cut(top=2), pick(u=.5)], hit(), "d")
for name, op in (("score", O("score", "s", id="a", v=1)), ("scale", O("scale", "s", div=1)), ("softmax", soft), ("cut", cut(top=2))):
    rule("pick: forgotten after a " + name, [pick(how="max"), op], hit(), N)
refused("softmax twice", [soft, soft], "s already holds probabilities")
refused("score after softmax", [soft, O("score", "s", id="a", v=1)], "s already holds probabilities")
refused("scale after softmax", [soft, O("scale", "s", div=2)], "s already holds probabilities")
refused("score: no such bar", [O("score", "s", id="z", v=1)], "s has no z")
refused("score: a bar that was cut", [cut(top=1), O("score", "s", id="a", v=1)], "a was cut from s")
refused("score: a number", [O("score", "s", id="a", v="1")], "score needs v")
for bad in (0, -1, None):
    refused("scale: div %s" % bad, [O("scale", "s", div=bad)], "scale needs div, a number > 0")
refused("cut p: scores are not probabilities", [cut(p=.9)], "holds scores, not probabilities")
refused("cut p: 0", [soft, cut(p=0)], "p must be more than 0")
refused("cut top: 0", [cut(top=0)], "top must be a whole number >= 1")
refused("cut: both", [cut(top=1, p=.5)], "either top")
refused("cut: neither", [cut()], "either top")
refused("pick u: scores are not probabilities", [pick(u=.5)], "holds scores, not probabilities")
refused("pick: u below 0", [soft, pick(u=-.1)], "u must be from 0")
refused("pick: u = 1", [soft, pick(u=1)], "u must be from 0")
refused("pick: another one than expected", [soft, pick(u=.99, expect="b")], "d comes out of s, and the scene expects b")
refused("pick max: another one than expected", [pick(how="max", expect="d")], "b comes out of s, and the scene expects d")
refused("pick: how is max", [pick(how="min")], "pick needs either how")
refused("pick: both", [soft, pick(how="max", u=.5)], "pick needs either how")
refused("dist: needs items", [], "needs items", s={"items": []})
refused("dist: v is a number", [], "needs items", s={"items": [{"id": "a", "label": "a"}]})
refused("dist: one id twice", [], "two items have the same id", s={"items": bars(1) * 2})
refused("dist: too narrow", [], "dist needs at least 148 x 140 for 4 bars", s={"w": 100})
refused("dist: with a band it has to be higher", [soft, pick(u=.5)], "dist needs at least 148 x 186", s={"h": 150})

# ---- buckets
land = lambda e, v, i="d", **k: O("land", e, id=i, v=v, **k)
drop = lambda e: lambda s: [(q["v"], q["mark"], q["ok"]) for q in s[e]["drops"]]
for e, v, mark in (("up", 3, 4), ("up", 4, 4), ("up", 1, 2), ("free", 9, 32), ("free", .1, 2), ("free", -3, 2), ("down", 3, 2), ("down", 4, 4), ("down", 31.9, 8), ("down", 1000, 32)):
    rule("land: %s on %s goes to %s" % (v, e, mark), [land(e, v, expect=mark)], drop(e), [(v, mark, True)])
rule("land up: past the last mark there is none, and that is no error", [land("up", 33, expect=None)], drop("up"), [(33, None, False)])
rule("land down: below the first mark there is none", [land("down", 1, expect=None)], drop("down"), [(1, None, False)])
rule("land: exactly maxRatio is still fine", [land("up", 16, expect=32)], drop("up"), [(16, 32, True)])
rule("land: more than maxRatio: that mark is not used", [land("up", 15, expect=None)], drop("up"), [(15, 32, False)])
rule("land: several, and one is taken off", [land("up", 3), land("up", 5, "e"), O("remove", "up", id="d")], lambda s: [q["id"] for q in s["up"]["drops"]], ["e"])
refused("land: another mark than expected", [land("up", 3, expect=8)], "3 goes to 4 on up, and the scene expects 8")
refused("land: none was expected", [land("up", 3, expect=None)], "3 goes to 4 on up, and the scene expects None")
refused("land: one was expected, there is none", [land("up", 40, expect=32)], "40 finds no mark on up")
refused("land: one was expected, it is too much", [land("up", 9, expect=32)], "9 would go to 32, more than 2 times as much, so to none")
refused("land: an id that is there", [land("up", 3), land("up", 4)], "up already has d")
refused("land: v is a number", [land("up", "3")], "land needs an id (a text) and v (a number)")
refused("land: a ratio needs something above 0", [land("up", 0)], "v must be more than 0")
refused("land: more at once than there is room for", [land("up", 3, i) for i in "abcde"], "up is too low for 5 values at once")
refused("remove: what is not there", [O("remove", "up", id="d")], "up has no d")
for bad in ([], [2, 2], [4, 2], ["1"], None):
    refused("buckets: marks %r" % (bad,), [], "needs marks, numbers that go up without repeats", free={"marks": bad})
refused("buckets: mode is up or down", [], "mode must be up or down", free={"mode": "near"})
refused("buckets: maxRatio is at least 1", [], "maxRatio must be a number >= 1", free={"maxRatio": .5})
refused("buckets: too narrow", [], "too narrow for 4 marks", free={"w": 100})

# ---- graph
edge = lambda e, a, b, **k: O("edge", e, **dict({"from": a, "to": b}, **k))
visit = lambda e, *L: [O("visit", e, id=i) for i in L]
node = lambda e, i, **k: O("node", e, id=i, **k)
layer = lambda e: lambda s: s[e]["layer"]
been = lambda e: lambda s: [(q["id"], q["n"]) for q in s[e]["visited"]]
rule("graph: layers: one more than the last of those before it", [], layer("g"), {"a": 0, "b": 1, "c": 1, "d": 2})
rule("graph: layers: the longest way counts", [edge("g", "b", "c")], layer("g"), {"a": 0, "b": 1, "c": 2, "d": 3})
rule("graph: layers: nothing before it: at the front", [node("g", "e", label="e"), edge("g", "e", "d")], layer("g"), {"a": 0, "b": 1, "c": 1, "d": 2, "e": 0})
rule("graph: layers: edges that go back do not count", [], layer("cy"), {"p": 0, "q": 1, "r": 2, "s": 3})
rule("sort: of those that are free the one declared first", [O("sort", "g")], lambda s: s["g"]["order"], ["a", "c", "b", "d"])
rule("sort: whoever is declared first comes first, if nothing is before it", [node("g", "e", label="e"), O("sort", "g")], lambda s: s["g"]["order"], ["a", "c", "b", "d", "e"])
rule("sort: another graph, and the order is forgotten", [O("sort", "g"), edge("g", "b", "d", off=True)], lambda s: s["g"]["order"], N)
rule("sort: other words, and it stays", [O("sort", "rev"), node("rev", "a", set={"note": "x"})], lambda s: s["rev"]["order"], ["a", "b", "c"])
refused("sort: with a cycle there is no order", [O("sort", "cy")], "cy has a cycle, so there is no order: q -> r -> q")
rule("visit: in order", visit("g", "a", "b", "c", "d"), been("g"), [("a", 1), ("b", 2), ("c", 3), ("d", 4)])
rule("visit: any order the arrows allow", visit("g", "a", "c", "b", "d"), been("g"), [("a", 1), ("c", 2), ("b", 3), ("d", 4)])
rule("visit: backwards", visit("rev", "c", "b", "a"), been("rev"), [("c", 1), ("b", 2), ("a", 3)])
rule("visit: without an order, anywhere", visit("cy", "s", "p"), been("cy"), [("s", 1), ("p", 2)])
refused("visit: topo: something before it was not visited", visit("g", "a", "b", "d"), "d comes after c (order: topo), which was not visited yet")
refused("visit: reverse: something after it was not visited", visit("rev", "b"), "b comes after c (order: reverse), which was not visited yet")
refused("visit: twice", visit("g", "a", "a"), "a was visited before")
refused("visit: what is not there", visit("g", "z"), "g has no node z")
rule("mark: a group, and one of them again", [O("mark", "g", ids=["a", "b"], color="c5", label="活"), O("mark", "g", ids=["b"], color="c2")], lambda s: s["g"]["marks"], {"a": {"color": "c5", "label": "活"}, "b": {"color": "c2", "label": None}})
rule("mark off: marks and visits are gone, and walking starts anew", visit("g", "a", "b") + [O("mark", "g", ids=["a"]), O("mark", "g", off=True)] + visit("g", "a"), lambda s: (s["g"]["marks"], been("g")(s)), ({}, [("a", 1)]))
refused("mark: what is not there", [O("mark", "g", ids=["a", "z"])], "g has no node z")
refused("mark: needs ids", [O("mark", "g", color="c1")], "mark needs ids")
cyc = lambda e, **k: O("find", e, cycle=True, **k)
found = lambda e: lambda s: s[e]["found"]
rule("find: the first cycle, nodes and edges in the order declared", [cyc("cy", expect=True)], found("cy"), {"cycle": ["q", "r"]})
rule("find: another one when that is gone", [edge("cy", "r", "q", off=True), cyc("cy", expect=True)], found("cy"), {"cycle": ["p", "q", "r", "s"]})
rule("find: none", [cyc("g", expect=False)], found("g"), {"cycle": None})
rule("find: an edge to itself is one", [edge("cy", "r", "q", off=True), edge("cy", "s", "p", off=True), edge("cy", "s", "s"), cyc("cy", expect=True)], found("cy"), {"cycle": ["s"]})
rule("find: stays while nodes are visited, marked and renamed", [cyc("cy"), O("visit", "cy", id="p"), O("mark", "cy", ids=["q"]), node("cy", "p", set={"label": "x"})], lambda s: bool(found("cy")(s)), True)
for name, op in (("an edge comes", edge("cy", "p", "r")), ("an edge goes", edge("cy", "s", "p", off=True)), ("a node comes", node("cy", "z", label="z")), ("find off", O("find", "cy", off=True))):
    rule("find: gone when " + name, [cyc("cy"), op], found("cy"), N)
refused("find: a cycle was expected", [cyc("g", expect=True)], "g has no cycle, and the scene expects True")
refused("find: none was expected", [cyc("cy", expect=False)], "cy has the cycle q -> r -> q, and the scene expects False")
refused("find: cycle has to be said", [O("find", "g", key=1)], "find on a graph needs cycle: true")
rule("edge: comes with a label, and goes", [edge("g", "a", "d", label="x"), edge("g", "a", "b", off=True)], lambda s: [(q["from"] + q["to"], q.get("label")) for q in s["g"]["edges"]], [("ac", N), ("bd", N), ("cd", N), ("ad", "x")])
refused("edge: closes a cycle", [edge("g", "d", "a")], "d -> a closes a cycle on g: ")
refused("edge: to itself", [edge("g", "a", "a")], "closes a cycle on g: a -> a")
refused("edge: twice", [edge("g", "a", "b")], "a -> b is already on g")
refused("edge: from nowhere", [edge("g", "z", "a")], "g has no node z")
refused("edge: take off what is not there", [edge("g", "b", "a", off=True)], "there is no edge b -> a on g")
rule("node: comes, is changed, goes", [node("g", "e", label="e", note="n"), node("g", "e", set={"label": "E", "tag": "t", "color": "c3"}), node("rev", "z", label="z"), O("unnode", "rev", id="z")],
     lambda s: (s["g"]["nodes"][-1], [n["id"] for n in s["rev"]["nodes"]]), ({"id": "e", "label": "E", "note": "n", "tag": "t", "color": "c3"}, ["a", "b", "c"]))
rule("unnode: its visit and its mark go with it", [node("cy", "z", label="z")] + visit("cy", "p", "z", "q") + [O("mark", "cy", ids=["z"]), O("unnode", "cy", id="z")] + visit("cy", "r"), lambda s: (been("cy")(s), s["cy"]["marks"]), ([("p", 1), ("q", 3), ("r", 4)], {}))
refused("unnode: an edge is still on it", [O("unnode", "g", id="d")], "d still has the edge b -> d; take it off first")
refused("unnode: what is not there", [O("unnode", "g", id="z")], "g has no node z")
refused("node: a graph has no parents", [node("g", "e", label="e", parent="a")], "no parent")
refused("node: a new one needs a label", [node("g", "e")], "a new node of a graph needs id and label")
refused("node: one that is there is changed with set", [node("g", "a", label="x")], "node a exists; change it with")
refused("node: set knows four fields", [node("g", "a", set={"parent": "b"})], "label / note / tag / color only")
refused("node: more than can be drawn", [node("rev", "n%d" % i, label="n") for i in range(14)], "rev already holds 16 nodes", rev={"h": 1200})
refused("node: no room for it", [node("rev", "n%d" % i, label="n") for i in range(6)], "rev is too small for", rev={"h": 200})
refused("edge: one more layer than there is room for", [node("rev", "z", label="z"), edge("rev", "c", "z")], "rev is too small for 4 nodes in 4 layers", rev={"w": 260})
refused("graph: a cycle that nobody declared", [], "has a cycle: a -> b -> c -> a; write cyclic: true", rev={"edges": [["a", "b"], ["b", "c"], ["c", "a"]]})
refused("graph: more than 16 nodes", [], "holds at most 16 nodes, got 17", rev={"nodes": nodes(["a", "b", "c"] + ["n%d" % i for i in range(14)]), "h": 1200})
refused("graph: an edge to nowhere", [], "needs edges, each [from, to]", rev={"edges": [["a", "z"]]})
refused("graph: an edge twice", [], "an edge is there twice", rev={"edges": [["a", "b"], ["a", "b"]]})
refused("graph: needs nodes", [], "needs nodes", rev={"nodes": None})
refused("graph: one id twice", [], "two nodes have the same id", rev={"nodes": nodes("abcc")})
refused("graph: dir is LR or TB", [], "dir must be LR or TB", rev={"dir": "RL"})
refused("graph: order is topo or reverse", [], "order must be topo or reverse", rev={"order": "bfs"})

# ---- all of them
point = lambda *to: {"op": "point", "id": "pt", "from": ["num"], "to": list(to)}
off = {"op": "point", "id": "pt", "off": True}
rule("a pointer and a lookup reach a cell and a node", [point("m", [1, 2]), point("g", "a"), {"op": "lookup", "path": [["cube", [1, 0, 2]], ["g", "d"]]}, off], lambda s: 1, 1)
for bad in ([2, 0], [0], 1, "a"):
    refused("a pointer to the cell %r, which is not there" % (bad,), [point("m", bad)], "names no cell, row, node or entity")
refused("a pointer to a node that is not there", [point("g", "z")], "names no cell, row, node or entity")
refused("a bar is no place for a pointer", [point("s", "a")], "names no cell, row, node or entity")
refused("a lookup through a cell that is not there", [{"op": "lookup", "path": [["num"], ["m", [0, 3]]]}], "does not exist at this point")
refused("reshape: a pointer loses its cell", [point("m", [1, 2]), O("reshape", "m", shape=[3, 2])], "pointer pt still points at [1, 2] in m")
rule("reshape: a pointer to a cell that is there afterwards too", [point("m", [1, 1]), O("reshape", "m", shape=[3, 2])], lambda s: 1, 1)
lone = node("g", "e", label="e")
refused("unnode: a pointer is on it", [lone, point("g", "e"), O("unnode", "g", id="e")], "pointer pt still points at e in g")
sit = lambda *to: {"op": "move", "item": "it", "to": list(to)}
rule("an item sits on a node, and leaves before the node goes", [lone, sit("g", "e"), sit("ext"), O("unnode", "g", id="e")], lambda s: 1, 1)
refused("unnode: an item sits on it", [lone, sit("g", "e"), O("unnode", "g", id="e")], "it still sits on node e of g")
refused("an item needs a node of the graph", [sit("g")], "graph g needs a node that exists at this point")
for i, typ in (("m", "tensor"), ("s", "dist"), ("up", "buckets")):
    refused("an item cannot sit in a " + typ, [sit(i)], "items cannot sit in a " + typ)
for op, typ in build_zoom.MATH_OPS.items():
    refused("%s on something else" % op, [O(op, "num")], "%s needs ent to be %s, and num is a counter" % (op, typ))
refused("an op without ent", [{"op": "land", "v": 1}], "land needs ent")
refused("an op on an unknown entity", [O("softmax", "zz")], "unknown entity zz")

print("\n".join(results))
bad = sum(r.startswith("FAIL") for r in results)
print("{} PASS, {} FAIL".format(len(results) - bad, bad))
sys.exit(1 if bad else 0)
