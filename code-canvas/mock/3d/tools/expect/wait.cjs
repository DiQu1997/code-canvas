// 等待和同步：lock、bell、channel、timer，以及 Item 的种类 future：一个状态该画成什么样（和 snapshot() 里这种实体的形状一样）。接口见 ../walk_scene.cjs 的 PLUG。
// 一块牌子 = [谁, 印着的字…]：序号（排队的才有）、名字、↻（自旋着等）、R / W（读写锁）
const name = require('../names.cjs');
const line = (S, q, numbered, spin) => q.map((m, i) => [m.who, ...(numbered ? [String(i + 1)] : []), name(S, m.who), ...(spin ? ['↻'] : []), ...(m.mode ? [m.mode.toUpperCase()] : [])]);
const channels = (S) => S.entities.filter((e) => e.type === 'channel');
module.exports = {
  ents: {
    lock: (e, x, { S }) => ({
      kind: e.permits ? `已用 ${x.held.length} / ${e.permits}` : e.kind === 'rw' ? 'rw lock' : e.kind === 'spin' ? 'spin lock' : 'mutex',
      open: String(x.held.length === 0), free: x.held.length ? '' : '空着',
      held: line(S, x.held), waiting: line(S, x.waitq, true, e.kind === 'spin'),
    }),
    bell: (e, x, { S }) => ({
      kind: e.kind === 'latch' ? (x.left ? 'latch · 还差' : 'latch · 放行') : (e.kind || 'cond') + (x.rung ? ' · 响着' : ''),
      left: e.kind === 'latch' ? String(x.left) : '', on: String(!!x.rung || x.left === 0),
      none: x.waitq.length ? '' : '没人在等', waiting: line(S, x.waitq, true),
    }),
    channel: (e, x, { S, st }) => ({
      cap: e.cap || 0, closed: x.closed, send: line(S, x.sendq), recv: line(S, x.recvq),
      tally: [e.cap ? `${(st.loc[e.id + '/hand'] || []).length} / ${e.cap}` : '无缓冲', ...(x.sendq.length ? [`${x.sendq.length} 个等着发`] : []), ...(x.closed ? ['已关闭'] : [])].join(' · '),
    }),
    timer: (e, x) => ({ armed: String(x.armed), left: +x.left.toFixed(3), face: x.armed ? String(x.for) : '空闲', fired: e.kind === 'every' ? '×' + x.fired : '' }),
  },
  items: (d) => (d.kind !== 'future' ? undefined : [{ wait: `${d.label} …`, ok: `${d.label} = ${d.fut.v}`, err: `${d.label} ✕ ${d.fut.v}` }[d.fut.s], ...d.fut.then.map((l) => 'λ ' + l), ...(d.tag ? [d.tag] : [])]),
  over: (S, st) => ({
    await: Object.entries(st.item).flatMap(([id, d]) => (d.fut ? d.fut.waiters.map((who) => [who, id]) : [])).sort(),
    chanItems: Object.fromEntries(channels(S).map((e) => [e.id, { tube: st.loc[e.id + '/hand'] || [], door: st.loc[e.id + '/in'] || [] }])),
    left: 0,
  }),
};
