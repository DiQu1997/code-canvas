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
      text: 'B 只和 A 前 8 个 token 相同，在此劈开：槽号切两段，K/V 不动。',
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

// ───────────────────────── 进入内部：一条请求怎么在树里找"已经算过的那一段"，找到半截时怎么劈开，算完后怎么插回去 ─────────────────────────
//
// 画面从后到前：
//   ① 最后排：劈开时的"工作台"——新父节点先在这里造出来、分到槽号，之后才落进树里
//   ② 树的主道：根（左头圆墩）→ A 的节点。一个节点 = 一块底板 + 后沿的名条 + 一排 token 格 + 一排槽号格
//   ③ key 带：正在匹配 / 插入的那串 token，和树里的格子按位置对齐（同一个 x = 序列里同一个位置）；插入时下面多一排 value（槽号）。
//      key 带上方挂 key_offset（已经对上的长度）、n（这次最多比几个）、step（窗口宽）；下方挂 lo / mid / hi（窗口和二分的边界）、child_key
//   ④ 比较结果牌（墨色）；B、C 的两条分道
//   ⑤ 左前方：局部变量的名牌 + 值；函数牌和 Scheduler 主线程的小人
//
// 部件 → 源码（路径从仓库根写起；下面 srt/ = python/sglang/srt/）
//   节点的 token 格        UnifiedTreeNode.key（RadixKey）                         srt/mem_cache/unified_cache/unified_tree_core.py:127
//   节点的槽号格           component_data[FULL].value：这段 token 的 K/V 在哪些槽   unified_tree_core.py:131-133
//   连线 + 连线上的灰牌     children：键 = 子边的第一个 token                        unified_tree_core.py:125, 1088-1089, 1709, 1766
//   名牌 node / child      _match_prefix_helper 的局部变量（贴在节点名条左端）       unified_tree_core.py:1050, 1089, 1106
//   名牌 state.node        插入时走到了哪个节点（贴在名条右端）                       unified_tree_core.py:1360-1371, 1584
//   key 带                 匹配用的 RadixKey，limit = 输入长度 − 1                  srt/managers/req.py:1246-1248, srt/mem_cache/common.py:148-173
//   key_offset 竖杆        已经对上的长度                                            unified_tree_core.py:1051, 1108
//   n / lo / mid / hi / step  RadixKey.match_at 的倍增窗口 + 二分                    srt/mem_cache/radix_cache.py:248-270
//   prev_prefix_len / total_prefix_length  插入参数 / 插入时已走的长度              unified_radix_cache.py:1903-1904, unified_tree_core.py:1544, 1585
//   橙框 + 橙格            这一步一次切片比较比的那几个 token
//   key 带下方的位置刻度    序列里的位置（从 0 数）；只在不带 value 行的步显示
//   左前方的名牌和值        prefix_len、value、best_match_node（full_kv_hit_length 只给别的组件用，不画）   unified_tree_core.py:1053-1057, 1095-1107
//   蓝色小人               Scheduler 进程的主线程：匹配在准入时做，插入在处理上一步结果时做
//
// 颜色按 model-spec 第十一节：橙 = 这一步读 / 写的；浅橙 = 前几步比过 / 走过的；金 = 算定的结果；墨色牌 = 比较 / 计算结果；
// 深灰白字 = 变量名牌；半透明 + 虚线边 = 不参与 / 已切掉 / 还没有。本场景另有约定：节点名条和 key 带的字母牌用请求的身份色
// （A 洋红、B 紫、C 棕），共享段用灰。
// 数据：story.md 第 7.2、7.3、7.5 节；每一次切片比较照 .review/check/r3_out_radix.txt，树形和槽号照 r3_out_same32.txt（只写在这条注释里，不进讲解文字）。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const LGREY = '#e9ecef', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8';
  const FNC = K.shade(color, 1.65), LINEC = K.shade(color, 0.5), SHARED = GREY;

  // ── 尺寸
  const SW = 25.2, SD = 13.8, FT = 0.12, PT = FT + 0.06;          // 地板；节点底板顶
  const U = 1.1, GB = 1.5, XP0 = -9.05, XR = XP0 - 2.5;           // 一格宽；节点之间的缝；位置 0 的 x；根的 x
  const ZW = -5.85, ZT = -3.2, ZB = 2.0, ZC = 4.2;                // 工作台 / 主道 / B 道 / C 道的中线
  const ZKO = -1.82, ZBT = -0.78, ZBS = -0.12, ZLO = 0.52, ZLO2 = 1.24, ZV = 1.8;   // key 带：上方名牌行、token 行、value 行 / 位置刻度、下方两行名牌；结果牌
  const VZ0 = 2.85, VDZ = 0.86;                                    // 左前方变量：第一行的 z、行距
  const zName = (zc) => zc - 0.68, zTok = (zc) => zc, zSlot = (zc) => zc + 0.68;
  const LANE = { W: ZW, T: ZT, B: ZB, C: ZC };
  const X = (p, g8) => XP0 + p * U + (p >= 10 ? GB : 0) + (g8 && p >= 8 ? GB : 0);
  const BX = (b, g8) => (b <= 0 ? X(0, g8) - U / 2 : (X(b - 1, g8) + X(b, g8)) / 2);   // 第 b 格左边那条缝
  const SPx = ['sp1', 'sp2', 'sp3'];

  // ── 数据（story.md 7.2 / 7.3 / 7.5）
  const PA = [16141, 304, 825, 3409, 13, 576, 6722, 315, 9625, 374];
  const PB = [...PA.slice(0, 8), 6323, 374], PC = [...PA.slice(0, 8), 15344, 374];
  const AOUT = [12095, 25521, 101, 374, 279, 1290, 4226];          // A 的前 7 个输出（第 8 个 13 没有 K/V，不进树）
  const RG = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const SLA = RG(1, 17), SLB = [...RG(1, 8), 18, 19], SLC = [...RG(1, 8), 20, 21];
  const WHO = { A: [COL.A, PA, SLA], B: [COL.B, PB, SLB], C: [COL.C, PC, SLC] };

  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 字有多宽：按字号约 0.3 单位估（ASCII 半宽、中文全宽）
  const tw = (t) => { let a = 0, c = 0; for (const ch of String(t)) (ch.charCodeAt(0) > 255 ? c++ : a++); return 0.2 * a + 0.34 * c + 0.3; };
  function dashRect(w, d, col, t = 0.05) {
    const g = new THREE.Group(), DL = 0.2, GAP = 0.12;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * step, l = step - GAP;
        const m = K.box(horiz ? l : t, 0.03, horiz ? t : l, col, 0.01, { edges: false });
        g.add(horiz ? K.at(m, c, 0, off) : K.at(m, off, 0, c));
      }
    };
    side(w, true, -d / 2); side(w, true, d / 2); side(d, false, -w / 2); side(d, false, w / 2);
    return noShadow(g);
  }
  // 一块印着字的平板，原点在底面中心。o.opacity 半透明，o.dash 虚线边颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.opacity) g.children[0].material.depthWrite = false;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    const ld = o.big ? d * 1.35 : (d - 0.04) / n;                  // big：单行的数字放大到和 token 一样大（字的画布可以比板子深，透明）
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, ld, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.04) / n)));
    g.userData.tint = g.children[0];
    return noShadow(g);
  }
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, dash: DGREY, ink: DGREY });
  // 四条边的框（橙框 = 这一步比较的窗口 / 这一步写的节点）
  function frame(w, d, col, t = 0.09) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w + t, t, 0, -d / 2], [w + t, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.05, bd, col, 0.02, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  // 变量名牌：一圈"套环"（平时浅灰，这一步动了就是橙）+ 上面一块深灰白字的牌
  const TD = 0.58;
  function tag(text, w = tw(text), d = TD) {
    const g = new THREE.Group(), ring = K.box(w + 0.14, 0.05, d + 0.14, GREY, 0.06);
    g.add(ring, K.at(plate(text, w, d, NAME, { h: 0.06 }), 0, 0.05, 0));
    g.userData.tint = ring;
    return noShadow(g);
  }
  // 贴在一条缝上的名牌：牌子在缝的左边（side -1）/ 右边（+1）/ 正中（0），缝上一根短杆指到 key 带
  function edgeTag(text, side, z0, z1) {
    const g = new THREE.Group(), w = tw(text), t = tag(text, w);
    g.add(K.at(t, side * (w / 2 + 0.07), 0, 0));
    const post = K.box(0.1, 0.05, Math.abs(z1 - z0), GREY, 0.02, { edges: false });
    g.add(K.at(post, 0, 0.02, (z0 + z1) / 2));
    g.userData.tint = t.userData.tint;
    g.userData.post = post;
    return noShadow(g);
  }
  // 线（一串折线，平躺在地板上），原点在第一个点
  function line(pts, col = LINEC) {
    const g = new THREE.Group(), [x0, z0] = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], lx = Math.abs(b[0] - a[0]), lz = Math.abs(b[1] - a[1]);
      if (lx + lz < 0.01) continue;
      g.add(K.at(K.box(Math.max(lx, 0.12), 0.06, Math.max(lz, 0.12), col, 0.01, { edges: false }), (a[0] + b[0]) / 2 - x0, 0, (a[1] + b[1]) / 2 - z0));
    }
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }

  // ── 常驻：地板、根
  group.add(K.box(SW, FT, SD, K.shade(color, 1.85), 0.2));
  { const r = K.at(K.cyl(0.5, 0.4, GREY, { seg: 28 }), XR, FT, zTok(ZT)); r.castShadow = false; group.add(r);
    group.add(K.at(K.silk('根', 0.7, 0.6, { ink: INK }), XR, FT + 0.412, zTok(ZT))); }

  // ── 树：每个状态里有哪些节点、哪些连线
  //   节点 { id, p0, p1, lane, name, c 身份色, toks{位置: token}, slots{位置: 槽}, ghostT[位置] 已切掉的 token 格,
  //          noSlots 槽号还没分到, base [b0, b1] 底板和槽号覆盖的位置（缺省同 p0..p1）, side 名条右端的小牌 }
  function tree(stage) {
    const g8 = ['split', 'B', 'BC'].includes(stage), sp = SPx.includes(stage), N = [], E = [];
    if (stage === 'empty') return { g8, N, E };
    const by = (arr, p0) => Object.fromEntries(arr.map((v, i) => [p0 + i, v]));
    const na = { id: 'NA', p0: 0, p1: 9, lane: 'T', name: 'N_A · A 的 prompt', c: COL.A, toks: by(PA, 0), slots: by(SLA.slice(0, 10), 0) };
    if (stage === 'sp2' || stage === 'sp3' || g8) {
      Object.assign(na, { p0: 8, name: 'N_A_tail', toks: by(PA.slice(8), 8) });
      if (stage === 'sp2') { na.base = [0, 9]; na.ghostT = RG(0, 7); }
      else { na.slots = by([9, 10], 8); if (stage === 'sp3') na.ghostT = RG(0, 7); }
    }
    N.push(na);
    if (stage !== 'A') N.push({ id: 'AO', p0: 10, p1: 16, lane: 'T', name: 'N_A_out · A 的输出', c: COL.A, toks: by(AOUT, 10), slots: by(SLA.slice(10), 10) });
    if (sp) N.push({ id: 'NS', p0: 0, p1: 7, lane: 'W', name: '新父节点（下文叫 N_shared）', c: SHARED, toks: by(PA.slice(0, 8), 0), slots: by(SLA.slice(0, 8), 0), side: 'parent：根', noSlots: stage !== 'sp3' });
    if (g8) N.push({ id: 'NS', p0: 0, p1: 7, lane: 'T', name: 'N_shared · 共享', c: SHARED, toks: by(PA.slice(0, 8), 0), slots: by(SLA.slice(0, 8), 0) });
    if (stage === 'B' || stage === 'BC') N.push({ id: 'NB', p0: 8, p1: 9, lane: 'B', name: 'N_B · B', c: COL.B, toks: by([6323, 374], 8), slots: by([18, 19], 8) });
    if (stage === 'BC') N.push({ id: 'NC', p0: 8, p1: 9, lane: 'C', name: 'N_C · C', c: COL.C, toks: by([15344, 374], 8), slots: by([20, 21], 8) });
    // 连线：[名字, 折线点, 灰牌（子边首 token）的位置, 字]
    const zt = zTok(ZT), mid8 = BX(8, g8), mid10 = BX(10, g8);
    E.push(['root', [[XR + 0.5, zt], [X(0, g8) - U / 2, zt]], [(XR + 0.5 + X(0, g8) - U / 2) / 2, zt], 16141]);
    if (stage !== 'A') E.push(['ao', [[mid10 - GB / 2, zt], [mid10 + GB / 2, zt]], [mid10, zt], 12095]);
    if (sp) E.push(['tail', [[X(7) + U / 2, ZW + 1.0], [X(7) + U / 2, ZT - 1.0]], [X(7) + U / 2, (ZW + ZT) / 2], 9625]);
    if (g8) E.push(['tail', [[mid8 - GB / 2, zt], [mid8 + GB / 2, zt]], [mid8, zt], 9625]);
    if (stage === 'B' || stage === 'BC') E.push(['nb', [[mid8, zt], [mid8, zTok(ZB)], [mid8 + GB / 2, zTok(ZB)]], [mid8, zTok(ZB)], 6323]);
    if (stage === 'BC') E.push(['nc', [[mid8, zTok(ZB)], [mid8, zTok(ZC)], [mid8 + GB / 2, zTok(ZC)]], [mid8, zTok(ZC)], 15344]);
    return { g8, N, E };
  }

  // ── 状态 → 画面（字段都可省）
  //   tree       'empty' | 'A' | 'Aout' | 'sp1' | 'sp2' | 'sp3' | 'split' | 'B' | 'BC'
  //   band       { who: 'A'|'B'|'C', len 10|17, lim 9（之后的格子半透明）, slots 显示 value 行, done 已经走过的位置数（浅橙） }
  //   round      左边的轮次牌      fn [函数, 小字]  函数牌 + 小人
  //   ptr        [[名字, 节点 id | 'root', 这一步动了]]   node / child 贴名条左端，state.node 贴右端
  //   hotNode    [id]  这一步写的节点（橙框）    lock [id]  名条右端印 lock_ref = 0
  //   hl         { 节点 id 或 'band': { hot: [位置], trail: [位置], slotHot: 1（节点的槽号行全橙）, vHot: [位置]（key 带 value 行哪几格橙） } }   chipHot [连线名]  这一步读 / 写的灰牌
  //   ko         [b, 名字, 动了]  key_offset 竖杆 + 名牌（贴在缝右边）   pp  b  prev_prefix_len（贴在缝左边）
  //   n  b       这次 match_at 的 n（贴在缝左边）   step [值, 动了]（贴在 n 那条缝右边）    win [lo, hi]  橙框
  //   lo / hi / mid  [b, 动了]   lo 贴缝左、hi 贴缝右、mid 在下一行     ck [位置, 动了]  child_key
  //   vd         { t: [行], x, w, z }  结果牌      vars [[名字, 值, 'hot'|'gold'|'']]  左前方的变量
  function build(s, W) {
    const T = tree(s.tree || 'empty'), g8 = T.g8, hl = s.hl || {}, hotN = new Set(s.hotNode || []), locks = new Set(s.lock || []);
    const ptrL = {}, ptrR = {};
    for (const [name, id] of s.ptr || []) (name === 'state.node' ? ptrR : ptrL)[id] = 1;
    // 节点
    for (const nd of T.N) {
      const zc = LANE[nd.lane], [b0, b1] = nd.base || [nd.p0, nd.p1];
      const bx0 = X(b0, g8) - U / 2 - 0.08, bx1 = X(b1, g8) + U / 2 + 0.08, h = hl[nd.id] || {};
      const hot = new Set(h.hot || []), tr = new Set(h.trail || []);
      W(`${nd.id}.base|${b0}-${b1}|${nd.lane}`, () => noShadow(K.box(bx1 - bx0, 0.06, 2.06, K.shade(nd.c, 1.45), 0.08)), [(bx0 + bx1) / 2, FT, zc]);
      if (hotN.has(nd.id)) W(`${nd.id}.hot|${b0}-${b1}|${nd.lane}`, () => frame(bx1 - bx0 + 0.1, 2.16, HOT), [(bx0 + bx1) / 2, FT + 0.01, zc]);
      const nx0 = X(nd.p0, g8) - U / 2 + 0.02, nx1 = X(nd.p1, g8) + U / 2 - 0.02;
      W(`${nd.id}.strip|${nd.p0}-${nd.p1}|${nd.c}|${nd.lane}`, () => noShadow(K.box(nx1 - nx0, 0.08, 0.6, nd.c, 0.05)), [(nx0 + nx1) / 2, PT, zName(zc)]);
      const side = locks.has(nd.id) ? 'lock_ref = 0' : nd.side;
      const narrow = nd.p1 - nd.p0 < 5;
      const tx0 = ptrL[nd.id] ? nx0 + 3.0 : nx0 + 0.1, tx1 = (side || ptrR[nd.id]) && !narrow ? nx1 - 2.6 : nx1 - 0.1;
      if (!(narrow && side)) W(`${nd.id}.name|${nd.name}|${tx0.toFixed(2)}|${tx1.toFixed(2)}`, () => noShadow(K.silk(nd.name, tx1 - tx0, 0.54, { ink: K.inkOn(nd.c) })), [(tx0 + tx1) / 2, PT + 0.092, zName(zc)]);
      if (side) {
        const w = narrow ? nx1 - nx0 - 0.1 : 2.4;
        W(`${nd.id}.side|${side}|${nd.p1}|${nd.lane}`, () => plate(side, w, 0.5, locks.has(nd.id) && nd.lane === 'W' ? HOT : PAPER, { h: 0.04, big: 1 }), [narrow ? (nx0 + nx1) / 2 : nx1 - 1.3, PT + 0.08, zName(zc)]);
      }
      for (const [p, t] of Object.entries(nd.toks)) {
        const c = hot.has(+p) ? HOT : tr.has(+p) ? TRAIL : PAPER;
        W(`${nd.id}.t${p}|${t}|${c}|${nd.lane}`, () => plate(String(t), U - 0.08, 0.74, c, { h: 0.1 }), [X(+p, g8), PT, zTok(zc)]);
      }
      for (const p of nd.ghostT || []) W(`${nd.id}.g${p}`, () => ghost(String(PA[p]), U - 0.08, 0.74), [X(p, g8), PT, zTok(zc)]);
      if (nd.noSlots) {
        const gx0 = X(nd.p0, g8) - U / 2 + 0.04, gx1 = X(nd.p1, g8) + U / 2 - 0.04;
        W(`${nd.id}.noslots`, () => ghost('value：槽号还没分到', gx1 - gx0, 0.52), [(gx0 + gx1) / 2, PT, zSlot(zc)]);
      } else for (const [p, sl] of Object.entries(nd.slots)) {
        if (+p < b0 || +p > b1) continue;
        const c = h.slotHot ? HOT : nd.c === SHARED ? LGREY : K.shade(nd.c, 1.75);
        W(`${nd.id}.s${p}|${sl}|${c}|${nd.lane}`, () => plate(String(sl), U - 0.08, 0.52, c, { h: 0.06, big: 1 }), [X(+p, g8), PT, zSlot(zc)]);
      }
    }
    // 连线 + 灰牌
    const chipHot = new Set(s.chipHot || []);
    for (const [k, pts, cp, t] of T.E) {
      W(`line|${k}|${pts.flat().map((v) => v.toFixed(2)).join(',')}`, () => line(pts), [pts[0][0], FT + 0.005, pts[0][1]]);
      W(`chip|${k}|${t}`, () => plate(String(t), 1.2, 0.54, GREY, { h: 0.1, r: 0.18, big: 1 }), [cp[0], FT, cp[1]], chipHot.has(k) ? HOT : GREY);
    }
    // 指针名牌：node / child 贴在名条左端，state.node 贴在右端；指着根时贴在根后面
    let kL = 0;
    for (const [name, id, mv] of s.ptr || []) {
      const w = tw(name), right = name === 'state.node';
      let p;
      if (id === 'root') p = [XR, PT + 0.02, ZT - 1.02];
      else {
        const nd = T.N.find((n) => n.id === id), z = zName(LANE[nd.lane]);
        p = right ? [X(nd.p1, g8) + U / 2 - 0.12 - w / 2, PT + 0.08, z] : [X(nd.p0, g8) - U / 2 + 0.14 + w / 2 + (kL++ ? 1.42 : 0), PT + 0.08, z];
      }
      W(`ptr|${name}`, () => tag(name, w, 0.46), p, mv ? HOT : GREY);
    }
    // key 带
    if (s.band) {
      const b = s.band, [idc, toks0, sl] = WHO[b.who], toks = b.len === 17 ? [...PA, ...AOUT] : toks0;
      const h = hl.band || {}, hot = new Set(h.hot || []), tr = new Set(h.trail || []), vHot = new Set(h.vHot || []);
      W(`blet|${b.who}`, () => plate(b.who, 0.62, 0.62, idc, { h: 0.1 }), [XR - 0.68, PT, ZBT]);
      W('bkey', () => tag('key'), [XR + 0.42, PT - 0.05, ZBT], GREY);
      if (b.slots) W('bval', () => tag('value'), [XR + 0.18, PT - 0.05, ZBS + 0.08], GREY);
      toks.forEach((t, p) => {
        if (b.lim != null && p >= b.lim) return W(`band.g${p}|${t}`, () => ghost(String(t), U - 0.08, 0.72), [X(p, g8), PT - 0.04, ZBT]);
        const c = hot.has(p) ? HOT : tr.has(p) || p < (b.done || 0) ? TRAIL : PAPER;
        W(`band.t${p}|${t}|${c}`, () => plate(String(t), U - 0.08, 0.72, c, { h: 0.1 }), [X(p, g8), PT - 0.04, ZBT]);
        if (b.slots) {
          const cs = vHot.has(p) ? HOT : p < (b.done || 0) ? TRAIL : LGREY;
          W(`band.s${p}|${sl[p]}|${cs}`, () => plate(String(sl[p]), U - 0.08, 0.5, cs, { h: 0.06, big: 1 }), [X(p, g8), PT - 0.04, ZBS]);
        }
      });
      // 不带 value 行时，key 带下方印位置刻度（从 0 数），窗口 [lo, hi) 的边界直接对着它读
      if (!b.slots) {
        W('posL', () => noShadow(K.silk('位置', 1.1, 0.62, { ink: NAME })), [X(toks.length - 1, g8) + U + 0.1, PT, ZBS]);
        toks.forEach((t, p) => W(`pos${p}|${g8}`, () => noShadow(K.silk(String(p), U - 0.1, 0.68, { ink: NAME })), [X(p, g8), PT, ZBS]));
      }
    }
    if (s.round) W(`round|${s.round}`, () => plate(s.round, 1.7, 0.6, PAPER, { h: 0.06, dash: INK }), [XR - 0.15, PT - 0.04, ZKO]);
    // key 带上方：key_offset（缝右）、prev_prefix_len（缝左）、n（缝左）、step（n 那条缝的右边）
    const bandTop = ZBT - 0.36, bandBot = ZBT + 0.36;
    const eTag = (key, text, b, side, z, zEnd, mv) => W(`${key}|${text}|${side}`, () => edgeTag(text, side, 0, zEnd - z), [BX(b, g8), PT - 0.04, z], mv ? HOT : GREY);
    if (s.ko) {
      const [b, name, mv] = s.ko;
      eTag('ko', `${name} = ${b}`, b, 1, ZKO, bandBot, mv);
    }
    if (s.pp != null) eTag('pp', `prev_prefix_len = ${s.pp}`, s.pp, -1, ZKO, bandTop, false);
    if (s.n != null) eTag('n', `n = ${s.n}`, s.n, -1, ZKO, bandBot, s.nHot);
    if (s.step) W(`step|${s.step[0]}`, () => tag(`step = ${s.step[0]}`), [BX(9, g8) + 0.07 + tw(`step = ${s.step[0]}`) / 2 + 0.1, PT - 0.04, ZKO], s.step[1] ? HOT : GREY);
    if (s.win) {
      const [lo, hi] = s.win, x0 = X(lo, g8) - U / 2, x1 = X(hi - 1, g8) + U / 2;
      W(`winT|${lo}-${hi}|${g8}`, () => frame(x1 - x0, 0.86, HOT), [(x0 + x1) / 2, PT + 0.12, zTok(ZT)]);
      W(`winB|${lo}-${hi}|${g8}`, () => frame(x1 - x0, 0.84, HOT), [(x0 + x1) / 2, PT + 0.08, ZBT]);
    }
    // key 带下方：lo（缝左）、hi（缝右）、mid（下一行，居中）
    if (s.lo) eTag('lo', `lo = ${s.lo[0]}`, s.lo[0], -1, ZLO, bandTop, s.lo[1]);
    if (s.hi) eTag('hi', `hi = ${s.hi[0]}`, s.hi[0], 1, ZLO, bandTop, s.hi[1]);
    if (s.mid) eTag('mid', `mid = ${s.mid[0]}`, s.mid[0], 0, ZLO2, bandTop, s.mid[1]);
    if (s.ck) {
      const [p, mv] = s.ck, t = WHO[s.band.who][1][p];
      W(`ckf|${p}|${g8}`, () => frame(U - 0.02, 0.8, HOT, 0.07), [X(p, g8), PT + 0.08, ZBT], null);
      W(`ck|${t}`, () => tag(`child_key = ${t}`), [Math.max(X(p, g8), XR + 0.3 + tw(`child_key = ${t}`) / 2), PT - 0.04, ZLO], mv ? HOT : GREY);
    }
    // 结果牌
    if (s.vd) W(`vd|${s.vd.t.join('|')}`, () => plate(s.vd.t, s.vd.w, 0.52 * s.vd.t.length + 0.12, INK, { h: 0.08 }), [s.vd.x, PT - 0.04, s.vd.z ?? ZV]);
    // 左前方：局部变量
    (s.vars || []).forEach(([name, val, mode], i) => {
      const z = VZ0 + i * VDZ, c = mode === 'hot' ? HOT : mode === 'gold' ? GOLD : PAPER;
      W(`vn${i}|${name}`, () => plate(name, 3.9, 0.6, NAME, { h: 0.06 }), [-10.25, PT - 0.04, z]);
      W(`vv${i}|${val}|${c}`, () => plate(val, 3.6, 0.6, c, { h: 0.1 }), [-6.4, PT - 0.04, z]);
    });
    // 函数牌 + Scheduler 主线程
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.6, 1.2, FNC, { h: 0.1 }), [-9.4, PT - 0.04, 6.15]);
      W('man', () => person(MAN), [-6.1, PT - 0.04, 6.1]);
      W('manTag', () => plate('Scheduler 主线程', 2.7, 0.55, NAME, { h: 0.05 }), [-3.85, PT - 0.04, 6.15]);
    }
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p, col) => wanted.set(key, { make, p, col }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col && it.obj.userData.tint) {
        it.col = w.col;
        K.paint(it.obj.userData.tint, w.col);
        if (it.obj.userData.post) K.paint(it.obj.userData.post, w.col);
      }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 镜头和标注锚点
  const tokAt = (p, lane = 'T', g8 = false) => [X(p, g8), PT + 0.12, zTok(LANE[lane])];
  const slotAt = (p, lane = 'T', g8 = false) => [X(p, g8), PT + 0.08, zSlot(LANE[lane])];
  const nameAt = (x, lane = 'T') => [x, PT + 0.1, zName(LANE[lane])];
  const bandAt = (p, g8 = false) => [X(p, g8), PT + 0.08, ZBT];
  const bandSlotAt = (p, g8 = false) => [X(p, g8), PT + 0.06, ZBS];
  const tagAt = (b, side, text, z, g8 = false) => [BX(b, g8) + side * (tw(text) / 2 + 0.07), PT + 0.12, z];
  const varAt = (i) => [-6.4, PT + 0.1, VZ0 + i * VDZ];
  const vdAt = (x, z = ZV) => [x, PT + 0.06, z];
  const chipAt = (x, z) => [x, FT + 0.12, z];
  const rootChip = (g8 = false) => chipAt((XR + 0.5 + X(0, g8) - U / 2) / 2, zTok(ZT));
  const XL = XR - 1.1;
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.2];

  // ── 每一步的底子
  const fnA1 = ['_match_prefix_helper(A 的 key)', '轮 1 · 准入前先查树'];
  const fnB1 = ['_match_prefix_helper(B 的 key)', '轮 11 · 准入前先查树'];
  const fnMA = ['match_at(key, 0)', '轮 11 · child 是 N_A'];
  const fnSp = ['_split_node(child.key, N_A, 8)', '轮 11 · 匹配途中劈开'];
  const fnC = ['_match_prefix_helper(C 的 key)', '轮 11 · 紧接着 B'];
  const BAND_A = { who: 'A', len: 10, lim: 9 }, BAND_B = { who: 'B', len: 10, lim: 9 }, BAND_C = { who: 'C', len: 10, lim: 9 };
  const B0 = { tree: 'Aout', band: BAND_B, round: '轮 11', fn: fnMA, ptr: [['node', 'root'], ['child', 'NA']], ko: [0, 'key_offset'], n: 9 };
  const NA_T = (hot, trail) => ({ NA: { hot, trail }, band: { hot, trail } });
  const SP = { band: BAND_B, round: '轮 11', fn: fnSp, ptr: [['node', 'root']] };
  const VX = X(4) + 0.6;                                          // 结果牌的 x（key 带左半下方）
  const V_B = V(XL, -4.5, X(9) + 2.6, 2.7), V_WIN = V(X(0) - 1.8, -4.5, X(9) + 2.6, 2.7);
  const V_SP = V(XL, -7.0, X(10) + 0.6, -1.9), V_C = V(XL, -4.5, X(9, true) + 0.9, 5.1);

  const steps = [
    { title: 'A 来了：拿什么去查',
      text: '轮 1（调度器的循环转一次叫一轮），请求 A 的 10 个 prompt token 进了等待队列。准入之前，调度器先拿它到前缀树里查：树里记着"哪段 token 的 K/V 已经算好、存在哪些槽"（槽：显存里存一个 token 的 K/V 的位置）。拿去查的叫 key，就是这 10 个 token，但设了上限：最多匹配 输入长度 − 1 = 9 个。',
      code: ['python/sglang/srt/managers/req.py', 1246, 1248],
      view: V(XL, -4.5, X(9) + 1.0, 6.85),
      state: { tree: 'empty', band: BAND_A, round: '轮 1', fn: fnA1 },
      notes: [
        { at: bandAt(4), title: 'key：A 的 10 个 token', text: 'Answer in one word. The capital of France is。下面一排小数字是位置（从 0 数）；和上方树里的格子按位置对齐：同一列 = 序列里同一个位置。' },
        { at: bandAt(9), title: '为什么留一个不匹配', text: '源码注释（第 1247 行）给的理由是为了能算 logprob。【推断】另一层：哪怕整条 prompt 都在树里，也得留最后一个 token 重新算，这一轮才有它的 logits 用来采下一个 token。位置 9 画成虚线：不参与匹配。' },
        { at: [XR, FT + 0.42, zTok(ZT)], title: '空树', text: '开机后树里只有根。根不存 token，是所有节点的起点。' },
      ] },
    { title: '从根出发',
      text: '_match_prefix_helper 是匹配的主循环。先把变量摆好：node（当前站在哪个节点）= 根；key_offset（key 里已经对上的长度）= 0；child_key = key[0] = 16141，拿它去当前节点的"孩子表"里找下一步往哪走——孩子表是一个字典，键是每个孩子那一段的第一个 token。value 收集一路对上的槽号，现在是空的；best_match_node 记"走到的最深的可用节点"，先是根。第 1055–1057 行另外三个变量给主机缓存和别的组件用，本演示里不影响结果，不画。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1050, 1057],
      view: V(XL, -4.5, X(9) + 0.9, 4.35),
      state: { tree: 'empty', band: BAND_A, round: '轮 1', fn: fnA1, ptr: [['node', 'root', 1]], ko: [0, 'key_offset', 1], ck: [0, 1], vars: [['value', '[ ]', 'hot'], ['best_match_node', '根', 'hot']] },
      notes: [
        { at: [XR, PT + 0.12, ZT - 1.02], title: 'node = 根', text: '指针类变量画成"套环 + 深灰名牌"，贴在它指着的节点上；套环变橙 = 这一步它动了。' },
        { at: tagAt(0, 1, 'key_offset = 0', ZKO), title: 'key_offset = 0', text: '竖杆立在 key 带的一条缝上：缝左边是已经对上的部分，现在一个都没有。' },
        { at: [XR + 0.3 + tw('child_key = 16141') / 2, PT + 0.12, ZLO], title: 'child_key = 16141', text: 'key 里位置 key_offset（= 0）那一格的 token（第 1052 行）。' },
      ] },
    { title: '根下没有 16141：命中 0',
      text: '循环条件是"key 还没走完，并且 child_key 在 node 的孩子表里"。根的孩子表是空的，16141 不在里面，循环一次都不走。value 还是空的，命中长度 = value 里的槽数之和 = 0（第 1223 行），记进 A.prefix_len。A 的 10 个 token 都要在 GPU 上从头算。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1088, 1088],
      view: V(XL, -4.5, X(9) + 0.9, 5.1),
      state: { tree: 'empty', band: BAND_A, round: '轮 1', fn: fnA1, ptr: [['node', 'root']], ko: [0, 'key_offset'], ck: [0], vd: { t: ['16141 在根的孩子表里？', '表是空的 → 不进循环'], x: VX, w: 5.0 }, vars: [['value', '[ ]', ''], ['best_match_node', '根', ''], ['A.prefix_len', '0', 'hot']] },
      notes: [
        { at: vdAt(VX), title: '查孩子表', text: '墨色牌 = 一次比较的结果，用完就收。查字典一次就知道有没有以 16141 开头的孩子。' },
        { at: varAt(2), title: 'A.prefix_len = 0', text: '橙 = 这一步刚写：A 一个 token 都借不到。它不是定死的值：prompt 插进树之后，它会更新成"已经交给树保管的长度"（A 在轮 2 之后是 10，common.py:301）。' },
      ] },
    { title: '轮 2：prompt 插成一个节点',
      text: '时间跳到轮 2：A 的 prefill（把 prompt 一次算完）已经做完，10 个 token 的 K/V 写进了槽 1–10（槽怎么分配见"KV 池"零件）。这时把 prompt 插进树里（checkpoint）：key = 这 10 个 token，value = A 在 req_to_token 表里那一行记的槽号 [1..10]。插入也从根走：根下没有 16141，于是 _add_new_node 建一个新叶子 N_A（A 的 prompt 那一段）：key、parent 在前几行设好，第 1765 行把槽号拷一份放进节点，第 1766 行在根的孩子表里登记 16141 → N_A。随后 A 锁住 N_A（锁怎么计数见"锁与逐出"零件），A.prefix_len 更新成 10。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1765, 1766],
      view: V(XL, -4.5, X(9) + 0.9, 0.35),
      state: { tree: 'A', band: { who: 'A', len: 10, slots: 1 }, round: '轮 2', fn: ['checkpoint(A) → insert', '轮 2 · A 的 prefill 算完'], ptr: [['state.node', 'root']], hotNode: ['NA'], chipHot: ['root'] },
      notes: [
        { at: slotAt(4), title: '一格两行', text: '上行是 token，下行是它的 K/V 所在的槽号（槽从 1 数，槽 0 是占位）。节点只存槽号，不存 K/V 本身。' },
        { at: rootChip(), title: '孩子表：16141 → N_A', text: '连线上的灰牌就是父节点孩子表里的键 = 这个孩子那一段的第一个 token。橙 = 这一步刚写进去。' },
        { at: bandSlotAt(2), title: 'value', text: '插入时随 key 一起带进来的槽号，一个 token 一个。' },
      ] },
    { title: '轮 9：A 结束，整条插回',
      text: '时间再跳到轮 9：A 生成满 8 个 token【假设：输出是示例，真实模型没跑过】，结束了。release 时把它算过 K/V 的全部 token 插回树里：prompt 10 个 + 前 7 个输出 = 17 个，槽 1–17（up_to = owned_kv_len = 17）。第 8 个输出 13 只被采样出来、没被前向过，没有 K/V，不插。',
      code: ['python/sglang/srt/mem_cache/common.py', 486, 486],
      view: V(X(1) - 0.6, -4.4, X(16) + 0.8, 0.4),
      state: { tree: 'A', band: { who: 'A', len: 17, slots: 1 }, round: '轮 9', fn: ['release_kv_cache(A) → checkpoint', '轮 9 · A 结束'], ptr: [['state.node', 'root']] },
      notes: [
        { at: bandAt(13), title: '后 7 个是输出', text: 'A 的前 7 个输出 12095（ Paris）… 4226（ answer）【假设】。' },
        { at: bandSlotAt(16), title: '17 个，槽 1–17', text: 'up_to = owned_kv_len = 17：只插有 K/V 的部分。前 10 个（槽 1–10）在轮 2 已经进树，这次新增的是 7 个输出。' },
      ] },
    { title: '先走 N_A：10 个全对上',
      text: '插入的走法和匹配一样：根下 16141 → N_A，拿 N_A 的 key 和插入的 key 比（第 1482 行；用的是同一套倍增窗口，后面 B 那段细演）：10 个全同，对上 10 个 = N_A 的长度，第 1483 行的"比节点短"不成立，不用劈。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1482, 1483],
      view: V(XR - 0.8, -4.5, X(10) + 1.0, 2.6),
      state: { tree: 'A', band: { who: 'A', len: 17, slots: 1 }, round: '轮 9', fn: ['_insert_walk_step', '轮 9 · 插入 A 的 17 个'], ptr: [['state.node', 'root']], hl: NA_T(RG(0, 9)), chipHot: ['root'], vd: { t: ['N_A 的 10 个 对 key 前 10 个 → 全同', '10 = 节点长 → 不劈'], x: VX, w: 6.6 } },
      notes: [
        { at: tokAt(5), title: '橙 = 这一步比的', text: '树里 N_A 的 10 格和 key 的前 10 格。' },
      ] },
    { title: '重叠的 10 个：不算重复',
      text: '对上的这 10 个位置，树里已经有槽 1–10，A 这次带来的 value 前 10 个也是槽 1–10。要不要把带来的那份当"重复"还掉？看 prev_prefix_len = 10：这条请求已经交给树保管的长度（unified_radix_cache.py:1904），就是轮 2 插进去的那 10 个，本来就是树里那一份。dup_start = max(0, 10 − 已走的 0) = 10，要还的范围 value[10:10] 是空的，一个都不放（第 1544-1545 行）。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1544, 1545],
      view: V(XL, -4.5, X(10) + 1.2, 2.7),
      state: { tree: 'A', band: { who: 'A', len: 17, slots: 1 }, round: '轮 9', fn: ['_insert_overlap_step', '轮 9 · 插入 A 的 17 个'], ptr: [['state.node', 'root']], pp: 10, hl: { band: { vHot: RG(0, 9) } }, vd: { t: ['dup_start = max(0, 10 − 0) = 10', 'value[10:10] 是空的 → 不还槽'], x: VX, w: 6.4 } },
      notes: [
        { at: tagAt(10, -1, 'prev_prefix_len = 10', ZKO), title: 'prev_prefix_len = 10', text: '贴在位置 9 和 10 之间的缝上：缝左边的槽本来就是树里的。' },
        { at: vdAt(VX + 2.2), title: '什么时候会还掉重复的槽', text: '本数据里不会发生。两条前缀相同的请求同一批 prefill 时会：两条都没命中、各算了一份；后插的那条走到先插的节点时，重叠里位置 ≥ prev_prefix_len 的部分是自己多算的，就把自己那几个槽还掉（第 1544-1576 行），它那一行改记树里的槽（unified_radix_cache.py:2055-2058）。' },
      ] },
    { title: '12095 不在孩子表：建新叶',
      text: 'state.node 走到 N_A，已走长度 total_prefix_length = 10，key 和 value 都切掉前 10 个，剩 7 个。下一个 token 12095 不在 N_A 的孩子表里（N_A 还没有孩子），插入就转入 COMMIT 阶段（插入分四段：WALK 沿树往下走、OVERLAP 处理重叠（上一步）、COMMIT 建新叶、TAIL 收尾，第 1441-1448 行）：剩下的 7 个 token 和槽 11–17 建成新叶 N_A_out（A 的输出那片叶子），挂在 N_A 下，N_A 的孩子表登记 12095 → N_A_out。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1598, 1611],
      view: V(X(5) - 0.6, -4.5, X(16) + 0.8, 0.35),
      state: { tree: 'Aout', band: { who: 'A', len: 17, slots: 1, done: 10 }, round: '轮 9', fn: ['_insert_commit_step', '轮 9 · 插入 A 的 17 个'], ptr: [['state.node', 'NA', 1]], ko: [10, 'total_prefix_length', 1], hotNode: ['AO'], chipHot: ['ao'] },
      notes: [
        { at: tokAt(13), title: 'N_A_out：7 个输出', text: '槽 11–17；连线上的灰牌 12095 = N_A 孩子表里新添的键。A 结束后整棵树是 根 → N_A[1–10] → N_A_out[11–17]，两个节点都没上锁。' },
        { at: tagAt(10, 1, 'total_prefix_length = 10', ZKO), title: '已走 10 个', text: '浅橙 = 已经走过、切掉的部分；剩下的 7 个就是新叶的内容。' },
        { at: nameAt(X(7)), title: '之后还有一次插入', text: '同一次释放里，A 的 prompt 那 10 个还会再插一次。源码注释说用意是在 prompt 边界把节点切开，让逐出能只丢输出、留住 prompt（unified_radix_cache.py:2018-2020）；本演示里这条边界已经有了，这一下的效果之一是 N_A 的访问先后排到了 N_A_out 之后（N_A 比 N_A_out 新）。输出先被逐出的直接原因是逐出只从没锁的叶子下手：N_A_out 是叶子，N_A 下面还挂着它（见"锁与逐出"零件）。' },
      ] },
    { title: '轮 11：B 来了，根下找到 N_A',
      text: '换一条请求：轮 11（轮号只数有活的轮：A 独自跑的是轮 1–10），B、C 同一轮到达，B 在前。B 的 10 个 token 和 A 只差在位置 8（6323 对 9625）。照 A 那次一样起步：node = 根，key_offset = 0，child_key = 16141。这回根的孩子表里有 16141，于是 child = N_A，进入循环。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1088, 1089],
      view: V(XL, -4.5, X(9) + 0.9, 2.7),
      state: { ...B0, n: null, fn: fnB1, ptr: [['node', 'root'], ['child', 'NA', 1]], ck: [0], chipHot: ['root'], vd: { t: ['16141 在根的孩子表里？', '在 → child = N_A'], x: VX, w: 5.0 } },
      notes: [
        { at: bandAt(8), title: 'B 在位置 8 分叉', text: 'B = Answer in one word. The capital of Japan is；位置 0–7 的 8 个 token 和 A 相同。' },
        { at: nameAt(X(0) + 1.35), title: 'child = N_A', text: '从孩子表里取出的那个孩子，接下来拿它的 key 和 B 的 key 比。' },
      ] },
    { title: 'match_at：最多比 9 个',
      text: 'child.key.match_at(key, key_offset) 数两段 token 从头起有几个相同。先算 n = 最多比几个 = min(N_A 的长度 10, key 的长度 9 − key_offset 0) = 9。key 的长度按上限算，所以 key 的位置 9 不参与。接下来六步演的是 Python 版怎么数（倍增窗口 + 二分）；线上默认的 Rust 核在这里逐个 token 比，数出来一样是 8。',
      code: ['python/sglang/srt/mem_cache/radix_cache.py', 246, 248],
      view: V_B,
      state: { ...B0, n: 9, nHot: 1, vd: { t: ['n = min(10, 9 − 0) = 9'], x: VX, w: 5.0 } },
      notes: [
        { at: tagAt(9, -1, 'n = 9', ZKO), title: 'n = 9', text: '贴在位置 8 和 9 之间的缝上：比较到这里为止。' },
        { at: vdAt(VX, ZV - 0.26), title: '计算', text: 'N_A 有 10 个，key 按上限只有 9 个。' },
      ] },
    { title: '窗口 [0,1)：相同',
      text: 'Python 版不是一个一个 token 比，而是"倍增窗口"：从 lo = 0、step = 1 开始，窗口是位置 [lo, lo + step)，整段切片一次比完；相同就往右挪、窗口翻倍。第一个窗口 [0,1)：N_A 的 [16141] 对 key 的 [16141]，相同。',
      code: ['python/sglang/srt/mem_cache/radix_cache.py', 255, 260],
      view: V_B,
      state: { ...B0, win: [0, 1], lo: [0, 1], hi: [1, 1], step: [1, 1], hl: NA_T([0]), vd: { t: ['child.key[0:1] 对 key[0:1]', '[16141] 对 [16141] → 相同'], x: VX, w: 5.6 } },
      notes: [
        { at: tagAt(0, -1, 'lo = 0', ZLO), title: 'lo 和 hi', text: '窗口的左右边界，贴在位置刻度下方的缝上：lo 在缝左、hi 在缝右，窗口是 [lo, hi)，直接对着上面的位置数读。' },
        { at: tokAt(0), title: '一次切片比较', text: '源码注释：每个窗口是一次 C 层面的切片比较，长前缀上不用 Python 逐个循环（第 252-254 行）。' },
        { at: [BX(9) + 1.0, PT + 0.12, ZKO], title: 'Rust 核怎么比', text: '线上默认的 Rust 核在这里是逐个 token 比（rust/sglang-radix-tree/src/node.rs:1038-1050）。比法不同，数出来的长度一样；后面劈在哪、怎么劈与用哪个核无关。' },
      ] },
    { title: '窗口 [1,3)：相同',
      text: '相同，所以 lo 挪到 hi = 1，step 翻倍成 2，新窗口的 hi = 1 + 2 = 3。比 [304, 825] 对 [304, 825]：相同。（代码框中间第 261–268 行是窗口里出现不同时才走的二分，这个窗口不走。）',
      code: ['python/sglang/srt/mem_cache/radix_cache.py', 258, 270],
      view: V_B,
      state: { ...B0, win: [1, 3], lo: [1, 1], hi: [3, 1], step: [2, 1], hl: NA_T([1, 2], [0]), vd: { t: ['child.key[1:3] 对 key[1:3]', '[304, 825] 对 [304, 825] → 相同'], x: VX, w: 6.2 } },
      notes: [
        { at: [BX(9) + 1.0, PT + 0.12, ZKO], title: 'step = 2', text: '窗口宽度，每对上一次翻一倍：1、2、4、8……' },
        { at: tokAt(0), title: '浅橙 = 比过的', text: '上一个窗口比过的格子。' },
      ] },
    { title: '窗口 [3,7)：相同',
      text: '照此：lo = 3，step = 4，hi = 7。比 [3409, 13, 576, 6722] 对 [3409, 13, 576, 6722]：相同。三次比较已经确认了位置 0–6 这 7 个。',
      code: ['python/sglang/srt/mem_cache/radix_cache.py', 259, 260],
      view: V_WIN,
      state: { ...B0, win: [3, 7], lo: [3, 1], hi: [7, 1], step: [4, 1], hl: NA_T([3, 4, 5, 6], [0, 1, 2]), vd: { t: ['child.key[3:7] 对 key[3:7]', '[3409, 13, 576, 6722] 对 [3409, 13, 576, 6722] → 相同'], x: VX, w: 9.0 } },
      notes: [{ at: tokAt(5), title: '4 个一起比', text: '窗口里的 4 个 token 一次切片比较。' }] },
    { title: '窗口 [7,9)：不同',
      text: 'lo = 7，step = 8；lo + step = 15 超过了 n = 9，hi 就取 9。比 [315, 9625] 对 [315, 6323]：不同。分叉点就在这个窗口里，于是不再往右，改在 [7, 9) 里二分。',
      code: ['python/sglang/srt/mem_cache/radix_cache.py', 259, 261],
      view: V_WIN,
      state: { ...B0, win: [7, 9], lo: [7, 1], hi: [9, 1], step: [8, 1], hl: NA_T([7, 8], RG(0, 6)), vd: { t: ['child.key[7:9] 对 key[7:9]', '[315, 9625] 对 [315, 6323] → 不同'], x: VX, w: 6.6 } },
      notes: [
        { at: tokAt(8), title: '9625 对 6323', text: 'France 对 Japan：A、B 分叉的位置 8。' },
        { at: tagAt(9, 1, 'hi = 9', ZLO), title: 'hi = 9 = n', text: 'hi 不超过 n（第 259 行）。' },
      ] },
    { title: '二分：mid = 8，[7,8) 相同',
      text: 'hi − lo = 2 > 1，取中点 mid = (7 + 9) // 2 = 8，比左半 [7, 8)：[315] 对 [315]，相同。说明分叉点在位置 mid 这一格或更右。',
      code: ['python/sglang/srt/mem_cache/radix_cache.py', 261, 263],
      view: V(X(0) - 1.8, -4.5, X(9) + 2.6, 2.8),
      state: { ...B0, win: [7, 8], lo: [7], mid: [8, 1], hi: [9], step: [8], hl: NA_T([7], RG(0, 8)), vd: { t: ['child.key[7:8] 对 key[7:8]', '[315] 对 [315] → 相同'], x: X(3), w: 5.2, z: 2.0 } },
      notes: [
        { at: tagAt(8, 0, 'mid = 8', ZLO2), title: 'mid = 8', text: '下标类变量：深灰小牌，短杆指到它说的那条缝。' },
        { at: tokAt(7), title: '只比左半', text: '左半相同，分叉在右半；不同，就在左半。' },
      ] },
    { title: 'lo = 8：停，返回 8',
      text: '左半相同，所以 lo = mid = 8。这时 hi − lo = 1，窗口只剩位置 8 的 9625，它就是不同的那一个，二分结束：matched_tokens = lo = 8，跳出循环，match_at 返回 8。一共比了 5 次切片，不是 9 次逐个比。',
      code: ['python/sglang/srt/mem_cache/radix_cache.py', 264, 268],
      view: V_WIN,
      state: { ...B0, lo: [8, 1], hi: [9], step: [8], hl: NA_T([], RG(0, 8)), vd: { t: ['hi − lo = 9 − 8 = 1 → 停', 'match_at 返回 lo = 8'], x: VX, w: 5.0 } },
      notes: [
        { at: tagAt(8, -1, 'lo = 8', ZLO), title: 'lo = 8', text: 'lo 左边（位置 0–7）全部相同，位置 8 不同。' },
        { at: vdAt(VX, ZV + 0.26), title: '5 次比较', text: '[0,1) [1,3) [3,7) [7,9) 四个窗口，加二分一次。' },
      ] },
    { title: '8 < 10：要劈开',
      text: '回到主循环：prefix_len = 8（这个孩子对上了几个）。可 N_A 有 10 个 token，只对上前 8 个（位置 0–7）：这 8 个是 A、B 共有的，后 2 个（位置 8、9）只属于 A。节点要么整段借、要么不借，所以要在位置 7 和 8 之间把它劈成两段。（第 1096 行的 full_kv_hit_length 也加了 8：那是给 mamba 之类别的组件和主机缓存用的命中长度，本演示用不到，不画。）',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1095, 1098],
      view: V(XL, -4.5, X(9) + 0.9, 3.6),
      state: { ...B0, n: null, fn: fnB1, hl: NA_T([], RG(0, 7)), vd: { t: ['prefix_len 8 对 len(child.key) 10', '更短 → _split_node(…, 8)'], x: VX, w: 6.0 }, vars: [['prefix_len', '8', 'hot']] },
      notes: [
        { at: varAt(0), title: 'prefix_len = 8', text: 'match_at 的返回值，只是"这一个孩子"对上的长度。' },
        { at: tokAt(9), title: '后 2 个只属于 A', text: '9625、374（France is）。' },
      ] },
    { title: '劈开①：新父节点拿前 8 个',
      text: '_split_node 先新建一个节点（下文叫 N_shared：三条请求共有的前 8 个 token），先画在后排的工作台上：它的 key = 原节点 key 的前 8 个；parent = 原节点的父亲，也就是根；它的孩子表只有一项，键是原节点位置 8 那个 token 9625，指向原节点。根的孩子表这时还没改，仍指着原节点。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1677, 1680],
      view: V_SP,
      state: { ...SP, tree: 'sp1', hotNode: ['NS'], chipHot: ['tail'] },
      notes: [
        { at: tokAt(3, 'W'), title: 'key = 前 8 个', text: 'child.key[:8]。新节点的槽号还没分（虚线格）。' },
        { at: chipAt(X(7) + U / 2, (ZW + ZT) / 2), title: '孩子表：9625 → 原节点', text: '键 = key[8:] 的第一个 token。' },
        { at: nameAt(X(7) - 0.6, 'W'), title: 'parent = 根', text: '新节点接在原节点原来的位置上。' },
      ] },
    { title: '劈开②：原节点缩成 2 个',
      text: '原节点的 parent 改成新节点，key 切成位置 8 以后的 [9625, 374]。它还是原来那个对象，下文改叫 N_A_tail（A 独有的 France is）。注意槽号还没动：它的 value 此刻仍是 10 个槽。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1698, 1699],
      view: V_SP,
      state: { ...SP, tree: 'sp2', hotNode: ['NA'] },
      notes: [
        { at: tokAt(3), title: '前 8 个切掉了', text: '虚线格 = 已经不在这个节点的 key 里。' },
        { at: slotAt(4), title: '槽号还是 10 个', text: '下一步才分。' },
        { at: rootChip(), title: '根还指着它', text: '根的孩子表里 16141 此刻仍指向这个节点（第 1709 行才改）。' },
      ] },
    { title: '劈开③：槽号一分为二',
      text: '节点上可以挂几种数据（K/V 槽号、滑动窗口的 K/V、mamba 状态……），每种叫一个"组件"；劈开时每个组件把自己那份分给两段。本演示只有 K/V 槽号这一种：新父节点拿 value 的前 8 个 [1..8]，原节点留后 2 个 [9, 10]（第 618–620 行）。切的只是槽号这个小数组（各 clone 一份），显存里的 K/V 一个都没搬、没复制。锁数照抄（第 614 行）：新父节点的 lock_ref = 原节点的，此刻是 0（A 已经结束、放了锁）；第 615–616 行的主机备份锁、会话计数本演示都是 0。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/base.py', 614, 620],
      view: V_SP,
      state: { ...SP, tree: 'sp3', hl: { NS: { slotHot: 1 } }, lock: ['NS', 'NA'] },
      notes: [
        { at: slotAt(3, 'W'), title: '槽 1–8', text: 'value[:8]，这一步刚写，所以是橙色。' },
        { at: slotAt(9), title: '槽 9、10', text: 'value[8:]。' },
        { at: nameAt(X(7) - 0.75, 'W'), title: '要是劈的时候带着锁', text: '这里锁数是 0。要是 A 还在跑、原节点带着锁被劈开：两段照抄同一个锁数。"受保护 / 可逐出"两本账按 token 数记，10 个受保护的 token 劈成 8 + 2 仍是 10 个受保护，所以 _split_node 不碰这两本账（unified_tree_core.py:1674-1744）；树的自检就是逐个节点重数：锁数 > 0 的节点的 token 记进受保护（:3645-3667）。【推断】照抄而不清零，正是为了重数和账对得上——锁本来就是整条路径上的计数，锁着原节点的请求，路径现在也经过新父节点。' },
      ] },
    { title: '劈开④：根改指新节点',
      text: '然后在根的孩子表里，把键 16141 改指新节点（第 1709 行）：键没变（两段开头都是 16141），只换了指向。新节点落进树里：根 → N_shared[1–8] → N_A_tail[9, 10] → N_A_out[11–17]。之后还有两件只和逐出有关的收尾：N_A_tail 的访问先后记成"刚访问"（第 1738 行），可逐出叶子的名单按两个节点重新登记（第 1740-1741 行），见"锁与逐出"。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1709, 1709],
      view: V(XL, -4.5, X(10, true) + 0.6, -0.3),
      state: { ...SP, tree: 'split', chipHot: ['root'] },
      notes: [
        { at: rootChip(true), title: '16141 → N_shared', text: '同一个键，指向换了。' },
        { at: chipAt(BX(8, true), zTok(ZT)), title: '9625 → N_A_tail', text: 'N_shared 的孩子表。' },
        { at: bandAt(8, true), title: 'key 带跟着对齐', text: '位置 8 起的格子跟着树往右挪了，仍是同一列 = 同一位置。' },
      ] },
    { title: '收下 8 个槽：B 命中 8',
      text: '_split_node 返回新父节点，node 改指 N_shared；把它的槽 [1..8] 收进 value，best_match_node = N_shared，然后 break：劈出来的节点之后没有可走的了。收尾时命中长度 = value 里的槽数 = 8，记进 B.prefix_len，B.last_node = N_shared（common.py:260-268）。B 的位置 0–7 直接借用槽 1–8 里 A 当初算好的 K/V，只算位置 8、9 两个。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1098, 1102],
      view: V(XL, -4.5, X(9, true) + 0.9, 4.9),
      state: { tree: 'split', band: BAND_B, round: '轮 11', fn: fnB1, ptr: [['node', 'NS', 1]], ko: [0, 'key_offset'], hl: { NS: { trail: RG(0, 7) }, band: { trail: RG(0, 7) } },
        vars: [['value', '[ [1..8] ]', 'hot'], ['best_match_node', 'N_shared', 'hot'], ['B.prefix_len', '8', 'hot']] },
      notes: [
        { at: varAt(0), title: 'value', text: '一路收集的槽号段；这里只有一段：N_shared 的 [1..8]。' },
        { at: varAt(2), title: 'B.prefix_len = 8', text: 'key_offset 没有再加：劈开后直接 break，命中长度按 value 算。B 的 prefill 插进树之后，它会更新成 10。' },
        { at: nameAt(X(0) + 0.8), title: '三个名字都指 N_shared', text: 'node 是循环里"此刻站在哪"；best_match_node 是"走到的最深、每个组件都认可的节点"（别的组件可能不认某些节点，第 1072-1077 行）；B.last_node 取"在显存里的最深节点"，只在开了主机缓存时才可能和前者不同。本演示只有 K/V、没开主机缓存，三者一致。准入时要锁住的是 last_node（见"锁与逐出"）。' },
      ] },
    { title: 'C：8 个全中，不劈',
      text: '同一轮里接着匹配 C（Italy，位置 8 是 15344）。根下 16141 → N_shared。match_at：n = min(8, 9) = 8，窗口 [0,1) [1,3) [3,7) [7,8) 四次全同，返回 8。这回 8 = N_shared 的长度，整个节点都对上，不用劈：收下它的槽 [1..8]，node 走到 N_shared，key_offset 加到 8，child_key = key[8] = 15344。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1104, 1110],
      view: V_C,
      state: { tree: 'split', band: BAND_C, round: '轮 11', fn: fnC, ptr: [['node', 'NS', 1], ['child', 'NS']], ko: [8, 'key_offset', 1], ck: [8, 1], hl: { NS: { hot: RG(0, 7) }, band: { hot: RG(0, 7) } },
        vd: { t: ['四个窗口全同 → match_at 返回 8', '8 = len(N_shared.key) → 不劈'], x: VX, w: 6.4 },
        vars: [['prefix_len', '8', 'hot'], ['value', '[ [1..8] ]', 'hot'], ['best_match_node', 'N_shared', 'hot']] },
      notes: [
        { at: tagAt(8, 1, 'key_offset = 8', ZKO, true), title: 'key_offset = 8', text: '位置 0–7 对上了，竖杆挪到位置 7 和 8 之间的缝上。' },
        { at: [X(8, true), PT + 0.12, ZLO], title: 'child_key = 15344', text: '拿它去 N_shared 的孩子表里找下一步。' },
        { at: vdAt(VX), title: '为什么 C 不用劈', text: 'B 那一下已经把节点劈在位置 8 前面：N_shared 正好 8 个，C 整段对上。' },
      ] },
    { title: 'C：15344 不在孩子表，停',
      text: '循环条件再查一次：N_shared 的孩子表此刻只有 9625（B、C 自己的节点要等它们算完才插），15344 不在里面，循环结束。C.prefix_len = 8，last_node = N_shared：C 的位置 0–7 也借槽 1–8，只算位置 8、9。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1088, 1088],
      view: V(XL, -4.5, X(9, true) + 0.9, 4.9),
      state: { tree: 'split', band: BAND_C, round: '轮 11', fn: fnC, ptr: [['node', 'NS'], ['child', 'NS']], ko: [8, 'key_offset'], ck: [8], chipHot: ['tail'], hl: { NS: { trail: RG(0, 7) }, band: { trail: RG(0, 7) } },
        vd: { t: ['15344 在 N_shared 的孩子表里？', '只有 9625 → 不在 → 停'], x: VX, w: 5.8 },
        vars: [['value', '[ [1..8] ]', ''], ['best_match_node', 'N_shared', ''], ['C.prefix_len', '8', 'hot']] },
      notes: [
        { at: chipAt(BX(8, true), zTok(ZT)), title: '只有 9625', text: '橙 = 这一步查的孩子表。' },
        { at: varAt(2), title: 'C.prefix_len = 8', text: 'B、C 同批 prefill，各算 2 个 token（位置 8、9）。' },
      ] },
    { title: '轮 12：B 插回，长出 N_B',
      text: '轮 12，B、C 的 prefill 算完，各自 checkpoint。B：key = 10 个 token，value = 它那一行的槽 [1..8, 18, 19]，prev_prefix_len = 8。走 N_shared：8 个全对上，不劈；重叠的 8 个就是 B 借来的那份，和 A 那次一样不算重复、不还槽。剩下 [6323, 374] 在 N_shared 的孩子表里找不到 → 转入 COMMIT，建新叶 N_B（B 独有的 Japan is），槽 18、19，孩子表登记 6323 → N_B。随后 B 改锁 N_B（见"锁与逐出"），B.prefix_len 更新成 10。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1598, 1611],
      view: V(X(2) - 0.6, -4.5, X(9, true) + 2.6, ZB + 1.1),
      state: { tree: 'B', band: { who: 'B', len: 10, slots: 1, done: 8 }, round: '轮 12', fn: ['checkpoint(B) → insert', '轮 12 · B、C 的 prefill 算完'], ptr: [['state.node', 'NS', 1]], hotNode: ['NB'], chipHot: ['nb'],
        vd: { t: ['dup_start = max(0, 8 − 0) = 8', 'value[8:8] 是空的 → 不还槽'], x: VX - 0.4, w: 6.4 } },
      notes: [
        { at: tokAt(8, 'B', true), title: 'N_B：槽 18、19', text: 'B 在这次 prefill 里新算的位置 8、9。' },
        { at: chipAt(BX(8, true), zTok(ZB)), title: '孩子表：6323 → N_B', text: 'N_shared 现在有两个孩子：9625、6323。' },
        { at: vdAt(VX - 0.4), title: '不还槽', text: '第 1544-1545 行，和 A 插回时同一个判断。' },
      ] },
    { title: 'C 照此长出 N_C',
      text: '照此类推，C 插回：走 N_shared 8 个，不劈、不还槽；15344 不在孩子表 → 建新叶 N_C（C 独有的 Italy is），槽 20、21，N_shared 的孩子表登记 15344 → N_C。到这里 N_shared 下面挂着三个孩子：N_A_tail（下面还挂着 A 的输出）、N_B、N_C；三条请求共用 N_shared 里槽 1–8 的 K/V。B、C 之后 decode 出的 token 等它们结束时再整条插入，和 A 那次一样。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1765, 1766],
      view: V(X(0) - 0.8, -4.4, X(10, true) + 0.6, ZC + 1.1),
      state: { tree: 'BC', round: '轮 12', hotNode: ['NC'], chipHot: ['nc'] },
      notes: [
        { at: tokAt(9, 'C', true), title: 'N_C：槽 20、21', text: 'C 在这次 prefill 里新算的位置 8、9。' },
        { at: chipAt(BX(8, true), zTok(ZC)), title: '三个孩子', text: 'N_shared 的孩子表：9625 → N_A_tail，6323 → N_B，15344 → N_C。' },
        { at: tokAt(4, 'T', true), title: '共享段', text: '灰色的 N_shared：A 当初算的 8 个 token，B、C 都借用了。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.2,
    title: '前缀树：匹配、劈开、插回',
    intro: '调度器准入一条新请求之前，先拿它的 token 到前缀树里找"前面已经算过的那一段"：找到的部分直接借用已有的槽、不再计算；请求算完以后，再把自己的 token 和槽号插回树里，留给后来的请求。先说清演的是哪一份代码：线上默认用 Rust 写的树核心；Rust 核用不了时（没装上、非 Linux、开了会话缓存等，environ.py:874-884）回落到 Python 写的核心，这里演的是 Python 版。两者接口相同，本演示用到的匹配、劈开、插入预期结果相同（仓库有两种后端跑同一批用例的测试，我们没有逐条证明）：劈在哪、劈开后树长什么样，与用哪个核无关。不同的只是比较两段 token 的办法——Rust 核逐个 token 比，Python 版用"倍增窗口 + 二分"（第 11–16 步）。数据用全局示例：A、B、C 各 10 个 token，前 8 个相同，在位置 8 分叉（A 9625 / B 6323 / C 15344）；位置从 0 数，槽号从 1 数（槽 0 是占位）。先看 A 在空树上匹配、插入；再看 B 匹配到一半时节点怎么劈开（重头戏）；最后 C 匹配、B 和 C 插回。本场景另有约定：节点名条的颜色是请求的身份色（A 洋红、B 紫、C 棕，共享段灰），每格上行是 token、下行是槽号。',
    steps, set,
  };
}
