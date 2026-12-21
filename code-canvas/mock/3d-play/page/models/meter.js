// meter：N 个槽此刻分在哪四处。四根条从同一头量起，加起来正好是池子大小。
// 两本账（可逐出 / 受保护）是前缀树自己记的数；空闲是分配器的队列长度；请求手里 = 其余。
//
// 部件 → 源码（python/sglang/srt/mem_cache/）
//   空闲                 available_size() = len(free_pages)                                  allocator/token.py:50-52
//   可逐出 / 受保护      component_evictable_size_ / component_protected_size_；锁 0→1 时挪账   unified_cache/components/full.py:314-320
//
// 状态 { N, count: { free, evict, prot, req } }
import { slotColor, retained, plate, base, PAPER, INK } from '../lib.js';

const ROWS = [['free', '空闲'], ['evict', '树上 · 可逐出'], ['prot', '树上 · 受保护'], ['req', '请求手里']];

export default function meter(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  group.add(base(K, w, d, color, label, sub));
  const R = retained(group), Y = 0.12, RD = 1.18, Z0 = -d / 2 + 0.3 + RD / 2;
  const LW = 2.5, BX0 = -w / 2 + 0.2 + LW + 0.12, BW = w / 2 - 0.9 - BX0;
  ROWS.forEach(([kind, name], k) => {
    const z = Z0 + k * (RD + 0.06), [c, ink] = slotColor(K, kind, 'A');
    group.add(K.at(plate(K, name, LW, 0.7, kind === 'req' ? '#868e96' : c, { ink: kind === 'req' ? '#ffffff' : ink, h: 0.1 }), -w / 2 + 0.2 + LW / 2, Y, z));
    group.add(K.at(K.box(BW, 0.03, 0.62, K.shade(color, 0.72), 0.05, { edges: false }), BX0 + BW / 2, Y, z));
  });

  return {
    group, top: 0.12,
    set(v) {
      R.begin();
      ROWS.forEach(([kind], k) => {
        const z = Z0 + k * (RD + 0.06), n = v.count[kind], len = Math.max(0.02, (n / v.N) * BW);
        const c = kind === 'req' ? '#868e96' : slotColor(K, kind, 'A')[0];
        if (n) R.put(`b|${kind}|${n}|${v.N}`, () => K.box(len, 0.24, 0.56, c, 0.05), BX0 + len / 2, Y + 0.03, z);
        R.put(`n|${kind}|${n}`, () => K.silk(String(n), 0.7, 0.6, { ink: K.inkOn(color) }), w / 2 - 0.5, Y + 0.012, z);
      });
      R.end();
    },
  };
}
