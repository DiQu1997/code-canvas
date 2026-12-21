// tree：前缀树，连同每个节点上的锁。一棵横着长的树：根在左头，每个节点是一根 token 条，一格 = 一个 token，
// 格上印这个 token 的 K/V 所在的槽号；三条车道，从后到前是 A / B / C 各自的那一支，共享的段排在用它的最靠后的那条道上。
// （已交付页面里的 radix 模型只会摆 story 里那几个固定的树形（stage 是枚举）；这里的树形由轨迹里的节点表算出来。）
//
// 部件 → 源码（python/sglang/srt/mem_cache/unified_cache/）
//   一根 token 条（格数 = len(key)）     UnifiedTreeNode.key                                    unified_tree_core.py:127
//   格上的槽号                           component_data[FULL].value                              unified_tree_core.py:131-133
//   条与条之间的连线                     children / parent                                       unified_tree_core.py:125-126
//   条的深浅 + 前面的"锁 ×n"             lock_ref：从这个节点到根一路各 +1；0 时没有锁            components/full.py:304-320
//   "可逐出"小牌 / "最久没用"            没上锁的叶子才是逐出的候选，按 last_access_time 挑最旧的   components/full.py:192-200；evict_policy.py:17-19
//   半透明的条 + "这一轮被逐出"           这一轮被摘掉的叶子，留一个影子在原处
//   蓝色底边                             这一站新出现的节点（新进树的，或劈出来的）
//
// 状态 { nodes: [{ id, parent, slots, lock, leaf, oldest, ghost, fresh, start, who: ['A',…], label, text }] }
import { retained, plate, base, PAPER, INK, GREY, STEEL, HOT, RID } from '../lib.js';

const LANE = { A: 0, B: 1, C: 2 };

export default function tree(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  group.add(base(K, w, d, color, label, sub));
  const R = retained(group), Y = 0.12;
  const U = 0.8, G = 0.3, BD = 0.78, LD = 0.7;          // 一个 token 的格宽；父子之间的缝；条的深；条前小牌那一排的深
  const CHIPX = -w / 2 + 0.5, ROOTX = -w / 2 + 1.35, X0 = ROOTX + 0.45;
  const PITCH = BD + LD + 0.2, ZL = (lane) => -d / 2 + 0.66 + BD / 2 + lane * PITCH;
  const LOCKED = K.shade(color, 0.72), OPEN = K.shade(color, 1.62), WIRE = K.shade(color, 0.42), ink = K.inkOn(color);
  group.add(K.at(K.cyl(0.3, 0.22, STEEL), ROOTX, Y, ZL(0)));
  group.add(K.at(K.silk('根', 0.44, 0.44, { ink: '#ffffff' }), ROOTX, Y + 0.232, ZL(0)));
  for (let c = 0; c < 17; c++) {                         // 位置刻度：一条请求的第几个 token（从 0 数）；每过一次父子的缝往右让一点
    group.add(K.at(K.silk(String(c), U - 0.2, 0.34, { ink, bold: false }), X0 + (c + 0.5) * U + (c >= 10 ? 2 : c >= 8 ? 1 : 0) * G, Y + 0.012, -d / 2 + 0.3));
  }

  const bar = (n, c, tink, ghost) => () => {
    const g = new T.Group();
    n.slots.forEach((s, i) => {
      const x = (i + 0.5) * U;
      g.add(K.at(K.box(U - 0.06, ghost ? 0.05 : 0.2, BD, c, 0.06, ghost ? { opacity: 0.4 } : {}), x, 0, 0));
      g.add(K.at(K.silk(String(s), U - 0.14, BD - 0.2, { ink: tink }), x, (ghost ? 0.05 : 0.2) + 0.012, 0));
    });
    return g;
  };
  const wire = (len, alongZ) => () => K.box(alongZ ? 0.07 : len, 0.05, alongZ ? len : 0.07, WIRE, 0.02, { edges: false });

  return {
    group, top: 0.12,
    set(v) {
      R.begin();
      const byId = Object.fromEntries(v.nodes.map((n) => [n.id, n]));
      const depth = (n) => (byId[n.parent] ? depth(byId[n.parent]) + 1 : 0);
      // 车道：认得出是谁的就排在那条请求的道上；认不出的（被拒请求留下的占位 token）按兄弟次序排
      const sibling = (n) => v.nodes.filter((m) => m.parent === n.parent).indexOf(n);
      const lane = (n) => (n.who.length ? Math.min(...n.who.map((r) => LANE[r])) : Math.min(2, byId[n.parent] ? sibling(n) : 0));
      const x0 = (n) => X0 + n.start * U + depth(n) * G;
      const used = new Set();
      for (const n of v.nodes) {
        const z = ZL(lane(n)), x = x0(n), len = n.slots.length * U;
        if (n.who.length === 1 || (n.who.length && lane(n) > 0)) used.add(lane(n));
        const [c, tink] = n.ghost ? [PAPER, STEEL] : n.lock > 0 ? [LOCKED, '#ffffff'] : [OPEN, INK];
        R.put(`b|${n.slots}|${c}|${n.ghost}`, bar(n, c, tink, n.ghost), x, Y, z);
        if (n.fresh) R.put(`f|${n.slots}`, () => K.box(len + 0.04, 0.035, BD + 0.12, HOT, 0.08, { edges: false }), x + len / 2, Y, z);
        // 连线：从父节点的尾端到这个节点的头
        const p = byId[n.parent], px = p ? x0(p) + p.slots.length * U : ROOTX + 0.3, pz = p ? ZL(lane(p)) : ZL(0);
        const mid = px + (x - px) / 2;
        if (Math.abs(pz - z) < 0.01) R.put(`w|${n.id}|h|${px}|${x}`, wire(x - px, false), (px + x) / 2, Y + 0.08, z);
        else {
          R.put(`w|${n.id}|a|${px}|${mid}`, wire(mid - px + 0.07, false), (px + mid) / 2, Y + 0.08, pz);
          R.put(`w|${n.id}|z|${pz}|${z}`, wire(Math.abs(z - pz), true), mid, Y + 0.08, (pz + z) / 2);
          R.put(`w|${n.id}|b|${mid}|${x}`, wire(x - mid + 0.07, false), (mid + x) / 2, Y + 0.08, z);
        }
        // 条前面的一排：宽的节点左边写这一段是什么，右边一块小牌说锁 / 能不能逐出；窄的只放小牌
        const zl = z + BD / 2 + LD / 2 + 0.03;
        const badge = n.ghost ? ['这一轮被逐出', INK, '#ffffff', 2.3]
          : n.lock > 0 ? [`锁 ×${n.lock}`, K.shade(color, 0.4), '#ffffff', 1.2]
            : n.leaf ? [n.oldest ? '最久没用' : '可逐出', PAPER, INK, 1.5] : null;
        // 小牌比节点还宽时（只有一两个 token 的节点）从节点左端摆起，往右伸出去
        const bw = badge ? badge[3] : 0, bx = len >= bw + 0.06 ? x + len - bw / 2 - 0.03 : x + bw / 2;
        if (badge) R.put(`g|${n.slots}|${badge[0]}`, () => plate(K, badge[0], bw, LD - 0.06, badge[1], { ink: badge[2], h: 0.05 }), bx, Y, zl);
        const nw = Math.min(len - bw - 0.16, 0.4 * n.label.length + 0.2);
        if (nw >= 0.36 * n.label.length) R.put(`n|${n.slots}|${n.label}`, () => K.silk(n.label, nw, LD - 0.06, { ink, bold: false }), x + nw / 2 + 0.03, Y + 0.012, zl);
      }
      for (const [rid, l] of Object.entries(LANE)) {       // 车道牌：这条道上是谁自己的那一支
        if (used.has(l)) R.put(`lane|${rid}`, () => plate(K, rid, 0.6, 0.6, RID[rid], { ink: '#ffffff', h: 0.16, r: 0.12 }), CHIPX, Y, ZL(l));
      }
      R.end();
    },
  };
}
