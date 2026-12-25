// 五个动词留在画面上的东西：副本角标、借用线和计数、跨机器调用两头的小牌、并排比的描边和结论。都在 snapshot().over 里，从状态推。接口见 ../walk_scene.cjs 的 PLUG。
const math = require('./math.cjs');
const SHARED = '#0d8d82', ALONE = '#7b62d6'; // 大家都能借 / 独占
const RED = '#d13f3f', FILL = { wait: '#fff0d6', done: '#dff3e6', timeout: '#e3e6ea', none: '#f7f7f5', once: '#ffffff', known: '#d3efec' };
const by = (a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);

function signs(S, st) { // 每条看得见的连线，两头各摞着哪几块：先发起的贴着线
  const out = {};
  for (const [id, c] of Object.entries(st.calls || {})) {
    if (!st.wires[c.wire]) continue;
    const late = c.late > 0 ? ` · 迟到 ×${c.late}` : '', dedup = S.wires.find((w) => w.id === c.wire).dedup;
    const a = c.caller === 'wait' ? `等应答 · 第 ${c.attempt} 次` : (c.caller === 'done' ? '✓ 拿到了' : '超时') + late;
    let b = ['没收到', FILL.none];
    if (c.ran === 1) b = ['执行 ×1', FILL.once];
    if (c.ran > 1) b = [`执行 ×${c.ran}`, RED];
    if (dedup && c.arrived > c.ran) b = ['重复 · 没再执行', FILL.known];
    (out[`${c.wire} a`] ??= []).push([`${id} ${a}`, FILL[c.caller]]);
    (out[`${c.wire} b`] ??= []).push([`${id} ${b[0]}`, b[1]]);
  }
  return out;
}

function pair(S, st) {
  const q = st.compare, out = { say: '', tint: '', diff: {}, solo: {}, ties: [] };
  if (!q) return out;
  const type = Object.fromEntries(S.entities.map((e) => [e.id, e.type]));
  // 收起来的里层字段标在外层上；画不下的格子标在“…”上
  const shown = (id, at) => (type[id] === 'record' && at.includes('.') && st.ent[id].open !== at.split('.')[0] ? at.split('.')[0] : type[id] === 'tensor' ? math.refs.tensor(st.ent[id], at) : at);
  const uniq = (L) => [...new Map(L.map((v) => [JSON.stringify(v), v])).values()], mark = (to, id, ats) => { if (ats.length) to[id] = uniq(ats.map((at) => shown(id, at))).sort(by); };
  const n = q.diff.length + q.onlyA.length + q.onlyB.length;
  out.say = q.what === 'shape' ? '形状' + (q.same ? '相同' : '不同') : n ? `${n} 处不同` : '相同';
  out.tint = n || !q.same ? '#fdeaea' : '#e6f6ec';
  for (const id of [q.a, q.b]) mark(out.diff, id, q.diff.map((d) => d.at));
  mark(out.solo, q.a, q.onlyA); mark(out.solo, q.b, q.onlyB);
  out.ties = uniq(q.diff.slice(0, 4).map((d) => [[q.a, shown(q.a, d.at)], [q.b, shown(q.b, d.at)]])).sort(by);
  return out;
}

module.exports = {
  over: (S, st) => {
    const held = Object.entries(st.item).filter(([, d]) => d.borrows && d.borrows.length);
    return {
      copies: Object.keys(st.item).filter((id) => st.item[id].copyOf).sort(),
      lent: held.flatMap(([id, d]) => d.borrows.map((q) => [q.who, id, q.mut ? ALONE : SHARED])).sort(),
      counts: Object.fromEntries(held.map(([id, d]) => [id, [`×${d.borrows.length}` + (d.borrows.some((q) => q.mut) ? ' 独占' : ''), d.borrows[0].mut ? ALONE : SHARED]])),
      signs: signs(S, st), pair: pair(S, st), verbsLeft: 0,
    };
  },
};
