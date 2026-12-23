// 环、日志的记录、记录布局、调用栈：ring、log 的 append / truncate、record、callstack：一个状态该画成什么样（和 snapshot() 里这种实体的形状一样）。接口见 ../walk_scene.cjs 的 PLUG。
const sum = (L) => L.reduce((a, b) => a + b, 0);

function ring(e, x, { S, str }) {
  const on = (kind) => (S.setup || []).concat(S.steps.flatMap((s) => (s.beats || []).flat())).some((o) => o.ent === e.id && o.op === kind);
  const o = { vals: {}, who: {}, places: {}, cur: { ...x.cur }, found: x.found ? [x.found.from, x.found.at, x.found.id] : null };
  x.slots.forEach((q, i) => { if (q) { o.vals[i] = str(q.v); if (q.who) o.who[i] = q.who; } });
  for (const p of x.places) o.places[p.id] = [p.at, p.kind, p.label];
  if (e.full || on('enq')) {
    const mark = x.len === 0 ? '空' : x.len === e.slots ? '满' : '', n = `${x.len} / ${e.slots} 格`, hand = (e.cursors || []).length > 0;
    Object.assign(o, { r: x.r, w: x.w, n: hand && mark ? `${n} · ${mark}` : n, full: hand ? '' : mark });
  }
  return o;
}

// 没有记录的日志只有轴、游标、区间，walk_scene.cjs 自己核对
function log(e, x, { S, str }) {
  if (!e.blockSize && ![...(S.setup || []), ...S.steps.flatMap((s) => (s.beats || []).flat())].some((o) => o.op === 'append' && o.ent === e.id)) return {};
  const recs = {};
  for (const r of x.recs) recs[r.id] = { name: str(r.label ?? r.id), segs: r.segs.map(([a, b], k) => [a, b, b - a, k > 0]), hues: 1 }; // [从, 到, 写着的大小, 是不是接着的]
  return { recs, pads: x.pads, gone: x.start > e.range[0] ? x.start : null, end: x.end, n: x.end > e.range[0] ? `${x.recs.length} 条 · 末尾 ${x.end}` : '空的' };
}

function record(e, x, { str }) {
  const row = (F, pre, base) => { // 字段 → [字, 大小, 偏移, 填的值]
    const out = {};
    for (const f of F) {
      const inner = (f.fields || []).map((q) => x.vals[`${f.id}.${q.id}`]).filter((v) => v !== undefined);
      out[pre + f.id] = [f.label, f.size, base, str(pre + f.id in x.vals ? x.vals[pre + f.id] : inner.join(' · '))];
      base += f.size;
    }
    return out;
  };
  const at = e.fields.findIndex((f) => f.id === x.open), open = e.fields[at];
  return {
    fields: row(e.fields, '', 0), total: sum(e.fields.map((f) => f.size)),
    open: open ? [open.id, row(open.fields, open.id + '.', sum(e.fields.slice(0, at).map((f) => f.size)))] : null,
    cur: { ...x.cur }, spans: Object.fromEntries(Object.entries(x.spans).map(([k, s]) => [k, [s.from, s.to, str(s.label)]])),
  };
}

function callstack(e, x) {
  const n = x.frames.length, room = Math.max(1, Math.floor((e.h / 40 - 1.59) / 0.774)), hidden = n > room ? n - room + 1 : 0, top = n ? x.frames[n - 1].id : null;
  return {
    frames: x.frames.slice(hidden).map((f) => [f.id, f.fn, Object.entries(f.vars).map(([k, v]) => `${k}: ${v}`).join(' · ')]), // 从最底下数起
    run: top ? [top] : [], topmost: top, n: `${n} 帧`, folded: hidden ? `…+${hidden} 帧` : '',
    lost: x.last && x.last.op === 'throw' && !x.last.catch ? `✕ ${x.last.v}：没人接` : '',
  };
}

const same = (e, at) => at;
module.exports = { ents: { ring, log, record, callstack }, refs: { log: same, record: same, callstack: same } };
