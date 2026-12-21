// 轨迹里的一轮 → 各零件要画的状态。全是纯函数：画面上的每样东西都从这一轮结束时的状态和这一轮的事件算出来。
import { RID } from './lib.js';

const RIDS = ['A', 'B', 'C'];

export function describer(meta) {
  const seq = Object.fromEntries(RIDS.map((r) => [r, [...meta.prompt[r], ...meta.out[r]]]));
  const P = meta.prompt.A.length;
  // 树里一个节点从根到它的 token 序列
  const pathOf = (tree, node) => {
    const byId = Object.fromEntries(tree.map((n) => [n.id, n]));
    const keys = [];
    for (let n = node; n; n = byId[n.parent]) keys.unshift(n.key);
    return keys.flat();
  };
  const owners = (path) => RIDS.filter((r) => path.every((t, i) => seq[r][i] === t));
  const text = (key) => key.map((t) => meta.tokText[t] ?? `‹${t}›`).join('').trim();
  // 一句话说这个节点是什么（不用节点的内部名字，照 story 第 10 节）
  function describe(tree, node) {
    const path = pathOf(tree, node), who = owners(path), start = path.length - node.key.length;
    if (!who.length) return path[0] === 0 ? (start === 0 ? '占位 token' : '占位之后的位置') : '别的内容';
    if (who.length > 1) return `${who.length === 3 ? '三条请求' : who.join('、')}共用的前 ${path.length} 个 token`;
    if (start >= P) return `${who[0]} 的输出`;
    if (path.length <= P) return start === 0 ? `${who[0]} 的提示` : `${who[0]} 独有的提示尾`;
    return `${who[0]} 的提示尾和输出`;
  }
  return { pathOf, owners, text, describe };
}

// 第 i 轮的第 k 个小站。画面 = 这一站的状态；"这一轮动过"的高亮只看这一站里的事件。
export function derive(trace, i, k, meta) {
  const D = describer(meta);
  const round = trace.rounds[i], stop = round.stops[k], st = stop.state;
  const before = k ? round.stops[k - 1] : null;
  const prevRound = i ? trace.rounds[i - 1].stops.at(-1).state : null;
  const prev = before ? before.state : prevRound;                       // 上一站的状态（跨轮就是上一轮的最后一站）
  const ev = round.events.slice(before ? before.upto : 0, stop.upto);   // 这一站里发生的事
  const sofar = round.events.slice(0, stop.upto);                       // 这一轮到这一站为止
  const N = trace.pool;

  // 每个槽此刻在哪
  const slot = {};
  for (let s = 1; s <= N; s++) slot[s] = { kind: 'lost' };
  st.free.forEach((s, k) => { slot[s] = { kind: 'free', q: k }; });
  for (const n of st.tree) for (const s of n.slots) slot[s] = { kind: n.lock > 0 ? 'prot' : 'evict' };
  for (const r of Object.values(st.rows)) {
    if (!r.owner) continue;
    for (const s of r.slots) if (slot[s] && slot[s].kind === 'lost') slot[s] = { kind: 'req', who: r.owner };
  }
  const hot = new Set();
  for (const e of ev) {
    if (e.t === 'launch') e.slots.flat().forEach((s) => hot.add(s));
    if (e.t === 'free') e.slots.forEach((s) => hot.add(s));
  }
  const count = { free: 0, evict: 0, prot: 0, req: 0, lost: 0 };
  for (let s = 1; s <= N; s++) count[slot[s].kind]++;

  // 前缀树：这一轮被逐出的节点按上一轮的位置留一个虚影
  const gone = [];
  for (const e of ev) {
    if (e.t !== 'evict') continue;
    for (const n of e.nodes) {
      const old = prev && prev.tree.find((p) => String(p.slots) === String(n.slots));
      if (old) gone.push(old);
    }
  }
  const was = new Set(prev ? prev.tree.map((n) => String(n.slots)) : []);
  const all = [...st.tree.map((n) => ({ ...n, ghost: false })), ...gone.map((n) => ({ ...n, ghost: true }))];
  const leaves = st.tree.filter((n) => n.leaf);
  const oldest = leaves.length ? leaves.reduce((a, b) => (a.age < b.age ? a : b)).id : null;
  const nodes = all.map((n) => {
    const path = D.pathOf(all, n), who = D.owners(path);
    return {
      id: n.id, parent: n.parent, slots: n.slots, lock: n.lock, ghost: n.ghost, leaf: n.leaf && !n.ghost,
      start: path.length - n.key.length, who, oldest: n.id === oldest && !n.ghost,
      fresh: !n.ghost && !was.has(String(n.slots)),
      label: D.describe(all, n), text: D.text(n.key),
    };
  });

  // req_to_token：四行。行还回去之后旧槽号留着，只去掉归谁（story 10.3 第 17 条）
  const rows = {};
  for (const [k, r] of Object.entries(st.rows)) {
    rows[k] = { owner: r.owner, last: r.last_owner, cells: r.slots.map((s) => ({ slot: s, ...(slot[s] || { kind: 'lost' }), hot: !!r.owner && hot.has(s) })) };
  }

  // 请求
  const reqs = {};
  for (const rid of RIDS) {
    const r = st.reqs[rid];
    if (!r) { reqs[rid] = { status: '还没到', tone: 'none', outputs: 0, max_new: null, row: null }; continue; }
    let status, tone;
    if (r.finished === 'FINISH_LENGTH') [status, tone] = [`结束：出了 ${r.outputs} 个`, 'done'];
    else if (r.finished) [status, tone] = ['失败结束', 'bad'];
    else if (r.where === 'WAITING') [status, tone] = ['在等待队列', 'wait'];
    else if (r.where === 'PREFILL_LAUNCHED') [status, tone] = ['在 prefill 批里', 'run'];   // 名单叫 prefill_launched：进了已组好的批，发射前后都在这张名单上
    else if (st.running_batch.includes(rid)) [status, tone] = ['在运行批里', 'run'];
    else [status, tone] = ['已剔出，最后一个在途', 'run'];
    // 算账那一站的状态是提交之前拍的：已经放行、还没发射的请求名单上仍在等待队列
    if (r.where === 'WAITING' && sofar.some((e) => e.t === 'verdict' && e.rid === rid && e.admitted)) [status, tone] = ['已放行，等发射', 'run'];
    reqs[rid] = { status, tone, outputs: r.outputs, max_new: r.max_new, row: r.row };
  }

  // 准入的账：这一轮建了账本、而且已经走到那一站，才有内容；算过几条就有几行
  const built = sofar.some((e) => e.t === 'ledger');
  const lastReserve = [...sofar].reverse().find((e) => e.t === 'reserve'), led = sofar.find((e) => e.t === 'ledger');
  const ledger = {
    on: built,
    rows: sofar.filter((e) => e.t === 'price').slice(-2).map((e) => ({ rid: e.rid, ask: e.charge, bal: Math.round(e.remaining * 10) / 10, ok: e.ok })),
    offset: lastReserve ? [lastReserve.total_offset, lastReserve.current_offset] : led ? [led.total_offset, led.current_offset] : [0, 0],
  };

  return { N, slot, hot, count, nodes, rows, reqs, ledger, state: st, prev, prevRound, roundEnd: round.stops.at(-1).state, events: ev, all: round.events, round, stop, k };
}

// 一个池子大小的一句话小结，以及时间轴上每一轮的记号
export function summary(trace) {
  const ev = trace.rounds.flatMap((r) => r.events.map((e) => ({ ...e, n: r.n })));
  const arr = ev.filter((e) => e.t === 'arrive');
  const refusedAtDoor = arr.every((e) => e.refused);
  const outs = Object.fromEntries(ev.filter((e) => e.t === 'release').map((e) => [e.rid, e.outputs]));
  const admit = (rid) => ev.find((e) => e.t === 'verdict' && e.rid === rid && e.admitted);
  const b = admit('B'), c = admit('C');
  const evictions = ev.filter((e) => e.t === 'evict' && e.evicted).length;
  const cWait = b && c ? c.n - b.n : null;
  return { refusedAtDoor, outs, cWait, evictions, rounds: trace.rounds.length, maxNew: arr[0] ? arr[0].max_new : null };
}

export function marks(round) {
  const has = (t, f = () => true) => round.events.some((e) => e.t === t && f(e));
  return {
    idle: round.idle,
    prefill: has('launch', (e) => e.mode === 'prefill'),
    decode: has('launch', (e) => e.mode === 'decode'),
    refused: has('verdict', (e) => !e.admitted) || has('arrive', (e) => e.refused),
    evict: has('evict', (e) => e.evicted > 0),
    done: has('release'),
    arrive: has('arrive'),
  };
}
export { RID };
