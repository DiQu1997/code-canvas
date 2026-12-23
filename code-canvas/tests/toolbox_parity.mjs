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

def replay(sc, upto=None):
    R = z.Report()
    return z.replay_scene(sc, R, upto), R.err

out = []
for ti, (tool, make) in enumerate([("stack", stack), ("counter", counter), ("lock", lock), ("bell", bell), ("channel", channel), ("future", future), ("timer", timer), ("gate", gate), ("version", version),
                                   ("list", linked), ("skiplist", skiplist), ("heap", heap), ("hashtable · chain", hashtable("chain")), ("hashtable · probe", hashtable("probe"))]):
    for run in range(RUNS):
        r = random.Random(1000 * ti + run)
        ents, items, setup, op = make(r)
        sc = {"entities": ents, "items": items, "wires": [], "setup": setup, "steps": []}
        assert not replay(sc)[1], (tool, run, replay(sc)[1])
        want, tries = r.randint(10, 30), 0
        while len(sc["steps"]) < want and tries < 600:
            tries += 1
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
  list: ['nodes'], skiplist: ['nodes', 'found'], heap: ['items', 'swaps'], hashtable: ['buckets', 'entries', 'slots', 'found']};
const shape = (sc, ent, hand, pile, vs, n, fut) => bare({hand, fut, ents: Object.fromEntries(sc.entities.map(e => [e.id, {...pick(ent[e.id], ...(FIELDS[e.type] || [])), ...((e.type === 'channel' || e.type === 'stack') && {pile: pile(e.id)}), ...(e.type === 'version' && {vs: vs(e.id)}), ...(e.type === 'counter' && {n: n(e.id)})}]))});
const ver = v => pick(v, 'id', 'label', 'note', 's');
const fromPy = (sc, s) => shape(sc, s.ent, s.hand, id => s.ent[id].buf || s.stacks[id], id => Object.values(s.ent[id].vs).map(ver), id => s.counts[id], s.fut);
const fromJs = (sc, s) => { const hand = {}; for (const k in s.loc) for (const i of s.loc[k]) hand[i] = k.split('/')[0];
  return shape(sc, s.ent, hand, id => s.loc[id + '/hand'] || [], id => s.ent[id].vs.map(ver), id => s.ent[id].n, Object.fromEntries(Object.entries(s.item).filter(([, v]) => v.fut).map(([k, v]) => [k, v.fut]))); };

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
      const a = JSON.stringify(fromPy(scene, states[n])), c = JSON.stringify(fromJs(scene, snaps[n]));
      if (a !== c) { bad++; first ||= `run ${run}, after step ${n}\n  entities ${JSON.stringify(scene.entities)}\n  ops ${scene.steps.slice(0, n).map(s => JSON.stringify(s.beats[0][0])).join('\n      ')}\n  python ${a}\n  page   ${c}`; break; }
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
      if (tool === 'list' && op.op === 'tofront' && was.nodes[0].id === op.id) see('list: tofront of the first'); }
  }
  check(`${tool}: ${mine.length} scenes, ${steps} states, the same on both sides`, !bad && mine.length === RUNS && mine.every(r => r.scene.steps.length >= 10), bad ? `${bad} scenes differ; the first: ${first}` : 'too few or too short');
}
const CORNERS = ['lock: two in the queue', 'bell: two in the queue', 'channel: a sender waits', 'channel: a receiver waits', 'channel: closed', 'cas: goes in', 'cas: fails', 'version: dropped', 'future: wakes several', 'stack: gone from it', 'gate: open', 'gate: shut', 'gate: wait', 'timer: fired',
  'heap: several swaps', 'heap: equal children', 'heap: full', 'skiplist: found', 'skiplist: not found', 'list: tofront of the first', ...['chain', 'probe'].flatMap(s => ['found', 'not found', 'rehash', 'a value changed'].map(k => `hashtable · ${s}: ${k}`)),
  'probe: a search goes round the end', 'probe: a search passes a tombstone', 'probe: a tombstone used again', 'probe: rehash drops tombstones', 'probe: full'];
const missed = CORNERS.filter(k => !(stats[k] >= 5)); check(`the scenes get into every one of ${CORNERS.length} corner cases, at least 5 times each`, !missed.length, JSON.stringify(missed.map(k => [k, stats[k] || 0])));
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
