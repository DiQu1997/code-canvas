// What the rules of the scene tools decided on their own (the events of trace(), scene-core.md): for every tool a small scene written out here,
// and the exact events it must give, names, fields and order. Then what must hold for the events of any scene, on the twelve real ones.
// Only Node, no browser. Usage: node tests/scene_events.mjs
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { readFileSync } from 'fs';
import { trace, replay } from '../scene_core.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url))), read = f => readFileSync(join(root, f), 'utf8'), json = v => JSON.stringify(v);
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + json(got))); ok ? pass++ : fails++; };
const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;   // the order of the fields does not matter, that of the events does

const ent = (id, type, more) => ({id, type, title: 'title of ' + id, ...more}), thread = (id, state = 'run') => ent(id, 'thread', {state}), O = (op, ent, more) => ({op, ent, ...more});
const spawn = (...ids) => ids.map(item => ({op: 'spawn', item, at: ['ext']})), things = (...ids) => Object.fromEntries(ids.map(i => [i, {label: 'label of ' + i}]));
const used = new Set();
// steps: [[operations], [events]] each; every event is [op, name, fields]
function plays(name, entities, steps, {items = {}, setup = [], wires = []} = {}) {
  const scene = {entities: [...entities, ent('ext', 'external')], items, setup, wires, steps: steps.map(([ops]) => ({text: 't', beats: ops.map(o => [o])}))}, {events} = trace(scene);
  const want = [[], ...steps.map(([, evs]) => evs.map(([op, ev, f]) => { used.add(ev); return {ev, op, ...f}; }))];
  const off = want.findIndex((w, i) => json(sorted(w)) !== json(sorted(events[i])));
  check(name, off < 0 && events.length === want.length, off < 0 ? events.length : {step: off, want: want[off], got: events[off]});
}

/* ---- waiting ---- */
{ const at = {ent: 'l'};
  plays('lock: free, then queued in line; a release hands it to several readers at once, then to the writer behind them', [ent('l', 'lock', {kind: 'rw'}), thread('w1'), thread('r1'), thread('r2'), thread('w2', 'idle')], [
    [[O('acquire', 'l', {who: 'w1', mode: 'w'}), O('acquire', 'l', {who: 'r1', mode: 'r'}), O('acquire', 'l', {who: 'r2', mode: 'r'}), O('acquire', 'l', {who: 'w2', mode: 'w'})],
      [[0, 'granted', {...at, who: 'w1', mode: 'w'}], [1, 'queued', {...at, who: 'r1', mode: 'r', place: 0}], [1, 'blocked', {who: 'r1', on: 'l'}], [2, 'queued', {...at, who: 'r2', mode: 'r', place: 1}], [2, 'blocked', {who: 'r2', on: 'l'}],
        [3, 'queued', {...at, who: 'w2', mode: 'w', place: 2}], [3, 'blocked', {who: 'w2', on: 'l'}]]],
    [[O('release', 'l', {who: 'w1'})], [[0, 'handed', {...at, from: 'w1', to: ['r1', 'r2']}], [0, 'woken', {who: 'r1', by: 'l'}], [0, 'woken', {who: 'r2', by: 'l'}]]],
    [[O('release', 'l', {who: 'r1'})], []],
    [[O('release', 'l', {who: 'r2'})], [[0, 'handed', {...at, from: 'r2', to: ['w2']}], [0, 'woken', {who: 'w2', by: 'l'}]]],
    [[O('release', 'l', {who: 'w2'})], []]]); }
plays('lock: somebody who is no thread waits without being blocked; an idle thread that gets a lock runs', [ent('l', 'lock'), thread('t', 'idle')], [
  [[O('acquire', 'l', {who: 't'}), O('acquire', 'l', {who: 'ext'})], [[0, 'granted', {ent: 'l', who: 't'}], [0, 'woken', {who: 't', by: 'l'}], [1, 'queued', {ent: 'l', who: 'ext', place: 0}]]],
  [[O('release', 'l', {who: 't'})], [[0, 'handed', {ent: 'l', from: 't', to: ['ext']}]]]]);
plays('bell, cond: one ring wakes one, all wakes the rest, and a ring nobody waits for wakes nobody', [ent('b', 'bell'), thread('t1'), thread('t2'), thread('t3')], [
  [[O('wait', 'b', {who: 't1'}), O('wait', 'b', {who: 't2'}), O('wait', 'b', {who: 't3'})], ['t1', 't2', 't3'].flatMap((who, i) => [[i, 'queued', {ent: 'b', who, place: i}], [i, 'blocked', {who, on: 'b'}]])],
  [[O('ring', 'b')], [[0, 'rang', {ent: 'b', woken: ['t1']}], [0, 'woken', {who: 't1', by: 'b'}]]],
  [[O('ring', 'b', {all: true})], [[0, 'rang', {ent: 'b', woken: ['t2', 't3']}], [0, 'woken', {who: 't2', by: 'b'}], [0, 'woken', {who: 't3', by: 'b'}]]],
  [[O('ring', 'b')], [[0, 'rang', {ent: 'b', woken: []}]]]]);
plays('bell, event: once it has rung, whoever comes passes; after a reset they wait again', [ent('b', 'bell', {kind: 'event'}), thread('t1'), thread('t2', 'idle')], [
  [[O('ring', 'b'), O('wait', 'b', {who: 't1'}), O('wait', 'b', {who: 't2'})], [[0, 'rang', {ent: 'b', woken: []}], [1, 'passed', {ent: 'b', who: 't1'}], [2, 'passed', {ent: 'b', who: 't2'}], [2, 'woken', {who: 't2', by: 'b'}]]],
  [[O('reset', 'b'), O('wait', 'b', {who: 't1'})], [[1, 'queued', {ent: 'b', who: 't1', place: 0}], [1, 'blocked', {who: 't1', on: 'b'}]]]]);
plays('bell, latch: counts down, opens at 0, and stays open', [ent('b', 'bell', {kind: 'latch', count: 2}), thread('t1'), thread('t2')], [
  [[O('wait', 'b', {who: 't1'}), O('ring', 'b')], [[0, 'queued', {ent: 'b', who: 't1', place: 0}], [0, 'blocked', {who: 't1', on: 'b'}], [1, 'rang', {ent: 'b', woken: [], left: 1}]]],
  [[O('ring', 'b'), O('wait', 'b', {who: 't2'})], [[0, 'rang', {ent: 'b', woken: ['t1'], left: 0}], [0, 'opened', {ent: 'b'}], [0, 'woken', {who: 't1', by: 'b'}], [1, 'passed', {ent: 'b', who: 't2'}]]]]);
{ const items = {f: {label: 'F', kind: 'future'}, g: {label: 'G', kind: 'future'}}, setup = spawn('f', 'g');
  plays('future: a value wakes who awaits and calls what was hung on it; what comes later goes at once', [thread('t1'), thread('t2')], [
    [[{op: 'await', item: 'f', who: 't1'}, {op: 'then', item: 'f', label: 'one'}, {op: 'then', item: 'f', label: 'two'}], [[0, 'awaited', {item: 'f', who: 't1', ready: false}], [0, 'blocked', {who: 't1', on: 'f'}]]],
    [[{op: 'resolve', item: 'f', v: '1'}], [[0, 'settled', {item: 'f', ok: true, woken: ['t1']}], [0, 'called', {item: 'f', labels: ['one', 'two']}], [0, 'woken', {who: 't1', by: 'f'}]]],
    [[{op: 'await', item: 'f', who: 't2'}, {op: 'then', item: 'f', label: 'three'}], [[0, 'awaited', {item: 'f', who: 't2', ready: true}], [1, 'called', {item: 'f', labels: ['three']}]]]], {items, setup});
  plays('future: a failure wakes who awaits, and what was hung on it is dropped, uncalled', [thread('t1')], [
    [[{op: 'await', item: 'f', who: 't1'}, {op: 'then', item: 'f', label: 'one'}, {op: 'reject', item: 'f', v: 'no'}], [[0, 'awaited', {item: 'f', who: 't1', ready: false}], [0, 'blocked', {who: 't1', on: 'f'}],
      [2, 'settled', {item: 'f', ok: false, woken: ['t1']}], [2, 'dropped', {item: 'f', labels: ['one']}], [2, 'woken', {who: 't1', by: 'f'}]]],
    [[{op: 'then', item: 'f', label: 'late'}, {op: 'reject', item: 'g', v: 'no'}], [[0, 'dropped', {item: 'f', labels: ['late']}], [1, 'settled', {item: 'g', ok: false, woken: []}]]]], {items, setup}); }
{ const items = things('a', 'b', 'c'), setup = spawn('a', 'b', 'c'), send = item => O('send', 'c1', {item}), recv = O('recv', 'c1'), who = {from: 's', to: 'r'};
  plays('channel: buffered, stopped when full, refilled when a place is freed; handed over to a waiting receiver; closed', [ent('c1', 'channel', {...who, cap: 1}), thread('s'), thread('r')], [
    [[send('a'), send('b')], [[0, 'buffered', {ent: 'c1', item: 'a', from: 's'}], [1, 'stopped', {ent: 'c1', item: 'b', who: 's'}], [1, 'blocked', {who: 's', on: 'c1'}]]],
    [[recv], [[0, 'received', {ent: 'c1', item: 'a', who: 'r'}], [0, 'refilled', {ent: 'c1', item: 'b', from: 's'}], [0, 'woken', {who: 's', by: 'c1'}]]],
    [[recv, recv], [[0, 'received', {ent: 'c1', item: 'b', who: 'r'}], [1, 'waiting', {ent: 'c1', who: 'r'}], [1, 'blocked', {who: 'r', on: 'c1'}]]],
    [[send('c')], [[0, 'delivered', {ent: 'c1', item: 'c', from: 's', to: 'r'}], [0, 'woken', {who: 'r', by: 'c1'}]]],
    [[recv, O('close', 'c1')], [[0, 'waiting', {ent: 'c1', who: 'r'}], [0, 'blocked', {who: 'r', on: 'c1'}], [1, 'closed', {ent: 'c1', woken: ['r']}], [1, 'woken', {who: 'r', by: 'c1'}]]]], {items, setup});
  plays('channel without a buffer: the receiver takes it straight from the stopped sender', [ent('c1', 'channel', {...who, cap: 0}), thread('s'), thread('r')], [
    [[send('a'), recv], [[0, 'stopped', {ent: 'c1', item: 'a', who: 's'}], [0, 'blocked', {who: 's', on: 'c1'}], [1, 'received', {ent: 'c1', item: 'a', who: 'r', from: 's'}], [1, 'woken', {who: 's', by: 'c1'}]]]], {items, setup}); }
plays('timer: once goes off and is done, every goes on', [ent('t', 'timer'), ent('u', 'timer', {kind: 'every'})], [
  [[O('arm', 't', {for: '1 s'}), O('arm', 'u', {for: '1 s'}), O('tick', 'u', {left: .5}), O('fire', 't'), O('fire', 'u'), O('fire', 'u')], [[3, 'fired', {ent: 't', count: 1, rearmed: false}], [4, 'fired', {ent: 'u', count: 1, rearmed: true}], [5, 'fired', {ent: 'u', count: 2, rearmed: true}]]]]);

/* ---- gates, versions, counters, arrays ---- */
{ const see = (rule, a, b) => O('check', 'g', {rule, a, b}), told = (op, rule, ok) => [op, 'checked', {ent: 'g', rule, ok}], turned = (op, from, to) => [op, 'verdict', {ent: 'g', from, to}];
  plays('gate with rules: every check says how it went, the verdict only when it changes', [ent('g', 'gate', {rules: [{id: 'm', a: 'x', b: 'y', cmp: '<'}, {id: 'n', a: 'x', b: 'y', cmp: '=='}]})], [
    [[see('m', 1, 2), see('n', 1, 1)], [told(0, 'm', true), told(1, 'n', true), turned(1, 'wait', 'open')]],
    [[see('m', 1, 3), see('m', 3, 1), see('n', 1, 2)], [told(0, 'm', true), told(1, 'm', false), turned(1, 'open', 'shut'), told(2, 'n', false)]],
    [[O('reset', 'g'), O('reset', 'g')], [turned(0, 'shut', 'wait')]]]);
  const vote = (who, yes) => O('vote', 'g', {who, yes}), counted = (op, who, yes, count) => [op, 'voted', {ent: 'g', who, yes, count}];
  plays('gate with votes: count is the yes votes so far; open once there are enough', [ent('g', 'gate', {votes: {of: 3, need: 2}}), thread('a'), thread('b'), thread('c')], [
    [[vote('a', true), vote('b', false), vote('c', true)], [counted(0, 'a', true, 1), counted(1, 'b', false, 1), counted(2, 'c', true, 2), turned(2, 'wait', 'open')]]]); }
plays('version: the old one is replaced; how many still pin it', [ent('v', 'version', {versions: [{id: 'v1', label: '1'}], current: 'v1'}), thread('a'), thread('b')], [
  [[O('fork', 'v', {id: 'v2', label: '2', from: 'v1'}), O('pin', 'v', {id: 'v1', who: 'a'}), O('pin', 'v', {id: 'v1', who: 'b'}), O('pin', 'v', {id: 'v2', who: 'b'}), O('swap', 'v', {to: 'v2'}), O('swap', 'v', {to: 'v2'})], [[4, 'replaced', {ent: 'v', old: 'v1', new: 'v2'}]]],
  [[O('unpin', 'v', {id: 'v1', who: 'a'}), O('unpin', 'v', {id: 'v1', who: 'b'})], [[0, 'unpinned', {ent: 'v', id: 'v1', who: 'a', left: 1}], [1, 'unpinned', {ent: 'v', id: 'v1', who: 'b', left: 0}]]]]);
plays('counter: a cas that goes in and one that does not', [ent('n', 'counter', {value: 5})], [[[O('cas', 'n', {expect: 5, set: 6}), O('cas', 'n', {expect: 5, set: 7})], [[0, 'cas', {ent: 'n', ok: true, was: 5}], [1, 'cas', {ent: 'n', ok: false, was: 6}]]]]);
{ const cells = (op, name, who, cells, more) => [op, name, {ent: 'p', who, cells, ...more}];
  plays('array: which cells were given out, freed and cached; when no clean one is left the last cached one goes', [ent('p', 'array', {cols: 2, rowsN: 2})], [
    [[O('alloc', 'p', {who: 'a', n: 2}), O('hash', 'p', {who: 'a'}), O('hash', 'p', {who: 'a'}), O('alloc', 'p', {who: 'b', n: 1}), O('free', 'p', {who: 'a'})],
      [cells(0, 'allocated', 'a', [0, 1], {evicted: []}), cells(1, 'hashed', 'a', [0, 1]), cells(3, 'allocated', 'b', [2], {evicted: []}), cells(4, 'freed', 'a', [0, 1])]],
    [[O('alloc', 'p', {who: 'c', n: 2}), O('alloc', 'p', {who: 'd', n: 1, hashed: true}), O('free', 'p', {who: 'x'})], [cells(0, 'allocated', 'c', [3, 1], {evicted: [1]}), cells(1, 'allocated', 'd', [0], {evicted: []})]]], {items: things('a', 'b', 'c', 'd', 'x')}); }

/* ---- structures ---- */
plays('list: the neighbours of what comes and goes; moved to the front only from somewhere else', [ent('L', 'list', {nodes: [{id: 'a', label: 'a'}, {id: 'b', label: 'b'}]})], [
  [[O('insert', 'L', {id: 'c', label: 'c', after: 'a'}), O('insert', 'L', {id: 'h', label: 'h', at: 'head'}), O('insert', 'L', {id: 't', label: 't', at: 'tail'})],
    [[0, 'linked', {ent: 'L', id: 'c', prev: 'a', next: 'b'}], [1, 'linked', {ent: 'L', id: 'h', prev: null, next: 'a'}], [2, 'linked', {ent: 'L', id: 't', prev: 'b', next: null}]]],
  [[O('remove', 'L', {id: 'c'}), O('tofront', 'L', {id: 'b'}), O('tofront', 'L', {id: 'b'})], [[0, 'unlinked', {ent: 'L', id: 'c', prev: 'a', next: 'b'}], [1, 'movedFront', {ent: 'L', id: 'b', from: 2}]]]]);
plays('skip list: the way a search takes, and where a new one goes in', [ent('S', 'skiplist', {levels: 2, nodes: [{id: 'a', key: 1, h: 1}, {id: 'b', key: 3, h: 2}, {id: 'c', key: 5, h: 1}]})], [
  [[O('find', 'S', {key: 5}), O('find', 'S', {key: 0}), O('find', 'S', {off: true})], [[0, 'searched', {ent: 'S', key: 5, path: [[null, 2], ['b', 2], ['b', 1], ['c', 1]], hit: true}], [1, 'searched', {ent: 'S', key: 0, path: [[null, 2], [null, 1]], hit: false}]]],
  [[O('insert', 'S', {id: 'd', key: 4, h: 2, label: 'd'}), O('insert', 'S', {id: 'z', key: 0, h: 1, label: 'z'})], [[0, 'inserted', {ent: 'S', id: 'd', after: 'b', h: 2}], [1, 'inserted', {ent: 'S', id: 'z', after: null, h: 1}]]]]);
{ const swap = (op, a, b, ids) => [op, 'swapped', {ent: 'H', a, b, ids}];
  plays('heap: every exchange on its own and in order, ids[0] being the one that travels', [ent('H', 'heap', {kind: 'min', items: [['a', 1], ['b', 2], ['c', 5], ['d', 3], ['e', 4], ['f', 6], ['g', 7]].map(([id, key]) => ({id, key}))})], [
    [[O('pop', 'H')], [[0, 'popped', {ent: 'H', id: 'a'}], [0, 'tookLast', {ent: 'H', id: 'g', to: 0}], swap(0, 0, 1, ['g', 'b']), swap(0, 1, 3, ['g', 'd'])]],
    [[O('push', 'H', {id: 'h', key: 1})], [swap(0, 6, 2, ['h', 'c']), swap(0, 2, 0, ['h', 'b'])]],
    [[O('remove', 'H', {id: 'd'}), O('rekey', 'H', {id: 'g', key: 0})], [[0, 'tookLast', {ent: 'H', id: 'c', to: 1}], swap(0, 1, 4, ['c', 'e']), swap(1, 3, 1, ['g', 'e']), swap(1, 1, 0, ['g', 'h'])]]]);
  plays('heap: the last one left goes without anything taking its place', [ent('H', 'heap', {items: [{id: 'a', key: 1}]})], [[[O('pop', 'H')], [[0, 'popped', {ent: 'H', id: 'a'}]]]]); }
{ const put = (key, hash, value = '1') => O('insert', 'T', {key, value, hash}), placed = (op, key, ...probes) => [op, 'placed', {ent: 'T', key, home: probes[0], slot: probes[probes.length - 1], probes}];
  plays('hash table, probing: the slots looked at, around the end too; a tombstone is walked over and used again; where all go in a bigger one', [ent('T', 'hashtable', {buckets: 5, scheme: 'probe', entries: []})], [
    [[put('k1', 1), put('k2', 6), put('k2', 6, '2')], [placed(0, 'k1', 1), placed(1, 'k2', 1, 2), [2, 'updated', {ent: 'T', key: 'k2'}]]],
    [[O('remove', 'T', {key: 'k1'}), O('find', 'T', {key: 'k3', hash: 1}), O('find', 'T', {key: 'k2', hash: 6})], [[0, 'tombstone', {ent: 'T', key: 'k1', slot: 1}], [1, 'searched', {ent: 'T', key: 'k3', path: [1, 2, 3], hit: false}], [2, 'searched', {ent: 'T', key: 'k2', path: [1, 2], hit: true}]]],
    [[put('k4', 4), put('k5', 9), put('k6', 11)], [placed(0, 'k4', 4), placed(1, 'k5', 4, 0), placed(2, 'k6', 1)]],
    [[O('rehash', 'T', {buckets: 8})], [[0, 'rehashed', {ent: 'T', from: 5, to: 8, moves: [{key: 'k2', from: 2, to: 6}, {key: 'k4', from: 4, to: 4}, {key: 'k5', from: 0, to: 1}, {key: 'k6', from: 1, to: 3}]}]]]]);
  plays('hash table, chains: the bucket, the keys compared, the new buckets', [ent('T', 'hashtable', {buckets: 2, scheme: 'chain', entries: [{key: 'a', value: '1', hash: 0}]})], [
    [[put('b', 2), O('find', 'T', {key: 'b', hash: 2}), O('remove', 'T', {key: 'a'}), O('rehash', 'T', {buckets: 3})], [placed(0, 'b', 0), [1, 'searched', {ent: 'T', key: 'b', path: [0, 'a', 'b'], hit: true}], [3, 'rehashed', {ent: 'T', from: 2, to: 3, moves: [{key: 'b', from: 0, to: 2}]}]]]]); }
{ const enq = v => O('enq', 'R', {v}), at = (op, name, slot, wrapped) => [op, name, {ent: 'R', slot, wrapped}];
  plays('ring: where it writes and reads, when that starts over, what is overwritten', [ent('R', 'ring', {slots: 3, full: 'overwrite'})], [
    [[enq('x'), enq('y'), enq('z')], [at(0, 'enqueued', 0, false), at(1, 'enqueued', 1, false), at(2, 'enqueued', 2, true)]],
    [[enq('u'), O('deq', 'R'), O('deq', 'R')], [[0, 'overwrote', {ent: 'R', slot: 0}], at(0, 'enqueued', 0, false), at(1, 'dequeued', 1, false), at(2, 'dequeued', 2, true)]]]);
  plays('ring: the next node clockwise, past the end or not', [ent('R', 'ring', {slots: 8})], [
    [[O('place', 'R', {id: 'p', at: 1, label: 'p', kind: 'node'}), O('place', 'R', {id: 'q', at: 4, label: 'q'}), O('find', 'R', {from: 3}), O('find', 'R', {from: 0})], [[2, 'found', {ent: 'R', from: 3, at: 1, id: 'p', wrapped: true}], [3, 'found', {ent: 'R', from: 0, at: 1, id: 'p', wrapped: false}]]]]); }
{ const add = (id, size) => O('append', 'G', {id, size, label: id}), wrote = (op, id, ...segs) => [op, 'appended', {ent: 'G', id, segs}], G = onFull => ent('G', 'log', {range: [0, 100], blockSize: 10, onFull});
  plays('log: a record that does not fit fills the block up first; which records a truncate drops', [G('pad')], [[[add('r1', 7), add('r2', 5), O('truncate', 'G', {to: 10})], [wrote(0, 'r1', [0, 7]), [1, 'padded', {ent: 'G', from: 7, to: 10}], wrote(1, 'r2', [10, 15]), [2, 'truncated', {ent: 'G', to: 10, dropped: ['r1']}]]]]);
  plays('log: a record that does not fit is cut where the block ends', [G('split')], [[[add('r1', 7), add('r2', 15)], [wrote(0, 'r1', [0, 7]), wrote(1, 'r2', [7, 10], [10, 20], [20, 22])]]]); }
{ const call = id => O('call', 'C', {id, fn: id});
  plays('call stack: who returns to whom; a throw takes frame after frame off until somebody catches it, or nobody', [ent('C', 'callstack', {frames: [{id: 'main', fn: 'main'}]})], [
    [[call('f'), call('g'), call('h'), O('return', 'C', {v: 1, into: 'x'})], [[3, 'returned', {ent: 'C', frame: 'h', into: 'g'}]]],
    [[O('throw', 'C', {v: 'E', catch: 'main'})], [[0, 'unwound', {ent: 'C', gone: ['g', 'f'], caughtBy: 'main'}]]],
    [[call('k'), O('throw', 'C', {v: 'E'})], [[1, 'unwound', {ent: 'C', gone: ['k', 'main'], caughtBy: null}]]],
    [[call('m'), O('return', 'C')], [[1, 'returned', {ent: 'C', frame: 'm', into: null}]]]]); }

/* ---- numbers ---- */
{ const T = (id, shape, values) => ent(id, 'tensor', {shape, values}), moved = (op, ent, from, to, dim, ...range) => [op, 'moved', {ent, from, to, dim, range}];
  plays('tensor: which part went where, in the numbering of the big one; numbers worked out only when both sides have them; the shape before', [T('A', [2, 2], [[1, 2], [3, 4]]), T('B', [2, 2], [[1, 0], [0, 1]]), T('C', [2, 2]), T('N', [2, 2]), T('P', [2, 1]), T('Q', [2, 1]), T('row', [2])], [
    [[O('take', 'A', {dim: 0, index: 1, into: 'row'}), O('split', 'A', {dim: 1, into: ['P', 'Q']}), O('concat', 'C', {dim: 1, from: ['Q', 'P']})],
      [moved(0, 'A', 'A', 'row', 0, 1, 2), moved(1, 'A', 'A', 'P', 1, 0, 1), moved(1, 'A', 'A', 'Q', 1, 1, 2), moved(2, 'C', 'Q', 'C', 1, 0, 1), moved(2, 'C', 'P', 'C', 1, 1, 2)]],
    [[O('matmul', 'C', {from: ['A', 'B']}), O('add', 'C', {from: ['A', 'B']}), O('add', 'C', {from: ['A', 'N']}), O('reshape', 'C', {shape: [4]})], [[0, 'computed', {ent: 'C', how: 'matmul', from: ['A', 'B']}], [1, 'computed', {ent: 'C', how: 'add', from: ['A', 'B']}], [3, 'reshaped', {ent: 'C', from: [2, 2], to: [4]}]]]]); }
{ const cut = (op, dropped, kept) => [op, 'cut', {ent: 'S', dropped, kept}];
  plays('distribution: who is cut and who stays, normalised again once they are probabilities, who is picked', [ent('S', 'dist', {items: [['c', 1], ['a', 3], ['b', 2]].map(([id, v]) => ({id, label: id, v}))})], [
    [[O('cut', 'S', {top: 2}), O('softmax', 'S'), O('pick', 'S', {how: 'max'}), O('pick', 'S', {u: .9})], [cut(0, ['c'], ['a', 'b']), [2, 'picked', {ent: 'S', id: 'a', how: 'max'}], [3, 'picked', {ent: 'S', id: 'b', how: 'u'}]]],
    [[O('cut', 'S', {p: .5}), O('cut', 'S', {top: 5})], [cut(0, ['b'], ['a']), [0, 'normalized', {ent: 'S'}], cut(1, [], ['a'])]]]); }
{ const land = (ent, id, v) => O('land', ent, {id, v});
  plays('buckets: the mark it lands on and what is wasted, or why it lands on none', [ent('K', 'buckets', {marks: [4, 8, 16], mode: 'up', maxRatio: 2}), ent('D', 'buckets', {marks: [4, 8], mode: 'down'})], [
    [[land('K', 'a', 3), land('K', 'b', 20), land('K', 'c', 1), land('D', 'd', 11)], [[0, 'landed', {ent: 'K', id: 'a', mark: 4, waste: 1}], [1, 'rejected', {ent: 'K', id: 'b', reason: 'range'}], [2, 'rejected', {ent: 'K', id: 'c', reason: 'ratio'}], [3, 'landed', {ent: 'D', id: 'd', mark: 8, waste: 3}]]]]); }
{ const edge = (from, to, off) => O('edge', 'G', {from, to, ...(off && {off})}), forgot = op => [op, 'forgot', {ent: 'G'}], layers = (op, layers) => [op, 'relayered', {ent: 'G', layers}];
  plays('graph: the order, the cycle, the numbers of a visit; a change moves only some layers and makes what was found out void', [ent('G', 'graph', {cyclic: true, nodes: ['c', 'a', 'b'].map(id => ({id, label: id})), edges: [['a', 'b']]})], [
    [[O('sort', 'G'), edge('b', 'c'), O('find', 'G', {cycle: true}), O('visit', 'G', {id: 'a'}), O('visit', 'G', {id: 'b'})], [[0, 'sorted', {ent: 'G', order: ['c', 'a', 'b']}], forgot(1), layers(1, {c: 2}), [2, 'cycle', {ent: 'G', ids: null}], [3, 'visited', {ent: 'G', id: 'a', n: 1}], [4, 'visited', {ent: 'G', id: 'b', n: 2}]]],
    [[edge('c', 'a'), O('find', 'G', {cycle: true})], [forgot(0), layers(0, {c: 0, a: 1, b: 2}), [1, 'cycle', {ent: 'G', ids: ['c', 'a', 'b']}]]],
    [[O('find', 'G', {off: true}), O('node', 'G', {id: 'd', label: 'd'}), edge('c', 'a', true)], [layers(2, {a: 0, b: 1, c: 2})]]]); }

/* ---- control flow ---- */
{ const go = to => O('advance', 'L', to && {to}), at = (op, station, round) => [op, 'arrived', {ent: 'L', station, round}], skip = (op, ...stations) => [op, 'skipped', {ent: 'L', stations}], round = (op, round) => [op, 'newRound', {ent: 'L', round}];
  plays('loop: skipped ahead; a continue skips the rest of its round, a round that starts late what lies before', [ent('L', 'loop', {stations: ['a', 'b', 'c', 'd'].map(id => ({id, label: id}))})], [
    [[go(), go('c')], [round(0, 1), at(0, 'a', 1), skip(1, 'b'), at(1, 'c', 1)]],
    [[go('a')], [skip(0, 'd'), round(0, 2), at(0, 'a', 2)]],
    [[go('a'), go('d'), go('b')], [skip(0, 'b', 'c', 'd'), round(0, 3), at(0, 'a', 3), skip(1, 'b', 'c'), at(1, 'd', 3), round(2, 4), skip(2, 'a'), at(2, 'b', 4)]],
    [[O('break', 'L')], [[0, 'left', {ent: 'L', rounds: 4}]]]]); }
{ const adv = item => O('advance', 'P', item && {item}), went = (op, item, from, to, dir) => [op, 'advanced', {ent: 'P', item, from, to, dir}], back = (op, item, stage, auto) => [op, 'turnedBack', {ent: 'P', item, stage, auto}];
  plays('pipeline: in, turned back by itself at the innermost stage, out again; and turned back by the scene', [ent('P', 'pipeline', {onion: true, w: 900, stages: ['s1', 's2', 's3'].map(id => ({id, label: id}))})], [
    [[adv('r'), adv('r'), adv('r')], [went(0, 'r', null, 's1', 'in'), went(1, 'r', 's1', 's2', 'in'), went(2, 'r', 's2', 's3', 'in')]],
    [[adv('r'), adv('r')], [back(0, 'r', 's3', true), went(0, 'r', 's3', 's2', 'out'), went(1, 'r', 's2', 's1', 'out')]],
    [[adv(), O('turn', 'P')], [went(0, null, null, 's1', 'in'), back(1, null, 's1', false)]]], {items: things('r'), setup: spawn('r')}); }
{ const D = (id, by, branches) => ent(id, 'dispatch', {by, key: 'k', branches: branches.map(b => ({label: b.id, ...b}))}), to = (op, ent, branch, why, item, key) => [op, 'routed', {ent, item, branch, why, ...(key !== undefined && {key})}];
  plays('dispatch: which branch, and why that one', [D('M', 'match', [{id: 'x', when: {lo: 0, hi: 5}}, {id: 'y', default: true}]), D('H', 'hash', [{id: 'p'}, {id: 'q'}]), D('R', 'round', [{id: 'u'}, {id: 'v'}])], [
    [[O('choose', 'M', {key: 3, item: 'r'}), O('choose', 'M', {key: 9})], [to(0, 'M', 'x', 'match', 'r', 3), to(1, 'M', 'y', 'default', null, 9)]],
    [[O('choose', 'H', {key: 'k', hash: 5}), O('choose', 'R'), O('choose', 'R'), O('choose', 'R')], [to(0, 'H', 'q', 'hash', null, 'k'), to(1, 'R', 'u', 'round', null), to(2, 'R', 'v', 'round', null), to(3, 'R', 'u', 'round', null)]]], {items: things('r'), setup: spawn('r')}); }
{ const over = (op, from, to, on) => [op, 'transitioned', {ent: 'M', from, to, on}];
  plays('state machine: twice from a state to itself is two transitions', [ent('M', 'statemachine', {start: 'a', states: ['a', 'b'].map(id => ({id, label: id})), transitions: [{from: 'a', to: 'a', on: 'tick'}, {from: 'a', to: 'b', on: 'end'}]})], [
    [[O('go', 'M', {on: 'tick'}), O('go', 'M', {on: 'tick'})], [over(0, 'a', 'a', 'tick'), over(1, 'a', 'a', 'tick')]],
    [[O('go', 'M', {to: 'b'})], [over(0, 'a', 'b', 'end')]]]); }

/* ---- one thing in several hands ---- */
{ const items = things('m', 'n', 'b'), setup = [...spawn('m', 'n'), {op: 'spawn', item: 'b', at: ['q']}], I = (op, item, more) => ({op, item, ...more}), subs = ['s1', 's2', 's3'].map(id => ent(id, 'external'));
  const wires = [['w3', 's3'], ['w1', 's1'], ['w1b', 's1'], ['w2', 's2', true]].map(([id, to, hidden]) => ({id, a: ['ext', 'r'], b: [to, 'l'], kind: 'data', hidden})), fanned = (op, item, to, wires) => [op, 'fanned', {item, to, copies: to.map(e => item + '@' + e), wires}];
  const back = (op, item, who, left, auto) => [op, 'unborrowed', {item, who, left, auto}];
  plays('fanout: everybody at the end of a shown wire, once each and as declared; after subscribing one more, after unsubscribing one less, then nobody', [ent('q', 'queue'), ...subs], [
    [[I('fanout', 'm', {keep: true})], [fanned(0, 'm', ['s3', 's1'], ['w3', 'w1'])]],
    [[I('gone', 'm@s1'), I('gone', 'm@s3'), {op: 'wire', id: 'w2'}, {op: 'wire', id: 'w1', show: false}, I('fanout', 'm', {wires: ['w2', 'w1b']})], [fanned(4, 'm', ['s1', 's2'], ['w1b', 'w2'])]],
    [[...['w3', 'w1b', 'w2'].map(id => ({op: 'wire', id, show: false})), I('fanout', 'n')], [fanned(3, 'n', [], [])]]], {items, setup, wires});
  plays('borrow: what was given back and how many are left; a copy and a borrow say nothing; whoever goes, or is fanned out, gives back by itself', [ent('q', 'queue'), thread('t'), ...subs], [
    [[I('borrow', 'm', {who: 't'}), I('borrow', 'm', {who: 'b'}), I('borrow', 'n', {who: 'b', mut: true}), I('copy', 'm', {as: 'c', to: ['q']}), I('unborrow', 'm', {who: 't'})], [back(4, 'm', 't', 1, false)]],
    [[I('gone', 'b'), I('borrow', 'm', {who: 'n'}), I('borrow', 'm', {who: 't'})], [back(0, 'm', 'b', 0, true), back(0, 'n', 'b', 0, true)]],
    [[I('fanout', 'n', {wires: ['w1']})], [fanned(0, 'n', ['s1'], ['w1']), back(0, 'm', 'n', 1, true)]]], {items, setup, wires}); }

/* ---- calls to another machine ---- */
{ const wires = [['w'], ['d', true]].map(([id, dedup]) => ({id, a: ['t', 'r'], b: ['ext', 'l'], kind: 'ipc', dedup})), rpc = (id, wire, fate) => ({op: 'rpc', id, wire, fate}), reply = (id, fate) => ({op: 'reply', id, fate}), out = id => ({op: 'timeout', id});
  const ran = (op, id, wire, n) => [op, 'ran', {id, wire, n}], known = (op, id, wire) => [op, 'deduped', {id, wire}], waits = (op, id) => [op, 'blocked', {who: 't', on: id}], goes = (op, id) => [op, 'woken', {who: 't', by: id}], got = (op, id, attempt) => [op, 'completed', {id, attempt}], late = (op, id) => [op, 'late', {id}], T = [thread('t')];
  plays('rpc: the request is lost and says nothing of it; given up, sent again, carried out once, answered', T, [[[rpc('c', 'w', 'lost')], [waits(0, 'c')]], [[out('c')], [goes(0, 'c')]], [[rpc('c', 'w', 'ok')], [ran(0, 'c', 'w', 1), waits(0, 'c')]], [[reply('c', 'ok')], [got(0, 'c', 2), goes(0, 'c')]]], {wires});
  plays('rpc: arrives twice, the other side knows no ids: carried out twice; the second answer is late', T, [[[rpc('c', 'w', 'dup')], [ran(0, 'c', 'w', 1), ran(0, 'c', 'w', 2), waits(0, 'c')]], [[reply('c', 'ok'), reply('c', 'ok')], [got(0, 'c', 1), goes(0, 'c'), late(1, 'c')]]], {wires});
  plays('rpc: arrives twice, the other side knows its ids: carried out once, recognised once, and again when it is sent again', T, [[[rpc('c', 'd', 'dup')], [ran(0, 'c', 'd', 1), known(0, 'c', 'd'), waits(0, 'c')]], [[out('c'), rpc('c', 'd', 'ok')], [goes(0, 'c'), known(1, 'c', 'd'), waits(1, 'c')]]], {wires});
  plays('rpc: the answer is lost and says nothing of it; sent again it is carried out a second time, and one answer will do', T, [[[rpc('c', 'w', 'ok'), reply('c', 'lost')], [ran(0, 'c', 'w', 1), waits(0, 'c')]], [[out('c'), rpc('c', 'w', 'ok'), reply('c', 'ok')], [goes(0, 'c'), ran(1, 'c', 'w', 2), waits(1, 'c'), got(2, 'c', 2), goes(2, 'c')]]], {wires});
  plays('rpc: an answer to a caller that has given up is late; the answer to the first attempt completes the second; a caller that is no thread is neither blocked nor woken', T, [
    [[rpc('c', 'w', 'ok'), out('c'), reply('c', 'ok')], [ran(0, 'c', 'w', 1), waits(0, 'c'), goes(1, 'c'), late(2, 'c')]], [[rpc('b', 'w', 'ok'), out('b'), rpc('b', 'w', 'lost'), reply('b', 'ok')], [ran(0, 'b', 'w', 1), waits(0, 'b'), goes(1, 'b'), waits(2, 'b'), got(3, 'b', 2), goes(3, 'b')]],
    [[rpc('x', 'e', 'ok'), reply('x', 'ok')], [ran(0, 'x', 'e', 1), got(1, 'x', 1)]]], {wires: [...wires, {id: 'e', a: ['ext', 'r'], b: ['t', 'l'], kind: 'ipc'}]}); }

/* ---- two things side by side ---- */
{ const cmp = (a, b) => ({op: 'compare', a, b}), said = (op, a, b, diff = [], onlyA = [], onlyB = [], what = 'values', same = !(diff.length + onlyA.length + onlyB.length)) => [op, 'compared', {a, b, what, same, diff: diff.map(([at, how]) => ({at, how})), onlyA, onlyB}], stale = (op, a, b, by) => [op, 'stale', {a, b, by}];
  plays('compare, array: the same, dropped when one is written to, then the cell that differs; the same value again changes nothing', ['A', 'B'].map(id => ent(id, 'array', {cols: 2, rowsN: 2})), [
    [[cmp('A', 'B')], [said(0, 'A', 'B')]], [[O('put', 'B', {at: [1, 0], v: 7})], [stale(0, 'A', 'B', 'B')]], [[cmp('A', 'B'), O('put', 'B', {at: 2, v: '7'}), {op: 'uncompare'}, O('put', 'A', {at: 0, v: 1})], [said(0, 'A', 'B', [[2, 'value']])]]]);
  plays('compare, record: by name, a field only one has, a field inside another; unfolding changes nothing', [['A', ['len', 'old']], ['B', ['new', 'len']]].map(([id, F]) => ent(id, 'record', {fields: [...F.map(i => ({id: i, label: i, size: 4})), {id: 'in', label: 'in', size: 4, fields: [{id: 'k', label: 'k', size: 4}]}]})), [
    [[O('write', 'A', {field: 'len', v: 3}), O('write', 'B', {field: 'len', v: '3'}), O('write', 'B', {field: 'in.k', v: 'x'}), cmp('A', 'B')], [said(3, 'A', 'B', [['in.k', 'value']], ['old'], ['new'])]],
    [[O('zoom', 'A', {field: 'in'}), O('write', 'A', {field: 'in.k', v: 'x'}), cmp('A', 'B')], [stale(1, 'A', 'B', 'A'), said(2, 'A', 'B', [], ['old'], ['new'])]]]);
  plays('compare, tensor: cells within 1e-9, a cell that differs; two shapes; nothing but a shape', [ent('A', 'tensor', {shape: [1, 2], values: [[1, 2]]}), ent('B', 'tensor', {shape: [1, 2], values: [[1 + 1e-12, 2]]}), ent('C', 'tensor', {shape: [2, 2]}), ent('D', 'tensor', {shape: [1, 2]})], [
    [[cmp('A', 'B')], [said(0, 'A', 'B')]], [[O('put', 'A', {at: [0, 1], v: 3}), cmp('A', 'B')], [stale(0, 'A', 'B', 'A'), said(1, 'A', 'B', [[[0, 1], 'value']])]], [[cmp('A', 'C'), cmp('A', 'D')], [said(0, 'A', 'C', [], [], [], 'shape', false), said(1, 'A', 'D', [], [], [], 'shape', true)]]]);
  { const N = (...L) => ({nodes: L.map(([id, label, parent]) => ({id, label, parent}))});
    plays('compare, tree: another label, another parent, both, and nodes only one has; a tag changes nothing', [ent('A', 'tree', N(['r', 'r'], ['a', 'x', 'r'], ['b', 'y', 'r'], ['c', 'z', 'a'], ['o', 'o', 'r'])), ent('B', 'tree', N(['r', 'r'], ['p', 'p', 'r'], ['a', 'X', 'r'], ['b', 'y', 'a'], ['c', 'Z', 'b']))], [
      [[cmp('A', 'B'), O('node', 'A', {id: 'a', set: {tag: 't'}}), O('unnode', 'A', {id: 'o'})], [said(0, 'A', 'B', [['a', 'label'], ['b', 'parent'], ['c', 'both']], ['o'], ['p']), stale(2, 'A', 'B', 'A')]]]); }
  plays('compare, map: a copy is the same as its original, until one of them is changed; a row only one has; an item that moves from one to the other changes both, and the first is named', [['A', ['p', 'q']], ['B', ['p', 'z']]].map(([id, R]) => ent(id, 'map', {rows: R.map(i => ({id: i, label: i}))})), [
    [[{op: 'move', item: 'm', to: ['A', 'p']}, {op: 'copy', item: 'm', as: 'm2', to: ['B', 'p']}, cmp('A', 'B')], [said(2, 'A', 'B', [], ['q'], ['z'])]], [[{op: 'set', item: 'm2', set: {tag: 'new'}}, cmp('A', 'B')], [stale(0, 'A', 'B', 'B'), said(1, 'A', 'B', [['p', 'items']], ['q'], ['z'])]],
    [[{op: 'move', item: 'm', to: ['B', 'z']}], [stale(0, 'A', 'B', 'A')]]], {items: things('m'), setup: spawn('m')}); }

/* ---- the setup, several operations in one beat, and the list of events ---- */
{ const t = trace({entities: [ent('n', 'counter', {value: 1})], setup: [O('cas', 'n', {expect: 1, set: 2})], steps: [{text: 't', beats: [O('cas', 'n', {expect: 2, set: 3}), [O('count', 'n', {by: 1}), O('cas', 'n', {expect: 0, set: 9})]]}, {text: 't'}]});
  check('what the setup makes of itself is events[0]; op counts through all beats of a step; a step without beats has none', json(t.events) === json([[{ev: 'cas', op: 0, ent: 'n', ok: true, was: 1}], [{ev: 'cas', op: 0, ent: 'n', ok: true, was: 2}, {ev: 'cas', op: 2, ent: 'n', ok: false, was: 4}], []]), t.events); }
const listed = [...read('scene-core.md').matchAll(/^\|[^|]*\| `(\w+)` \|/gm)].map(m => m[1]), kinds = new Set(listed);
check(`every one of the ${kinds.size} events listed in scene-core.md is written out above, and no other`, kinds.size > 0 && json([...kinds].sort()) === json([...used].sort()), {unlisted: [...used].filter(k => !kinds.has(k)), untested: listed.filter(k => !used.has(k))});

/* ---- the twelve real scenes ---- */
const SCENES = Object.fromEntries(['kafka', 'radix', 'toolbox', 'toolbox-wait', 'toolbox-time', 'toolbox-links', 'toolbox-bytes', 'toolbox-math', 'toolbox-flow', 'toolbox-share', 'toolbox-rpc'].map(n => [n, JSON.parse(read(`tests/fixtures/zoom-${n}.json`)).scene]));
SCENES.vllm = JSON.parse(read('scenes/vllm.json'));
for (const [name, scene] of Object.entries(SCENES)) {
  const {states, events} = trace(scene), ents = new Set(scene.entities.map(e => e.id)), items = new Set([...Object.keys(scene.items || {}), ...states.flatMap(s => Object.keys(s.item))]), some = new Set([...ents, ...items, ...states.flatMap(s => Object.keys(s.calls || {}))]);
  const groups = [scene.setup || [], ...scene.steps.map(s => (s.beats || []).flat())], bad = [];
  events.forEach((evs, i) => evs.forEach((e, k) => {
    const o = groups[i]?.[e.op], who = [e.who, e.by, e.on, ...(e.woken || [])].filter(v => v !== undefined && e.ev !== 'transitioned');
    if (!kinds.has(e.ev) || !o || (k && e.op < evs[k - 1].op)) bad.push(e);                                      // a listed name, an operation that is there, in the order of the operations
    else if (('ent' in e && (!ents.has(e.ent) || e.ent !== o.ent)) || (e.item != null && (!items.has(e.item) || (o.item !== undefined && e.ev !== 'refilled' && !e.auto && e.item !== o.item))) || !who.every(w => some.has(w) || (o.op === 'alloc' || o.op === 'free' || o.op === 'hash') && w === o.who)) bad.push(e);   // whose the cells of an array are is a free name: 'tmp', 'other'
  }));
  check(`${name}: replay gives the states of trace`, json(states) === json(replay(scene)));
  check(`${name}: one list of events per state (${events.flat().length} in all), each from an operation of that step, about things the scene declares`, events.length === states.length && !bad.length, bad.slice(0, 3));
}
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
