// 时间和控制：timeline、gate、version：一个状态该画成什么样（和 snapshot() 里这种实体的形状一样）。接口见 ../walk_scene.cjs 的 PLUG。
const label = require('../names.cjs');
const SIGN = { '<': '<', '>': '>', '<=': '≤', '>=': '≥', '==': '=', '!=': '≠' };

module.exports = {
  ents: {
    // blocks: id → [道, 从第几份, 到第几份（不含）, 字]；msgs: id → [[道, 第几份的中间], [道, …], 字, 断了吗]。份从 0 数
    timeline(e, x, { str }) {
      const per = e.split || 1, first = (c) => (Array.isArray(c) ? (c[0] - 1) * per + (c[1] - 1) : (c - 1) * per), size = (c) => (Array.isArray(c) ? 1 : per);
      const middle = ([lane, c]) => [lane, first(c) + size(c) / 2];
      return {
        lanes: e.lanes.map((l) => l.label),
        heads: Array.from({ length: e.cols }, (_, i) => str(e.colLabels ? e.colLabels[i] : i + 1) + (x.now === i + 1 ? ' · 现在' : '')),
        now: x.now ? [x.now] : [],
        blocks: Object.fromEntries(Object.entries(x.blocks).map(([id, b]) => { const end = b.to === undefined ? b.col : b.to; return [id, [b.lane, first(b.col), first(end) + size(end), b.label]]; })),
        msgs: Object.fromEntries(Object.entries(x.msgs).map(([id, m]) => [id, [middle(m.from), middle(m.to), str(m.label), !!m.lost]])),
      };
    },
    // rules: 每条 [灯, 左名, 左数, 比较符, 右名, 右数]；votes: 每个球 [✓ / ✕, 谁]，没投的是空的
    gate(e, x, { S, str }) {
      const out = { arm: [{ open: ['抬起', '绿'], shut: ['放下', '红'], wait: ['半抬', '灰'] }[x.verdict]], says: x.verdict === 'open' ? '通过' : x.verdict === 'shut' ? '不通过' : e.votes ? '还在数' : '还没查完' };
      if (e.votes) {
        out.votes = Array.from({ length: e.votes.of }, (_, i) => (x.votes[i] ? [x.votes[i].yes ? '✓' : '✕', label(S, x.votes[i].who)] : []));
        out.sum = `赞成 ${x.votes.filter((v) => v.yes).length} · 需要 ${e.votes.need}`;
      } else out.rules = e.rules.map((r) => { const q = x.res[r.id]; return [q ? (q.ok ? '✓' : '✕') : '', r.a, q ? str(q.a) : '?', SIGN[r.cmp], r.b, q ? str(q.b) : '?']; });
      return out;
    },
    // 一张卡最少占 104（2D 的单位，含间隔）；放不下时让出一张的位置写“…+n”，从最早的缩起，当前的不缩
    version(e, x, { S, str }) {
      const slots = Math.max(2, Math.floor((e.w - 12) / 104)), over = x.vs.length > slots ? x.vs.length - slots + 1 : 0, gone = new Set();
      for (const v of x.vs) if (gone.size < over && v.s !== 'cur') gone.add(v.id);
      const seen = x.vs.filter((v) => !gone.has(v.id));
      return {
        cards: seen.map((v) => [v.id, str(v.label), ...(v.note ? [v.note] : []), ...{ new: ['在建'], old: ['旧'], cur: [] }[v.s]]),
        current: seen.filter((v) => v.s === 'cur').map((v) => v.id),
        pins: x.pins.filter((p) => !gone.has(p.id)).map((p) => [p.id, label(S, p.who)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
        more: over ? '…+' + over : '',
      };
    },
  },
};
