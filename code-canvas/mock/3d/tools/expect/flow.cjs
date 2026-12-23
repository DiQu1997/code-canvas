// 循环、流水线、分派和状态机：loop、pipeline、dispatch、statemachine：一个状态该画成什么样（和 snapshot() 里这种实体的形状一样）。接口见 ../walk_scene.cjs 的 PLUG。
const label = require('../names.cjs');

const labels = (list) => list.map((q) => String(q.label)); // 画面上按位置排：声明的先后就是画出来的先后
module.exports = {
  slotted: ['pipeline', 'dispatch'], // Item 停在哪一道（in.auth / out.auth）、哪个平台上
  ents: {
    // at / by：棋子在哪一站、印着谁（没开始、退出之后没有棋子）；pale：这一圈跳过的站；sign：中间牌子上的字
    loop(e, x, { S }) {
      const here = x.at === null ? [] : [x.at];
      const sign = x.stopped ? ['已退出', `走了 ${x.round} 圈`] : x.round === 0 ? ['还没开始'] : [`第 ${x.round} 圈`, ...(x.skipped.length ? [`跳过 ${x.skipped.length} 站`] : [])];
      return { at: here, on: here, by: here.map(() => (e.by ? label(S, e.by) : '当前')), stops: labels(e.stations), pale: [...x.skipped].sort(), sign };
    },
    // on：亮着的几道 = 里面有 Item 或者有无名标记的
    pipeline(e, x, { st }) {
      const mark = x.mark ? [[`${x.mark.dir}.${x.mark.stage}`, x.mark.dir === 'out' ? '←' : '→']] : [];
      const busy = Object.keys(st.loc).filter((k) => k.startsWith(e.id + '/') && st.loc[k].length).map((k) => k.slice(e.id.length + 1));
      const all = e.stages.flatMap((s, i) => (e.onion && i !== e.stages.length - 1 ? [`in.${s.id}`, `out.${s.id}`] : [`in.${s.id}`]));
      return { stages: labels(e.stages), mark, on: [...new Set([...busy, ...mark.map((m) => m[0])])].sort(), lanes: all };
    },
    // said：台上写的值（hash 是算式，round 带着下一个是谁）；branches：每条的名字、数、条件
    dispatch(e, x) {
      const n = e.branches.length, name = Object.fromEntries(e.branches.map((b) => [b.id, b.label])), next = e.branches[x.next];
      const said = {
        match: () => (x.last ? String(x.last.key) : '还没有来'),
        hash: () => (x.last ? `${x.last.key} → ${x.last.hash} % ${n} = ${x.last.hash % n}` : '还没有来'),
        round: () => (x.last ? `${x.last.key ?? '这次'} → ${name[x.last.branch]} · ` : '') + `下一个 ${name[next.id]}`,
      }[e.by]();
      const when = (b, i) => ({ hash: `% ${n} = ${i}`, round: `第 ${i + 1} 个` }[e.by] || (b.default ? '都不是' : Array.isArray(b.when) ? b.when.join(' / ') : `${b.when.lo} ≤ 值 < ${b.when.hi}`));
      return { said: [said], on: x.last ? [x.last.branch] : [], branches: e.branches.map((b, i) => [b.label, `分到 ${x.counts[b.id]} 个`, when(b, i)]), next: e.by === 'round' ? [next.id] : [] };
    },
    // arcs：每条弧“从 到 触发条件 是不是刚走的”
    statemachine: (e, x) => ({
      states: labels(e.states), cur: [x.cur], final: [...(e.final || [])].sort(),
      arcs: e.transitions.map((t) => `${t.from} ${t.to} ${t.on} ${!!x.last && t.from === x.last.from && t.on === x.last.on}`).sort(),
    }),
  },
};
