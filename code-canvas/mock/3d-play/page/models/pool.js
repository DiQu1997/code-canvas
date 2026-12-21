// pool：KV 池的 N 个槽，一格一个槽，格子的颜色 = 这个槽此刻在哪。
// （已交付页面里的 kv 模型把池子写死成 32 个槽的传送带，这里要 12–40 都能摆，所以另做一个数据驱动的。）
//
// 部件 → 源码（python/sglang/srt/mem_cache/）
//   一格一个槽，槽 0 是占位      TokenToKVPoolAllocator.clear：free_pages = arange(1, size + 1)        allocator/token.py:42-46
//   纸白的格 + "#1 #2 …"        还在空闲队列里；#1 是队首，下一次分配先拿它                          allocator/token.py:54-63
//   浅绿 / 深绿的格              挂在前缀树上：没上锁（可逐出）/ 上了锁（受保护）                       unified_cache/components/full.py:314-320
//   请求色的格 + 字母            在跑的请求手里，还没进树
//   蓝色底边                     这一站刚分出去或刚还回来的槽
//
// 状态 { N, slot: {槽号: {kind: 'free'|'evict'|'prot'|'req', who, q}}, hot: Set(槽号) }
import { slotColor, retained, plate, base, PAPER, INK, GREY, STEEL, HOT, RID } from '../lib.js';

const COLS = 10, ROWS = 4, MAX = COLS * ROWS;

export default function pool(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  group.add(base(K, w, d, color, label, sub));
  const CW = 1.42, CD = 0.84, GAP = 0.06;
  const X0 = -w / 2 + 1.55 + CW / 2, Z0 = -d / 2 + 0.3 + CD / 2, Y = 0.12;
  const cx = (s) => X0 + ((s - 1) % COLS) * CW, cz = (s) => Z0 + Math.floor((s - 1) / COLS) * (CD + 0.02);
  const R = retained(group);

  // 槽 0：占位，不进空闲队列
  group.add(K.at(plate(K, '0', 1.0, CD - GAP, GREY, { ink: STEEL, sub: '占位' }), -w / 2 + 0.72, Y, Z0));

  const tile = (s, c, ink, h) => () => {
    const g = new T.Group();
    g.add(K.box(CW - GAP, h, CD - GAP, c, 0.07));
    g.add(K.at(K.silk(String(s), 0.72, CD - 0.2, { ink }), -0.3, h + 0.012, 0));
    return g;
  };
  const tag = (text, c, ink) => () => plate(K, text, 0.5, 0.46, c, { ink, h: 0.03, r: 0.1 });

  return {
    group, top: 0.12, stand: [0, 0],
    set(v) {
      R.begin();
      for (let s = 1; s <= MAX; s++) {
        if (s > v.N) continue;
        const c = v.slot[s], [col, ink] = slotColor(K, c.kind, c.who), h = c.kind === 'free' ? 0.07 : 0.2;
        R.put(`t|${s}|${col}`, tile(s, col, ink, h), cx(s), Y, cz(s));
        if (v.hot.has(s)) R.put(`h|${s}`, () => K.box(CW + 0.04, 0.035, CD + 0.04, HOT, 0.09, { edges: false }), cx(s), Y, cz(s));
        const tx = cx(s) + 0.38, ty = Y + h + 0.012;
        if (c.kind === 'free' && c.q < 4) R.put(`q|${s}|${c.q}`, tag(`#${c.q + 1}`, GREY, INK), tx, ty, cz(s));
        if (c.kind === 'req') R.put(`w|${s}|${c.who}`, tag(c.who, PAPER, RID[c.who]), tx, ty, cz(s));
        if (c.kind === 'prot') R.put(`l|${s}`, tag('锁', K.shade(color, 0.4), '#ffffff'), tx, ty, cz(s));
      }
      R.end();
    },
  };
}
