// 张量、分布、分档、图：tensor、dist、buckets、graph：一个状态该画成什么样（和 snapshot() 里这种实体的形状一样）。接口见 ../walk_scene.cjs 的 PLUG。
const sig3 = (v) => (Math.abs(v) < 1e-9 ? '0' : String(Number(v.toPrecision(3))));
const r = (v, n) => +(v + 1e-9).toFixed(n);
// 一维里画出来的下标：超过 max 的只画前 max-2 个、一个“…”（null）和最后一个
const visible = (n, max) => (n <= max ? Array.from({ length: n }, (_, i) => i) : [...Array.from({ length: max - 2 }, (_, i) => i), null, n - 1]);
const seen = (i, n, max) => (visible(n, max).includes(i) ? i : null);
const cap = (shape, d) => (shape.length === 3 && d === 0 ? 3 : 8);

function tensor(e, x) {
  const s = x.shape, n = s.length, V = s.map((k, d) => visible(k, cap(s, d))), named = e.dims && String(e.shape) === String(s), dim = (d) => (named ? `${e.dims[d]} ` : '') + s[d];
  const at = V.reduce((acc, L) => acc.flatMap((p) => L.map((i) => [...p, i])), [[]]).filter((p) => n < 3 || p[0] !== null);
  const vals = at.filter((p) => !p.includes(null) && x.vals[p] !== undefined), all = Object.values(x.vals), lo = Math.min(...all), hi = Math.max(...all);
  const out = {
    shape: s.join(' × '), dims: n === 1 ? [dim(0) + ' →'] : [...(n === 3 ? [dim(0) + ' 层'] : []), dim(n - 2) + ' ↓', dim(n - 1) + ' →'],
    cells: Object.fromEntries(vals.map((p) => [p, sig3(x.vals[p])])), drawn: at.length,
    slices: Object.fromEntries(Object.entries(x.slices).map(([id, q]) => [id, [q.dim, seen(q.from, s[q.dim], cap(s, q.dim)), seen(q.to, s[q.dim], cap(s, q.dim)), q.label || '']])),
  };
  if (e.heat) out.tall = Object.fromEntries(vals.map((p) => [p, r(hi > lo ? (x.vals[p] - lo) / (hi - lo) : 0.5, 2)]));
  return out;
}

function dist(e, x, { S }) {
  const live = x.bars.filter((q) => !q.cut), most = Math.max(1e-9, ...live.map((q) => Math.abs(q.v)));
  const out = {
    unit: x.prob ? '概率 %' : e.unit ? `分数（${e.unit}）` : '分数',
    bars: x.bars.map((q) => [q.id, q.label, x.prob ? sig3(q.v * 100) + '%' : sig3(q.v), q.cut ? '切掉' : Math.round(q.v / most * 20)]),
    got: x.pick ? [x.pick.id] : [],
  };
  if (S.steps.some((s) => (s.beats || []).flat().some((o) => o.op === 'pick' && o.ent === e.id && o.u !== undefined))) {
    out.belt = x.prob ? live.map((q) => [q.id, r(q.v, 3)]) : [];
    out.u = x.pick && x.pick.u != null ? [r(x.pick.u, 3), 'u = ' + sig3(x.pick.u)] : null;
  }
  return out;
}

function buckets(e, x) {
  const u = e.unit ? ' ' + e.unit : '', M = e.marks;
  return {
    marks: M.map(String), got: M.filter((m) => x.drops.some((q) => q.ok && q.mark === m)).map(String),
    drops: Object.fromEntries(x.drops.map((q) => {
      const off = q.mark === null ? 0 : sig3(Math.abs(q.mark - q.v)), say = q.mark === null ? '没有合适的档' : off === '0' ? '正好' : (e.mode === 'down' ? '多出 ' : '补 ') + off + u;
      return [q.id, [q.v < M[0] ? '更小' : q.v > M[M.length - 1] ? '更大' : r(q.v, 3), q.mark === null ? null : String(q.mark), !q.ok, q.label === undefined ? q.v + u : q.label, q.mark !== null && !q.ok ? `要${say}，补得太多，不用这一档` : say]];
    })),
  };
}

function graph(e, x) {
  const cyc = (x.found && x.found.cycle) || [], next = new Set(cyc.map((a, i) => `${a}>${cyc[(i + 1) % cyc.length]}`));
  return {
    nodes: Object.fromEntries(x.nodes.map((n) => {
      const v = x.visited.find((q) => q.id === n.id), m = x.marks[n.id];
      return [n.id, { label: n.label, note: n.note || null, tag: n.tag || null, n: v ? String(v.n) : null, order: x.order ? String(x.order.indexOf(n.id) + 1) : null, solid: !!v, mark: m ? m.color || '' : null, hot: cyc.includes(n.id) }];
    })),
    edges: Object.fromEntries(x.edges.map((q) => [`${q.from}>${q.to}`, [q.label || '', next.has(`${q.from}>${q.to}`)]])),
    legend: [...new Set(Object.values(x.marks).map((m) => m.label).filter(Boolean))].map((l) => '■ ' + l),
    found: !x.found ? '' : cyc.length ? `有环 · ${cyc.length} 个节点` : '没有环',
  };
}

module.exports = {
  ents: { tensor, dist, buckets, graph },
  slotted: ['graph'],
  refs: { tensor: (e, at) => at.map((i, d) => seen(i, e.shape[d], cap(e.shape, d))), graph: (e, at) => at }, // 没画出来的格子，指针落在“…”上
};
