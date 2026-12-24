// The events of the scene core (scene-core.md) exist in one implementation only, so nothing can be compared with them step by step.
// This is the next best thing: over the same random scenes the parity test plays, every event is checked against the state before and
// the state after the op that produced it - what an event says happened must be what the two states show.
// Not covered here (the random scenes never use these ops, or the states do not show them): allocated / freed / hashed, the path of
// searched, landed, routed.why, picked. Those rest on the written scenes in scene_events.mjs alone.
// Usage: node tests/scene_events_fuzz.mjs
import { trace } from '../scene_core.mjs';
import { randomScenes } from './random_scenes.mjs';

const runs = randomScenes(40), J = JSON.stringify, bad = {}, seen = {};
const no = (kind, ...where) => (bad[kind] ??= []).push(where);
const KINDS = ['a thread changes state exactly when blocked / woken says so', 'heap: swapped lists every swap, tookLast names the one that filled the hole',
  'lock: whoever newly holds it was granted or handed it', 'bell: rang names those who left the queue; a wait either passes or queues',
  'channel: every item an event names is where the event says, and no item moves without an event', 'gate: verdict exactly when the verdict changed',
  'hashtable: placed and rehashed name the slots the keys are in', 'ring: enqueued / dequeued / overwrote match the slots', 'log: truncated and padded match the records',
  'callstack: unwound names the frames that are gone and the one that caught', 'graph: relayered lists the layers that changed; forgot when a result was dropped',
  'dist: cut names what was cut and what is left', 'tensor: moved ranges have the size of the piece', 'loop: arrived is where the marker is; newRound exactly when the round grew',
  'pipeline: advanced names the lane the item left and the one it is in', 'future: settled names the waiters, called / dropped the callbacks', 'version: replaced exactly when the current one changed',
  'fanout: fanned names every new copy, where it is and a shown wire to it, and no item appears without an op or an event', 'copies: like the original at that moment, and from then on a change to one leaves the others alone',
  'borrow: unborrowed names every borrow that ended, and left is what the state still has; auto exactly when no op gave it back: then the borrower is gone', 'borrow: what is borrowed stays where it is'];
const [THREAD, HEAP, LOCK, BELL, CHANNEL, GATE, HASH, RING, LOG, STACK, GRAPH, DIST, TENSOR, LOOP, PIPE, FUTURE, VERSION, FANOUT, COPIES, BORROW, STAYS] = KINDS;

for (const {tool, run, scene} of runs) {
  const {states, events} = trace(scene);
  events.forEach((E, i) => {
    for (const e of E) seen[e.ev] = (seen[e.ev] || 0) + 1;
    if (!i) return;
    const o = scene.steps[i - 1].beats[0][0], a = states[i - 1], b = states[i], x = b.ent[o.ent], w = a.ent[o.ent];
    const by = k => E.filter(e => e.ev === k), t = scene.entities.find(e => e.id === o.ent)?.type, at = [tool, run, i];

    for (const e of scene.entities) if (e.type === 'thread' && o.op !== 'state') {
      const p = a.ent[e.id], q = b.ent[e.id], changed = p.state !== q.state || (q.state === 'blocked' && p.on !== q.on);
      const ev = E.filter(v => v.who === e.id && (v.ev === 'blocked' || v.ev === 'woken'));
      if (changed !== (ev.length === 1) || (changed && (ev[0].ev === 'blocked') !== (q.state === 'blocked'))) no(THREAD, ...at, e.id);
    }
    if (t === 'heap') {
      if (J(by('swapped').map(e => [e.a, e.b])) !== J(x.swaps)) no(HEAP, ...at, 'swaps');
      const H = w.items.map(q => q.id);
      if (o.op === 'push') H.push(o.id);
      const gone = by('popped')[0]?.id ?? (o.op === 'remove' ? o.id : null);
      if (gone !== null) {
        const hole = H.indexOf(gone), last = H.pop(), k = by('tookLast')[0];
        if (hole < H.length ? k?.id !== last || k.to !== hole : by('tookLast').length) no(HEAP, ...at, 'tookLast');
      }
    }
    if (t === 'lock') {
      const before = new Set(w.held.map(q => q.who)), got = x.held.map(q => q.who).filter(q => !before.has(q));
      if (J(got) !== J([...by('granted').map(e => e.who), ...by('handed').flatMap(e => e.to)])) no(LOCK, ...at);
    }
    if (t === 'bell') {
      const left = w.waitq.map(q => q.who).filter(q => !x.waitq.some(z => z.who === q));
      if (o.op === 'ring' && J(by('rang')[0].woken) !== J(left)) no(BELL, ...at, 'rang');
      if (o.op === 'wait' && by('passed').length + by('queued').length !== 1) no(BELL, ...at, 'wait');
    }
    if (t === 'channel') {
      const loc = (s, id) => Object.keys(s.loc).find(k => s.loc[k].includes(id));
      for (const e of E) {
        const p = e.item && loc(b, e.item);
        if ((e.ev === 'delivered' && p !== e.to + '/hand') || (e.ev === 'received' && p !== e.who + '/hand') || ((e.ev === 'buffered' || e.ev === 'refilled') && p !== e.ent + '/hand') || (e.ev === 'stopped' && p !== e.ent + '/in')) no(CHANNEL, ...at, e.ev);
      }
      for (const id of new Set(Object.values(b.loc).flat())) if (loc(a, id) !== loc(b, id) && id !== o.item && !E.some(e => e.item === id)) no(CHANNEL, ...at, 'silent ' + id);
    }
    if (t === 'gate' && (w.verdict !== x.verdict) !== (by('verdict').length === 1)) no(GATE, ...at);
    if (t === 'hashtable' && tool.includes('probe')) {
      for (const e of by('placed')) if (x.slots[e.slot]?.key !== e.key || (w.slots[e.slot] && w.slots[e.slot].key !== null)) no(HASH, ...at, 'placed');
      for (const e of by('rehashed')) for (const m of e.moves) if (w.slots[m.from].key !== m.key || x.slots[m.to].key !== m.key) no(HASH, ...at, 'rehashed');
    }
    if (t === 'ring') {
      for (const e of by('enqueued')) if (x.slots[e.slot].v !== o.v || e.wrapped !== (x.w < w.w || x.w === 0)) no(RING, ...at, 'enqueued');
      for (const e of by('dequeued')) if (x.slots[e.slot] !== null || w.slots[e.slot] === null) no(RING, ...at, 'dequeued');
      if ((o.op === 'enq' && w.len === w.slots.length) !== (by('overwrote').length === 1)) no(RING, ...at, 'overwrote');
    }
    if (t === 'log') {
      const ids = s => s.recs.map(r => r.id);
      for (const e of by('truncated')) if (J(e.dropped) !== J(ids(w).filter(q => !ids(x).includes(q)))) no(LOG, ...at, 'truncated');
      if (x.pads.length > w.pads.length && by('padded').length !== 1) no(LOG, ...at, 'padded');
    }
    if (t === 'callstack') for (const e of by('unwound')) {
      const k = x.frames.length;
      if (J(w.frames.map(f => f.id).slice(k).reverse()) !== J(e.gone) || e.caughtBy !== (x.frames[k - 1]?.id ?? null)) no(STACK, ...at);
    }
    if (t === 'graph') {
      const moved = {};
      for (const k in x.layer) if (k in w.layer && w.layer[k] !== x.layer[k]) moved[k] = x.layer[k];
      if (J(moved) !== J(by('relayered')[0]?.layers ?? {})) no(GRAPH, ...at, 'relayered');
      if (o.op !== 'node' && (!!(w.order || w.found) && ['edge', 'unnode'].includes(o.op)) !== (by('forgot').length === 1)) no(GRAPH, ...at, 'forgot');
    }
    if (t === 'dist') {
      const cut = s => s.bars.filter(q => q.cut).map(q => q.id);
      for (const e of by('cut')) if (J(cut(x).filter(q => !cut(w).includes(q))) !== J(e.dropped) || J(e.kept) !== J(x.bars.filter(q => !q.cut).map(q => q.id))) no(DIST, ...at);
    }
    if (t === 'tensor') {
      for (const e of by('moved')) if (o.op !== 'take' && e.range[1] - e.range[0] !== b.ent[e.from === e.ent ? e.to : e.from].shape[e.dim]) no(TENSOR, ...at, 'range');
      if (o.op === 'concat' && by('moved').at(-1).range[1] !== x.shape[o.dim]) no(TENSOR, ...at, 'concat');
    }
    if (t === 'loop' && o.op === 'advance' && (by('arrived')[0].station !== x.at || (x.round > w.round) !== (by('newRound').length === 1))) no(LOOP, ...at);
    if (t === 'pipeline') {
      const k = by('advanced')[0], lane = s => Object.keys(s.loc).find(q => q.startsWith('P/') && s.loc[q].includes(o.item));
      if (k && o.item && (lane(b) !== `P/${k.dir}.${k.to}` || (lane(a)?.split('.')[1] ?? null) !== k.from)) no(PIPE, ...at);
    }
    if (o.op === 'resolve' || o.op === 'reject') {
      const f = a.item[o.item].fut;
      if (J(by('settled')[0].woken) !== J(f.waiters) || J((by('called')[0] || by('dropped')[0])?.labels ?? []) !== J(f.then)) no(FUTURE, ...at);
    }
    const place = (s, id) => Object.keys(s.loc).find(k => s.loc[k].includes(id)), lent = s => Object.entries(s.item).flatMap(([i, v]) => (v.borrows || []).map(q => `${i} to ${q.who}`));
    { const born = Object.keys(b.item).filter(i => !(i in a.item)), f = by('fanned')[0], home = place(a, o.item)?.split('/')[0];
      if (!!f !== (o.op === 'fanout')) no(FANOUT, ...at, 'one event per fanout');
      if (J([...born].sort()) !== J([...(f ? f.copies : o.op === 'copy' ? [o.as] : o.op === 'spawn' ? [o.item] : [])].filter(i => o.op !== 'spawn' || !(i in a.item)).sort())) no(FANOUT, ...at, 'born', born);
      if (f) { if (f.to.length !== f.copies.length || f.to.length !== f.wires.length || f.copies.some((c, k) => place(b, c) !== f.to[k] + '/hand')) no(FANOUT, ...at, 'where');
        if (f.wires.some((id, k) => { const q = scene.wires.find(v => v.id === id); return !a.wires[id] || q.a[0] !== home || q.b[0] !== f.to[k]; })) no(FANOUT, ...at, 'wires');
        const all = scene.wires.filter(q => q.a[0] === home && a.wires[q.id] && (!o.wires || o.wires.includes(q.id))).map(q => q.b[0]); if (J([...new Set(all)].sort()) !== J([...f.to].sort())) no(FANOUT, ...at, 'who'); }
      const bare = ({copyOf, borrows, label, color, ...q}) => J(Object.entries(q).sort());
      if (o.op === 'copy' || f) for (const c of f ? f.copies : [o.as]) if (b.item[c].copyOf !== o.item || b.item[c].borrows || bare(b.item[c]) !== bare(a.item[o.item])) no(COPIES, ...at, c);
      if (o.op === 'set') for (const i in b.item) if (i !== o.item && J(a.item[i]) !== J(b.item[i])) no(COPIES, ...at, 'set reaches ' + i);
      const E2 = by('unborrowed'), over = lent(a).filter(q => !lent(b).includes(q));
      if (J(over.sort()) !== J(E2.map(e => `${e.item} to ${e.who}`).sort())) no(BORROW, ...at, over);
      for (const e of E2) if (e.left !== b.item[e.item].borrows.length || e.auto !== (o.op !== 'unborrow') || (e.auto && e.who in b.item)) no(BORROW, ...at, e);
      for (const i in a.item) if (a.item[i].borrows?.length && place(a, i) !== place(b, i)) no(STAYS, ...at, i); }
    if (t === 'version' && o.op === 'swap' && by('replaced').length !== (w.vs.find(v => v.s === 'cur').id !== o.to ? 1 : 0)) no(VERSION, ...at);
  });
}

let fails = 0;
for (const k of KINDS) { const b = bad[k]; console.log((b ? 'FAIL ' : 'PASS ') + k + (b ? `  → ${b.length} places, first: ${J(b[0])}` : '')); if (b) fails++; }
const total = Object.values(seen).reduce((a, n) => a + n, 0);
console.log(`${runs.length} scenes, ${total} events of ${Object.keys(seen).length} kinds`);
console.log(`${KINDS.length - fails} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
