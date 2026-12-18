// radix：前缀树 UnifiedRadixCache + Python 版 UnifiedTreeCore。
// 比喻：一棵横着长的树。根在左头（一个圆墩），每个节点是一根"token 条"，一格 = 一个 token，格上印这个 token 的 K/V 所在的槽号；
// 条与条之间用深色连线接成父子。三条车道：后道 = A 的分支，中道 = 根 / 共享段 / B，前道 = C。
//
// 部件 → 源码（路径相对 python/sglang/srt/mem_cache/）
//   左头圆墩"根"                         root_node：key 为空、lock_ref 恒为 1               unified_cache/unified_tree_core.py:584-590
//   一根 token 条（格数 = len(key)）       UnifiedTreeNode.key                                unified_cache/unified_tree_core.py:127
//   格上印的槽号                           component_data[FULL].value（槽号张量）              unified_cache/unified_tree_core.py:131-133
//   条与条之间的连线                       children（键 = 子边首 token）/ parent              unified_cache/unified_tree_core.py:125-126
//   条前面的小牌 A / B / C / 共享           这一段 token 是谁的（演示数据，story.md 7.5）
//   条前面的挂锁 + 数字                    lock_ref：路径上各 +1 的计数，0 时不画锁            unified_cache/components/full.py:309-320
//   中道后面的蓝条 + 蓝牌"B 命中 8"         _match_prefix_helper 沿孩子往下比，命中几个 token   unified_cache/unified_tree_core.py:1088-1102
//   10 格的条劈成 8 + 2                    _split_node：新父节点拿前段、原节点缩成后段         unified_cache/unified_tree_core.py:1674-1709
//
// 状态 { on, stage, lockShared, hit }
//   stage: none | root | A | Aout | split | BC | evict | final（各阶段树形见任务书；槽号见 story.md 7.5）
//   lockShared: 0–2，共享节点 N_shared 上的锁数（split / BC / evict / final 里用）
//   hit: '' | 'A0' | 'B8' | 'C8'：正在给谁匹配、命中几个 token
//   on: false = 还没建（半透明 + 虚线边）
export const demo = [
  { stage: 'root', lockShared: 0, hit: '' },
  { stage: 'root', hit: 'A0' },
  { stage: 'A' },
  { stage: 'Aout' },
  { stage: 'split', lockShared: 1, hit: 'B8' },
  { stage: 'split', lockShared: 2, hit: 'C8' },
  { stage: 'BC', lockShared: 2, hit: '' },
  { stage: 'evict', lockShared: 2 },
  { stage: 'final', lockShared: 0 },
  { on: false, stage: 'none' },
];

const COL = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const W = '#ffffff', PAPER = '#fffaf0', GREY = '#ced4da', IRON = '#868e96';
const DEF = { on: true, stage: 'root', lockShared: 0, hit: '' };

export default function radix(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const HOT = threads.sched;
  const BASE = 0.1, BH = 0.2, TOP = BASE + BH;
  const U = 0.34, G = 0.2;                        // 一个 token 的格宽；父子之间的缝（连线走这里）
  const ROOTX = -w / 2 + 0.4, ROOTR = 0.28, X0 = ROOTX + ROOTR + 0.14;
  const ZA = -2.75, ZM = -0.9, ZC = 0.7;           // 三条车道：A 分支 / 根·共享·B / C 分支
  const BARD = 0.8, ROWD = 0.45, ROWZ = BARD / 2 + ROWD / 2 + 0.01;     // 条的深；条前那一排小牌（字母牌、挂锁）离车道中线多远、多深
  const LINE = K.shade(color, 0.5);
  const LW = 0.34;                                // 挂锁的宽

  // ── 底板（主色提亮：C 的节点也是绿色，底板不能抢它）
  const pale = K.shade(color, 1.72);
  const plate = K.box(w, BASE, d, pale, 0.14);
  const plateDash = new T.LineSegments(new T.EdgesGeometry(plate.geometry, 40),
    new T.LineDashedMaterial({ color: LINE, dashSize: 0.16, gapSize: 0.1, transparent: true }));
  plateDash.computeLineDistances();
  plate.add(plateDash);
  group.add(plate);

  // ── 名字：最前一条
  const LZ0 = ZC + ROWZ + ROWD / 2 + 0.2, LZ1 = d / 2 - 0.1;
  if (label) group.add(K.at(K.silk(label, 4.4, LZ1 - LZ0, { sub, ink: K.inkOn(pale) }), -w / 2 + 0.2 + 2.2, BASE + 0.012, (LZ0 + LZ1) / 2));

  // ── 根
  const root = K.at(K.cyl(ROOTR, 0.34, GREY, { seg: 28 }), ROOTX, BASE, ZM);
  const rootSilk = K.at(K.silk('根', 0.42, 0.34, { ink: K.INK }), ROOTX, BASE + 0.352, ZM);
  group.add(root, rootSilk);

  // ── 节点：一根条 + 每格一个槽号 + 前排字母牌 + 挂锁
  function makeNode(slots, tabW, inks) {
    const n = slots.length, g = new T.Group();
    const bar = K.at(K.box(n * U - 0.03, BH, BARD, GREY, 0.05), n * U / 2, BASE, 0);
    g.add(bar);
    const digits = {};   // 字色 → 一套槽号（字色烘在贴图里，深底白字、浅底墨字各要一套）
    for (const ink of inks) {
      digits[ink] = slots.map((s, i) => {
        const m = K.at(K.silk(String(s), U - 0.03, 0.56, { ink }), i * U + U / 2, TOP + 0.012, 0);
        g.add(m); return m;
      });
    }
    const tab = K.at(K.box(tabW, 0.1, ROWD, GREY, 0.04), tabW / 2 + 0.01, BASE, ROWZ);
    g.add(tab);
    const tabSilks = {};
    const lock = new T.Group();
    const body = K.box(LW, 0.2, ROWD - 0.12, PAPER, 0.05);
    body.position.z = 0.04;
    const shackle = K.solid(new T.TorusGeometry(0.09, 0.035, 8, 16, Math.PI), IRON, { edges: false });
    shackle.position.set(0, 0.2, -0.06);
    lock.add(body, shackle);
    const lockDigits = {};
    lock.position.set(n * U - LW / 2 - 0.02, BASE, ROWZ);
    g.add(lock);
    group.add(g);
    return { g, n, bar, digits, tab, tabW, tabSilks, lock, lockDigits, x: X0, z: ZM, s: 0 };
  }
  const tabText = (nd, text, ink) => {
    for (const s of Object.values(nd.tabSilks)) s.visible = false;
    if (!text) return;
    if (!nd.tabSilks[text]) {
      const s = K.at(K.silk(text, nd.tabW - 0.04, ROWD - 0.06, { ink }), nd.tabW / 2 + 0.01, BASE + 0.112, ROWZ);
      nd.g.add(s); nd.tabSilks[text] = s;
    }
    nd.tabSilks[text].visible = true;
  };
  const lockCount = (nd, c) => {
    nd.lock.visible = c > 0;
    for (const s of Object.values(nd.lockDigits)) s.visible = false;
    if (c <= 0) return;
    if (!nd.lockDigits[c]) {
      const s = K.at(K.silk(String(c), LW - 0.04, ROWD - 0.14, { ink: K.INK }), 0, 0.212, 0.04);
      nd.lock.add(s); nd.lockDigits[c] = s;
    }
    nd.lockDigits[c].visible = true;
  };

  const R = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const N = {
    S: makeNode(R(1, 8), 0.62, [W, K.INK]),                         // N_shared；分裂前它就是 N_A 的前 8 格
    T: makeNode([9, 10], 0.3, [W]),                          // N_A_tail（就是原来那个 N_A 对象缩短后的样子）
    AO: makeNode(R(11, 17), 0.82, [K.INK]),                      // N_A_out
    B: makeNode([18, 19], 0.3, [W]),
    C: makeNode([20, 21], 0.3, [W]),
    BO: makeNode([22, 24, 26, 28, 30, 32, 12], 0.82, [K.INK]),   // N_B_out
    CO: makeNode([23, 25, 27, 29, 31, 11, 13], 0.82, [K.INK]),   // N_C_out
  };
  // ── 连线：父条的右端 → 缝中间 → 拐到孩子的车道 → 孩子的左端
  const LW_ = 0.14, LH = 0.07;
  function makeConn() {
    const segs = [0, 1, 2].map(() => { const m = K.box(1, LH, 1, LINE, 0.005); group.add(m); return m; });
    return { segs, pe: X0, pz: ZM, cs: X0, cz: ZM, s: 0 };
  }
  const placeSeg = (m, x0, z0, x1, z1, vis) => {
    const lx = Math.abs(x1 - x0), lz = Math.abs(z1 - z0);
    m.visible = vis && lx + lz > 0.02;
    m.scale.set(Math.max(lx, LW_), 1, Math.max(lz, LW_));
    m.position.set((x0 + x1) / 2, BASE + 0.05, (z0 + z1) / 2);
  };
  const placeConn = (c) => {
    const vis = c.s > 0.5, xm = (c.pe + c.cs) / 2;
    placeSeg(c.segs[0], c.pe, c.pz, xm, c.pz, vis);
    placeSeg(c.segs[1], xm, c.pz, xm, c.cz, vis);
    placeSeg(c.segs[2], xm, c.cz, c.cs, c.cz, vis);
  };
  const CN = { rS: makeConn(), ST: makeConn(), TAO: makeConn(), SB: makeConn(), SC: makeConn(), BBO: makeConn(), CCO: makeConn() };

  // ── 匹配指示器：中道后面一根蓝条，从根量到命中的末端；末端一块蓝牌写"谁 命中 几"
  const HZ = ZM - BARD / 2 - 0.14;
  const strip = K.box(1, 0.05, 0.14, HOT, 0.005);
  group.add(strip);
  const tagW = 1.05, tagD = 0.36, TAGZ = HZ - 0.07 - tagD / 2, TAGH = 0.26;
  const tag = new T.Group();
  tag.add(K.box(tagW, TAGH, tagD, HOT, 0.05));
  const tagSilks = {};
  for (const [h, t] of [['A0', 'A 命中 0'], ['B8', 'B 命中 8'], ['C8', 'C 命中 8']]) {
    const s = K.at(K.silk(t, tagW - 0.08, tagD - 0.06, { ink: '#ffffff' }), 0, TAGH + 0.012, 0);
    tag.add(s); tagSilks[h] = s;
  }
  group.add(tag);
  const hitState = { end: ROOTX, s: 0 };
  const placeHit = () => {
    const len = hitState.end - ROOTX;
    strip.visible = hitState.s > 0.5 && len > 0.05;
    strip.scale.set(Math.max(len, 0.05), 1, 1);
    strip.position.set(ROOTX + len / 2, BASE, HZ);
    tag.visible = hitState.s > 0.02;
    tag.scale.setScalar(Math.max(hitState.s, 0.02));
    // 牌子挂在命中末端的左边（沿着命中的那段）；命中 0 时没有那段，挂到根的右边
    const tx = len > tagW + 0.2 ? hitState.end - tagW / 2 - 0.05 : ROOTX + ROOTR + tagW / 2 + 0.1;
    tag.position.set(tx, BASE, TAGZ);
  };

  const placeNode = (nd) => {
    nd.g.visible = nd.s > 0.02;
    nd.g.scale.set(Math.max(nd.s, 0.02), 1, 1);
    nd.g.position.set(nd.x, 0, nd.z);
  };

  // 每个阶段：每个节点摆在哪（null = 不在树里）
  const xS = X0, xT = X0 + 8 * U + G, xOut = X0 + 10 * U + 2 * G;
  function layout(stage) {
    const L = {};
    if (stage === 'A' || stage === 'Aout') {
      L.S = [xS, ZM]; L.T = [X0 + 8 * U, ZM];
      if (stage === 'Aout') L.AO = [X0 + 10 * U + G, ZM];
    } else if (['split', 'BC', 'evict', 'final'].includes(stage)) {
      L.S = [xS, ZM]; L.T = [xT, ZA];
      if (stage !== 'evict' && stage !== 'final') L.AO = [xOut, ZA];
      if (stage !== 'split') { L.B = [xT, ZM]; L.C = [xT, ZC]; }
      if (stage === 'final') { L.BO = [xOut, ZM]; L.CO = [xOut, ZC]; }
    }
    return L;
  }
  const endOf = (L, k) => L[k][0] + N[k].n * U;

  let seq = 0;
  function set(state, animate) {
    const st = Object.assign({}, DEF, state || {});
    const on = st.on !== false;
    const stage = st.stage || 'root';
    const ls = Math.max(0, Math.min(2, Math.round(st.lockShared || 0)));
    const gen = ++seq;

    // 立刻切换的：占位外观、颜色、字母牌、锁
    plate.material.transparent = !on; plate.material.opacity = on ? 1 : 0.4; plate.material.depthWrite = on;
    plate.children[0].visible = on; plateDash.visible = !on;
    root.visible = rootSilk.visible = on && stage !== 'none';

    const pre = stage === 'A' || stage === 'Aout';
    paint(N.S, pre ? COL.A : GREY, pre ? COL.A : PAPER, pre ? 'A' : '共享');
    paint(N.T, COL.A, COL.A, pre ? '' : 'A');
    N.T.tab.visible = !pre;
    paint(N.AO, K.shade(COL.A, 1.55), COL.A, 'A 输出');
    paint(N.B, COL.B, COL.B, 'B');
    paint(N.C, COL.C, COL.C, 'C');
    paint(N.BO, K.shade(COL.B, 1.55), COL.B, 'B 输出');
    paint(N.CO, K.shade(COL.C, 1.55), COL.C, 'C 输出');
    const bc = stage === 'BC' || stage === 'evict';
    lockCount(N.S, pre ? 0 : ls);
    lockCount(N.T, stage === 'A' ? 1 : 0);   // 分裂前 N_A 的锁画在整条 10 格的右端
    lockCount(N.AO, 0);
    lockCount(N.B, bc ? 1 : 0);
    lockCount(N.C, bc ? 1 : 0);
    lockCount(N.BO, 0);
    lockCount(N.CO, 0);
    const hitKey = ['A0', 'B8', 'C8'].includes(st.hit) ? st.hit : '';
    for (const [h, s] of Object.entries(tagSilks)) s.visible = h === hitKey;

    // 过渡的：节点位置 / 出现消失、连线、指示器
    const L = on ? layout(stage) : {};
    const fromN = {}, toN = {};
    for (const [k, nd] of Object.entries(N)) {
      fromN[k] = { x: nd.x, z: nd.z, s: nd.s };
      toN[k] = L[k] ? { x: L[k][0], z: L[k][1], s: 1 } : { x: nd.s > 0.02 ? nd.x : (k === 'T' ? X0 + 8 * U : nd.x), z: nd.z, s: 0 };
      if (!L[k] && nd.s <= 0.02) fromN[k] = { ...toN[k] };
      if (L[k] && nd.s <= 0.02) fromN[k] = { x: L[k][0], z: L[k][1], s: 0 };
    }
    const cTo = {};
    const pair = (ck, pk, kk, pend) => {
      if (L[kk] && (pk === 'root' || L[pk])) {
        const pe = pk === 'root' ? ROOTX + ROOTR : (pend ?? endOf(L, pk));
        cTo[ck] = { pe, pz: pk === 'root' ? ZM : L[pk][1], cs: L[kk][0], cz: L[kk][1], s: 1 };
      }
    };
    pair('rS', 'root', 'S');
    if (!pre) pair('ST', 'S', 'T');
    pair('TAO', 'T', 'AO');
    pair('SB', 'S', 'B'); pair('SC', 'S', 'C');
    pair('BBO', 'B', 'BO'); pair('CCO', 'C', 'CO');
    const fromC = {}, toC = {};
    for (const [k, c] of Object.entries(CN)) {
      fromC[k] = { pe: c.pe, pz: c.pz, cs: c.cs, cz: c.cz, s: c.s };
      toC[k] = cTo[k] || { ...fromC[k], s: 0 };
      if (cTo[k] && c.s < 0.5) fromC[k] = { ...cTo[k], s: 0 };
    }
    const hEnd = hitKey === 'A0' ? ROOTX : X0 + 8 * U;
    const fromH = { ...hitState }, toH = hitKey && on ? { end: hEnd, s: 1 } : { end: hitState.end, s: 0 };
    if (hitKey && hitState.s < 0.02) fromH.end = ROOTX;

    const step = (k) => {
      if (gen !== seq) return;
      for (const [key, nd] of Object.entries(N)) {
        const a = fromN[key], b = toN[key];
        nd.x = a.x + (b.x - a.x) * k; nd.z = a.z + (b.z - a.z) * k; nd.s = a.s + (b.s - a.s) * k;
        placeNode(nd);
      }
      for (const [key, c] of Object.entries(CN)) {
        const a = fromC[key], b = toC[key];
        // 连线等节点到位再出现
        for (const f of ['pe', 'pz', 'cs', 'cz']) c[f] = a[f] + (b[f] - a[f]) * k;
        c.s = b.s > a.s ? (k > 0.85 ? 1 : 0) : (k > 0.15 ? b.s : a.s);
        placeConn(c);
      }
      hitState.end = fromH.end + (toH.end - fromH.end) * k;
      hitState.s = fromH.s + (toH.s - fromH.s) * k;
      placeHit();
    };
    if (animate) K.tween(500, step); else step(1);
  }
  function paint(nd, fill, tabCol, text) {
    K.paint(nd.bar, fill);
    const ink = K.inkOn(fill);
    for (const [k, ms] of Object.entries(nd.digits)) for (const m of ms) m.visible = k === ink;
    K.paint(nd.tab, tabCol);
    tabText(nd, text, K.inkOn(tabCol));
  }
  set({}, false);

  const legend = [
    { at: [X0 + 1.5 * U, TOP, ZM],
      title: '节点存一段',
      text: '每个节点存一段 token 和它们的槽号；一格一个 token，印的是槽号。',
      ref: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 125, 133] },
    { at: [X0 + 8 * U, TOP, ZM - 0.1],
      title: '命中半截就劈开',
      text: 'B 只和 A 前 8 个 token 相同，节点在此劈开；槽号切两段、不复制 K/V。',
      ref: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1097, 1098] },
    { at: [X0 + 8 * U - 0.17, BASE + 0.2, ZM + ROWZ],
      title: '锁是计数',
      text: '在跑的请求把自己那条路径各 +1；不为 0 的节点不会被逐出。',
      ref: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 314, 319] },
    { at: [ROOTX, BASE + 0.34, ZM],
      title: '从根往下匹配',
      text: '新请求从根出发，按下一个 token 找孩子；命中的那段直接借槽、不重算。',
      ref: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1088, 1102] },
  ];

  return { group, top: BASE, stand: [w / 2 - 0.6, LZ0 + 0.45], set, legend };
}
