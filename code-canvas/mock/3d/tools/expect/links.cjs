// 链式结构和堆：list、skiplist、heap、hashtable：一个状态该画成什么样（和 snapshot() 里这种实体的形状一样）。接口见 ../walk_scene.cjs 的 PLUG。
const words = (str, ...v) => v.filter((t) => t !== undefined && t !== '').map(str);
const note = (f) => (f ? `${f.key} ${f.hit ? '✓ 找到' : '✕ 没有'}` : '');
module.exports = {
  slotted: ['list'],
  ents: {
    list: (e, x, { str }) => ({
      nodes: x.nodes.map((n) => [n.id, ...words(str, n.label, n.note)]),
      head: x.nodes.length ? x.nodes[0].id : '', tail: x.nodes.length ? x.nodes[x.nodes.length - 1].id : '',
      arrows: Math.max(0, x.nodes.length - 1) * (e.double ? 2 : 1), empty: x.nodes.length ? '' : '空的',
    }),
    skiplist: (e, x, { str }) => {
      const label = (id) => { const n = x.nodes.find((q) => q.id === id); return n ? str(n.label ?? n.key) : '头' }, f = x.found, L = e.levels;
      let beams = 0;
      for (let l = 1; l <= L; l++) beams += x.nodes.filter((n) => n.h >= l).length + 1;
      return {
        towers: [['/head', '头', L], ...x.nodes.map((n) => [n.id, label(n.id), n.h]), ['/nil', 'NIL', L]], beams,
        path: f ? f.path.map(([id, l]) => [label(id), l]) : [], stop: f ? [[label(f.path[f.path.length - 1][0]), f.hit ? 'hit' : 'miss']] : [], note: note(f),
      };
    },
    heap: (e, x, { str }) => {
      const at = Object.fromEntries(x.items.map((q, i) => [i, [q.id, ...words(str, q.key, q.label)]]));
      return { kind: e.kind === 'max' ? '大顶' : '小顶', tree: at, arr: at, twins: true, edges: Math.max(0, x.items.length - 1), count: `${x.items.length} 个`, empty: x.items.length ? '' : '空的' };
    },
    hashtable: (e, x, { str }) => {
      const f = x.found, rows = {}, says = (q) => words(str, q.key, q.value).join(' ');
      for (let i = 0; i < x.buckets; i++) {
        if (!x.slots) { rows[i] = x.entries.filter((q) => q.hash % x.buckets === i).map(says); continue; }
        const s = x.slots[i], q = s && x.entries.find((r) => r.key === s.key), home = q && q.hash % x.buckets;
        rows[i] = !s ? [] : s.key === null ? ['✕ 墓碑'] : [`${says(q)} ${home === i ? '本位' : '本该在'} ${home}`];
      }
      return { rows, path: f ? f.path.map((k, i) => [k, i < f.path.length - 1 ? 'seen' : f.hit ? 'hit' : 'miss']) : [], load: `${x.entries.length} 项 / ${x.buckets} 个桶`, note: note(f) };
    },
  },
  over: (S, st) => { // 哈希表的一项指着链表的一个节点：两头同色
    const type = Object.fromEntries(S.entities.map((e) => [e.id, e.type]));
    return { pairs: Object.fromEntries(Object.values(st.ptr).filter((p) => type[p.from[0]] === 'hashtable' && type[p.to[0]] === 'list' && p.from.length > 1 && p.to.length > 1).map((p) => [p.from.join('/'), [p.to.join('/'), true]])) };
  },
  refs: { list: (e, at) => at, skiplist: (e, at) => at, heap: (e, at) => at, hashtable: (e, at) => at },
};
