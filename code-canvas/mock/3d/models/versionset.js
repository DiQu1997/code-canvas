// VersionSet · 文件清单 —— 比喻：一座 7 级的阶梯货架，每一级是一层，级上排着的小卡片是这一层的文件。
//
// 部件 → 源码
//   整座阶梯       current_ 指着的那份 Version（db/version_set.h:311；Version 的定义在 :60）
//   7 级台阶       files_[config::kNumLevels]，每层一个文件列表（db/version_set.h:154；kNumLevels = 7 在 db/dbformat.h:25）
//                  最高最靠后的一级是第 0 层，往前往下依次是第 1…6 层；空层也是一级空台阶
//   一张卡片       一个 FileMetaData：文件号、大小、最小键、最大键（db/version_edit.h:19-28）
//                  卡片沿 x 占的那一段 = 它的键范围 [smallest, largest]
//   第 0 层的卡片一张压一张   第 0 层文件之间键范围可以重叠（读的时候要逐个文件比，db/version_set.cc:285-302）
//   其余层的卡片平铺不挨着     第 1 层往下每层内部不重叠且有序（读的时候二分找一个就够，db/version_set.cc:304-321）
//   多出一张卡片   LogAndApply 在旧清单上应用一个 VersionEdit 得到新清单（db/version_set.cc:792-798）
//
// 状态：{ levels: [n0..n6] }，每层文件个数（0..6），默认 [2,3,4,0,0,0,0]。
//   animate 为真时，新出现的卡片从纸白长出来再落成金色，消失的卡片缩回去。
const LEVELS = 7, SLOTS = 6, DEFAULT = [2, 3, 4, 0, 0, 0, 0];
const PAPER = '#fffaf0', GOLD = '#e0b34a';

export const demo = [
  { levels: [2, 3, 4, 0, 0, 0, 0] },
  { levels: [3, 3, 4, 0, 0, 0, 0] },
  { levels: [0, 0, 0, 0, 0, 0, 0] },
  { levels: [4, 6, 5, 3, 1, 0, 0] },
];

export default function versionset(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const BASE = 0.18, RISE = 0.14, INSET = 0.06, STRIP = 0.86;
  const TREAD = (d - INSET - STRIP) / LEVELS;
  const baseColor = K.shade(color, 0.62);

  // 底板：前面一条平地印名字、站小人
  group.add(K.box(w, BASE, d, baseColor, 0.1));

  // 7 级台阶，第 0 层最高最靠后
  const sw = w - INSET * 2, zBack = -d / 2 + INSET;
  const stepY = (k) => BASE + (LEVELS - k) * RISE;
  const stepZ = (k) => zBack + (k + 0.5) * TREAD;
  for (let k = 0; k < LEVELS; k++) {
    const c = k % 2 ? K.shade(color, 1.3) : color;
    group.add(K.at(K.box(sw, (LEVELS - k) * RISE, TREAD, c, 0.015), 0, BASE, stepZ(k)));
  }
  // 层号只标头尾两级
  // （字的画布是台阶面的两倍深，字才够大；多出来的边是透明的，字本身仍落在台阶面内）
  const tagW = 0.56, tagX = -sw / 2 + tagW / 2, tagD = TREAD * 2;
  for (const k of [0, LEVELS - 1]) {
    group.add(K.at(K.silk('L' + k, tagW, tagD, { ink: K.inkOn(color) }), tagX, stepY(k) + 0.012, stepZ(k)));
  }

  // 卡片：每层最多 6 张，几何体的原点在卡片右下棱（第 0 层靠它斜靠在前一张上）
  const CW = 0.5, CT = 0.09, CD = TREAD - 0.09, X0 = tagX + tagW / 2 + 0.04;
  const P0 = 0.42, LEAN = Math.asin(CT / P0);       // 第 0 层：间距比卡片窄，后一张压在前一张上
  const P = (sw / 2 - 0.04 - X0) / SLOTS;            // 其余层：间距比卡片宽，平铺
  const geo = K.rbox(CW, CT, CD, 0.03);
  geo.translate(-CW / 2, 0, 0);
  const cards = [];
  for (let k = 0; k < LEVELS; k++) {
    const row = [];
    for (let i = 0; i < SLOTS; i++) {
      const m = K.solid(geo, GOLD);
      if (k === 0) { m.position.set(X0 + CW + i * P0, stepY(k), stepZ(k)); if (i) m.rotation.z = -LEAN; }
      else m.position.set(X0 + (P - CW) / 2 + CW + i * P, stepY(k), stepZ(k));
      group.add(m);
      row.push({ m, s: 0 });
    }
    cards.push(row);
  }
  const gold = new T.Color(GOLD), paper = new T.Color(PAPER), mix = new T.Color();
  const show = (c, s, fresh) => {
    c.s = s;
    c.m.visible = s > 0.001;
    c.m.scale.setScalar(Math.max(s, 0.001));
    K.paint(c.m, fresh ? mix.copy(paper).lerp(gold, s) : gold);
  };

  // 名字印在前面的平地上，左前角留给小人
  const standW = 0.85, lw = w - standW - 0.1;
  if (label) {
    group.add(K.at(K.silk(label, lw, STRIP - 0.04, { sub, ink: K.inkOn(baseColor) }),
      w / 2 - 0.05 - lw / 2, BASE + 0.012, d / 2 - STRIP / 2));
  }

  let gen = 0;
  function set(state, animate) {
    const lv = (state && state.levels) || DEFAULT, g = ++gen, moves = [];
    for (let k = 0; k < LEVELS; k++) {
      const n = Math.max(0, Math.min(SLOTS, Math.round(lv[k] ?? DEFAULT[k])));
      cards[k].forEach((c, i) => {
        const to = i < n ? 1 : 0;
        if (animate && c.s !== to) moves.push({ c, from: c.s, to });
        else show(c, to, false);
      });
    }
    if (moves.length) {
      K.tween(480, (t) => {
        if (g !== gen) return;
        for (const { c, from, to } of moves) show(c, from + (to - from) * t, to === 1 && t < 1);
      });
    }
  }
  set({}, false);

  // 图例：锚点都用造型时的同一批变量算；卡片的锚点落在固定槽位上，卡片不在时指的是那一级台阶
  const rightX = sw / 2 - 0.3;
  const legend = [
    { at: [rightX, stepY(4), stepZ(4)], title: '一共 7 层',
      text: '每份清单固定分 7 层，每层一个文件列表，空层也占一级。',
      ref: ['db/dbformat.h', 25, 25] },
    { at: [X0 + CW + P0 * 0.5, stepY(0) + CT, stepZ(0)], title: '第 0 层可重叠',
      text: '第 0 层文件键范围可重叠，要挨个看；往下各层不重叠且有序，能二分。',
      ref: ['db/version_set.cc', 285, 310] },
    { at: [X0 + (P - CW) / 2 + CW / 2 + 2 * P, stepY(2) + CT, stepZ(2)], title: '一张卡一个文件',
      text: '记着这个文件的文件号、大小、最小键、最大键。',
      ref: ['db/version_edit.h', 23, 26] },
    { at: [rightX, stepY(0), stepZ(0)], title: '新清单怎么来',
      text: '多了新文件时不改旧清单：旧清单加一笔改动，生成一份新的。',
      ref: ['db/version_set.cc', 792, 796] },
  ];

  return { group, top: BASE, stand: [-w / 2 + 0.42, d / 2 - 0.42], set, legend };
}

// ───────────────────────────── 进入内部：读 lemon 时，清单怎么决定去哪些文件里找 ─────────────────────────────
// 比喻沿用外面的阶梯货架：第 0 层最高最靠后，往前一级低一层。x 方向是键的顺序（apple … plum 等距排开），
// 一张卡片横着占的那一段就是这个文件的键范围；一条橙线标出 lemon 在键序里的位置，穿过哪张卡，lemon 就落在哪个文件的范围里。
//
// 部件 → 源码
//   一张卡片          一个 FileMetaData：金色块是文件号，两端的字是最小键 / 最大键           db/version_edit.h:18-27
//   allowed_seeks 牌  这个文件还能被白读几次（小文件起步 100）                               db/version_edit.h:22, db/version_set.cc:663-664
//   第 0 层两张卡前后错开   files_[0]，按最小键排（000036 在前），范围互相重叠                db/version_set.cc:572-583, 288-294
//   第 1 层三张卡一字排开   files_[1]，互不重叠且有序                                        db/version_set.cc:304-310, 722-725
//   橙框 + f 牌       正在看的那个文件：循环变量 / Match 的参数 / UpdateStats 里的 f          db/version_set.cc:289, 341, 403
//   两端的结果牌      user_key 和 smallest / largest 各比一次                               db/version_set.cc:290-291
//   tmp 托盘          std::vector<FileMetaData*> tmp，里面的金牌是指针                       db/version_set.cc:286-296
//   i 牌              调 Match 的那个循环的下标                                              db/version_set.cc:297-298
//   State 一排格子    Version::Get 里的局部结构体 State（只画了这次用得上的字段）             db/version_set.cc:329-339, 382-395
//   黑色牌子          last_file_read：上一个读过的文件，压在那个文件的卡片上                  db/version_set.cc:351
//   深紫牌子          stats->seek_file：第一个白读的文件，压在那个文件的卡片上                db/version_set.cc:344-349
//   left / right / mid 小牌   FindFile 二分的三个下标                                       db/version_set.cc:89-104
//   file_to_compact_  额度用完的文件记在这里，等后台整理                                     db/version_set.h:157, db/version_set.cc:406-407
//
// 数据：规程里的全局示例数据。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const DGREY = '#868e96', GREY = '#ced4da';
  const CALL2 = K.shade(CALL, 1.6), DARK = K.shade(color, 0.55), LIGHT = K.shade(color, 1.7);

  const KEYS = ['apple', 'cherry', 'date', 'fig', 'lemon', 'lime', 'mango', 'melon', 'orange', 'plum'], LEMON = 4;
  // 文件：层、在这一层列表里的下标、最小键 / 最大键在 KEYS 里的位置、所在那一排的 z
  const FILES = {
    36: { level: 0, i: 0, s: 0, l: 7, z: -5.42 }, 39: { level: 0, i: 1, s: 1, l: 8, z: -3.41 },
    31: { level: 1, i: 0, s: 0, l: 2, z: -0.97 }, 32: { level: 1, i: 1, s: 3, l: 5, z: -0.97 }, 33: { level: 1, i: 2, s: 6, l: 9, z: -0.97 },
  };
  const IDS = Object.keys(FILES), L1 = [31, 32, 33], name = (id) => '0000' + id + '.ldb';

  // 尺寸
  const W = 19.1, D = 12.9, FT = 0.12;                              // 地板
  const P = 1.5, X0 = -6.1, HM = 0.7;                               // 相邻两个键的间距，apple 的 x，卡片比两端的键多出的边
  const kx = (k) => X0 + k * P, XL = kx(LEMON);
  const YL = [FT + 0.9, FT + 0.6, FT + 0.3], Y36 = FT + 0.15;       // 第 0 / 1 / 2 层台阶面，第 3–6 层那一级
  const ZE = [-6.3, -2.5, 0.7, 1.56, 2.2];                         // 各级台阶的前后边
  const CD = 1.56, SH = 0.12, LANE = 0.39, LD = 0.72;               // 卡片深、厚；卡片分前后两道（后：文件号，前：键范围），每道深 LD
  const ZI = -2.11, ZV1 = 0.23, Z2 = 1.13, Z36 = 1.88;              // 第 1 层后面的下标道、前面的结果道；第 2 层；第 3–6 层
  const ZA = 3.3, ZB = 5.42;                                        // 前排两行：State；tmp 和结论
  const GX = -8.1, GW = 2.3, EX = 8.75, SLOTX = [-6.25, -3.2];      // 层号牌的 x 和宽；第 1 层列表末尾（下标 3）的 x；tmp 两格的 x
  const KW = 1.34, KE = KW / 2 + 0.1;                               // 键名那块字的宽；从键的位置到旁边牌子的距离
  const info = (id) => {
    const f = FILES[id], left = kx(f.s) - HM, right = kx(f.l) + HM, y = YL[f.level];
    return { left, right, cx: (left + right) / 2, w: right - left, y, top: y + SH, z: f.z, zh: f.z - LANE, zs: f.z + LANE };
  };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };   // 薄片不投影子，免得把旁边的字压暗
  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }

  // ── 地板和四级台阶（第 0、1、2 层各一级，第 3–6 层是空的，合成一级）
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  [[YL[0], 1.45], [YL[1], 1.6], [YL[2], 1.45], [Y36, 1.6]].forEach(([y, k], i) =>
    put(group, K.box(W - 0.3, y - FT, ZE[i + 1] - ZE[i], K.shade(color, k), 0.03), 0, FT, (ZE[i] + ZE[i + 1]) / 2));

  // ── lemon 在键序里的位置：一条贴着台阶面走的橙线，从前排的 user_key 一直通到第 0 层
  const lineY = [YL[0], YL[1], YL[2], Y36, FT], lineZ = [ZE[0] + 0.05, ZE[1], ZE[2], ZE[3], ZE[4], ZA - CD / 2];
  lineY.forEach((y, i) => {
    put(group, noShadow(K.box(0.07, SH + 0.05, lineZ[i + 1] - lineZ[i], CALL, 0.01)), XL, y, (lineZ[i] + lineZ[i + 1]) / 2);
    if (i) put(group, noShadow(K.box(0.07, lineY[i - 1] + SH + 0.05 - y, 0.04, CALL, 0.01)), XL, y, lineZ[i] + 0.02);
  });

  // ── 文件卡片
  const hl = {}, rims = {};
  for (const id of IDS) {
    const f = FILES[id], c = info(id);
    const rim = rims[id] = put(group, new THREE.Group(), c.cx, c.y, c.z);              // f 的橙框和 f 牌
    rim.add(K.box(c.w + 0.26, 0.07, CD + 0.26, CALL, 0.1));
    put(rim, plate('f', 0.66, LD, CALL, { h: 0.12 }), c.left + 3.06 - c.cx, SH, -LANE);
    noShadow(rim);
    put(group, K.box(c.w, SH, CD, '#fffaf0', 0.06), c.cx, c.y, c.z);
    put(group, plate(name(id), 2.6, LD, '#e0b34a', { h: 0.14 }), c.left + 1.33, c.top, c.zh);
    put(group, K.silk('[' + f.i + ']', 0.8, LD - 0.04), c.left + 3.85, c.top + 0.012, c.zh);
    put(group, noShadow(K.box(c.w - 0.06, 0.03, LD, LIGHT, 0.05)), c.cx, c.top, c.zs);
    for (const [e, k] of [['s', f.s], ['l', f.l]]) {
      hl[id + e] = put(group, noShadow(K.box(KW + 0.04, 0.05, LD, '#e0b34a', 0.05)), kx(k), c.top, c.zs);   // 这一头正在被比较时亮起的金底
      hl[id + e].visible = false;
      put(group, K.silk(KEYS[k], KW, LD - 0.04), kx(k), c.top + 0.065, c.zs);
    }
  }
  // 第 0 层两个文件的 allowed_seeks，和读文件的结果
  const allowedAt = (id) => { const c = info(id); return [c.right - 2.0, c.top, c.zh]; };
  const readAt = (id) => { const c = info(id); return [(c.left + 4.35 + c.right - 4.05) / 2, c.top, c.zh]; };
  put(group, plate('allowed_seeks 100', 3.9, LD, GREY, { h: 0.1 }), ...allowedAt(36));
  const seeks100 = put(group, plate('allowed_seeks 100', 3.9, LD, GREY, { h: 0.1 }), ...allowedAt(39));
  const seeks99 = put(group, plate('allowed_seeks 99', 3.9, LD, DARK, { h: 0.1 }), ...allowedAt(39));
  const reads = {
    39: put(group, plate('读了：没有 lemon', 3.5, LD, DGREY, { h: 0.1 }), ...readAt(39)),
    36: put(group, plate('找到：lemon = "4"', 3.5, LD, '#e0b34a', { h: 0.1 }), ...readAt(36)),
    '36x': put(group, plate('假设：也没有', 3.5, LD, DGREY, { h: 0.1 }), ...readAt(36)),
  };

  // ── 比较结果牌。第 0 层的两头各一块，躺在键范围那一道上；第 1 层的放在卡片前面那一道
  const verd = {}, VW = 3.6;
  const stripAt = (id, e, w) => { const c = info(id), f = FILES[id]; return [e === 's' ? kx(f.s) + KE + w / 2 : kx(f.l) - KE - w / 2, c.top + 0.03, c.zs]; };
  const stripVerd = (id, e, text) => {
    const p = stripAt(id, e, VW);
    verd[id + e] = { g: put(group, plate(text, VW, LD, color, { h: 0.09 }), ...p), hl: id + e, at: [p[0] + (e === 's' ? 1 : -1) * VW / 2, p[1] + 0.1, p[2]] };
  };
  stripVerd(36, 's', 'lemon ≥ apple 成立'); stripVerd(36, 'l', 'lemon ≤ melon 成立');
  stripVerd(39, 's', 'lemon ≥ cherry 成立'); stripVerd(39, 'l', 'lemon ≤ orange 成立');
  const laneVerd = (key, text, w, x, col, h) => {
    verd[key] = { g: put(group, plate(text, w, LD, col, { h: 0.2 }), x, YL[1], ZV1), hl: h, at: [x - w / 2, YL[1] + 0.22, ZV1] };
  };
  laneVerd('bs1', 'lime ≥ lemon → right = mid', 5.2, kx(5), INK, '32l');
  laneVerd('bs0', 'date < lemon → left = mid + 1', 5.6, kx(2), color, '31l');
  laneVerd('in1', 'lemon ≥ fig 成立 → 读它', 4.6, kx(3), color, '32s');

  // ── 层号牌（左边一列）。当前在看的那一层亮起
  const g0 = put(group, plate(['第 0 层', '范围会重叠'], GW, CD, GREY), GX, YL[0], (FILES[36].z + FILES[39].z) / 2);
  const g1idle = put(group, plate(['第 1 层', '不重叠 · 有序'], GW, CD, GREY), GX, YL[1], FILES[31].z);
  const g1lit = put(group, plate(['level = 1', '不重叠 · 有序'], GW, CD, CALL2), GX, YL[1], FILES[31].z);
  put(group, plate('第 2 层', GW, LD, GREY), GX, YL[2], Z2);
  put(group, plate('第 3–6 层：空', 3.6, 0.62, GREY), GX + 0.65, Y36, Z36);
  // 第 2 层：4 个文件，键范围用不到，不画；挤在橙线左边，免得看成"橙线穿过了谁"
  [20, 21, 22, 23].forEach((n, i) => put(group, plate('0000' + n, 1.6, LD, '#e0b34a', { h: 0.14 }), info(31).left + 0.8 + i * 1.65, YL[2], Z2));
  put(group, K.silk('4 个文件 · 键范围略', 5.0, LD), XL + 3.2, YL[2] + 0.012, Z2);
  // 第 1 层列表的末尾：下标 3，没有文件
  put(group, K.box(1.05, SH, CD, GREY, 0.06, { opacity: 0.55 }), EX, YL[1], FILES[31].z);
  put(group, K.silk('[3]', 0.95, LD - 0.04), EX, YL[1] + SH + 0.012, FILES[31].z - LANE);
  put(group, K.silk('末尾', 0.95, LD - 0.04), EX, YL[1] + SH + 0.012, FILES[31].z + LANE);

  // ── 指针变量：压在所指文件卡片上的一块牌子，印着变量名（躺在键范围那一道，一个靠最小键、一个靠最大键）
  const LFW = 3.4, SKW = 2.4;
  const lfrTag = put(group, plate('last_file_read', LFW, LD, INK, { h: 0.12 }), 0, 0, 0);
  const seekTag = put(group, plate('seek_file', SKW, LD, DARK, { h: 0.12 }), 0, 0, 0);
  // ── 二分的三个下标：立在第 1 层卡片后沿的小牌（垫高到和文件号一样高，不被前面的卡片挡住）。
  //    一张卡后面三个位置，left / mid / right 各占一个，落在同一张卡上也不打架
  const ITW = 1.3;
  const bsTags = [['left', INK], ['right', INK], ['mid', CALL]].map(([t, c]) => put(group, plate(t, ITW, LD, c, { h: 0.3 }), 0, 0, 0));
  const BSSLOT = [0.72, 3.68, 2.2], idxX = (i, j) => (i >= L1.length ? EX : info(L1[i]).left + BSSLOT[j]);

  // ── 前排第一行：State 的几个字段（底板是深色的一整条）
  put(group, K.box(W - 0.3, 0.05, CD + 0.16, DARK, 0.08), 0, FT, ZA);
  function cell(caption, values, cx, w, z) {
    const g = put(group, new THREE.Group(), cx, FT + 0.05, z), vals = {};
    g.add(K.box(w, 0.08, CD, '#fffaf0', 0.05));
    put(g, K.silk(caption, w - 0.14, LD - 0.04), 0, 0.092, -LANE);
    for (const [k, t, c] of values) vals[k] = put(g, plate(t, w - 0.16, LD - 0.04, c, { h: 0.1 }), 0, 0.08, LANE);
    return { g: noShadow(g), vals, at: [cx - w / 2 + 0.12, FT + 0.15, z - CD / 2 + 0.12] };
  }
  const pick = (c, key) => { for (const k of Object.keys(c.vals)) c.vals[k].visible = k === String(key); };
  const ptrVals = [['null', 'nullptr', GREY], ['39', name(39), '#e0b34a'], ['36', name(36), '#e0b34a']];
  const lfrCell = cell('last_file_read', ptrVals, -7.35, 3.9, ZA);
  const seekCell = cell('stats->seek_file', ptrVals.slice(0, 2), -3.4, 3.9, ZA);
  put(group, plate(['user_key', 'lemon'], 2.5, CD, CALL, { h: 0.1 }), XL, FT + 0.05, ZA);
  const stateCell = cell('saver.state', [['nf', 'kNotFound', GREY], ['found', 'kFound', '#e0b34a']], 2.9, 3.4, ZA);
  const foundCell = cell('found', [['f', 'false', GREY], ['t', 'true', '#e0b34a']], 5.95, 2.6, ZA);
  put(group, plate(['State', '里的变量'], 2.0, CD, DARK, { h: 0.06 }), 8.3, FT + 0.05, ZA);

  // ── 前排第二行：tmp 托盘（两格）、file_to_compact_、这一步的结论牌
  const TX = -5.5, trayG = put(group, new THREE.Group(), TX, FT, ZB);
  trayG.add(K.box(7.8, 0.05, CD + 0.16, DARK, 0.08));
  put(trayG, plate(['tmp', '挑出来的'], 1.5, CD, DARK, { h: 0.06 }), -8.55 - TX, 0.05, 0);
  SLOTX.forEach((x, i) => {
    put(trayG, K.box(3.0, 0.08, CD, '#fffaf0', 0.05), x - TX, 0.05, 0);
    put(trayG, K.silk('tmp[' + i + ']', 1.5, LD - 0.04), x - TX - 0.65, 0.142, -LANE);
    put(trayG, K.box(2.8, 0.02, LD - 0.04, GREY, 0.05, { opacity: 0.6 }), x - TX, 0.13, LANE);       // 空位
  });
  noShadow(trayG);
  const chips = {};
  for (const id of [36, 39]) chips[id] = put(group, plate(name(id), 2.8, LD - 0.04, '#e0b34a', { h: 0.1 }), 0, 0, 0);
  const iBadge = put(group, new THREE.Group(), 0, 0, 0), iVals = [0, 1].map((i) => put(iBadge, plate('i = ' + i, 1.2, LD - 0.06, CALL, { h: 0.1 }), 0, 0, 0));
  const ftcCell = cell('file_to_compact_', [['null', 'nullptr', GREY]], 0.3, 3.9, ZB);
  const RX = 5.85, RW = 6.9;
  const RET = {
    keep: [['Match 返回 true', '这里没有，接着找下一个'], DGREY],
    stop: [['Match 返回 false', '找到了，后面都不用看'], '#e0b34a'],
    upd: [['回到 DBImpl::Get', '给白读的文件记一笔'], DARK],
    nocompact: [['99 > 0，返回 false', '额度没用完，不整理'], INK],
    hypo: [['以下是假设', '假如第 0 层没找到 lemon'], DGREY],
  };
  const retG = put(group, new THREE.Group(), RX, FT, ZB), rets = {};
  for (const k of Object.keys(RET)) rets[k] = put(retG, plate(RET[k][0], RW, CD, RET[k][1], { h: 0.1 }), 0, 0, 0);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   level 0|1         亮哪一层的层号牌                  f 文件号          橙框 + f 牌套在哪个文件上
  //   cmp ['36s', …]    显示哪些比较结果牌（同时把被比的那个键垫上金底）
  //   tmp [文件号, …]   托盘里依次放着谁（缺省 = 托盘还不存在）   ti 0|1   i 牌在 tmp 的哪一格
  //   lfr / seek 文件号  last_file_read / seek_file 压在哪个文件上（缺省 = nullptr）
  //   sstate 1          saver.state = kFound              found 1           found = true
  //   read ['39', …]    哪些文件上显示读的结果（'36x' = 假设里的"也没有"）
  //   seeks 99          000039 的 allowed_seeks 显示成 99   ftc 1           显示 file_to_compact_
  //   bs [left, right, mid]   二分的三个下标（mid 可为 null）   ret          结论牌的字
  const MOVERS = ['lf', 'sk', 'c36', 'c39', 'ib', 'b0', 'b1', 'b2'];
  function pose(s) {
    const n = {}, mv = (k, p) => { n[k + 's'] = p ? 1 : 0; [n[k + 'x'], n[k + 'y'], n[k + 'z']] = p || [0, 0, 0]; };
    const tmp = s.tmp || [], bs = s.bs || [], cmp = s.cmp || [], read = s.read || [];
    mv('lf', s.lfr && stripAt(s.lfr, 's', LFW));
    mv('sk', s.seek && stripAt(s.seek, 'l', SKW));
    for (const id of [36, 39]) { const k = tmp.indexOf(id); mv('c' + id, k >= 0 && [SLOTX[k], FT + 0.13, ZB + LANE]); }
    mv('ib', s.ti != null && [SLOTX[s.ti] + 0.8, FT + 0.13, ZB - LANE]);
    bsTags.forEach((t, j) => mv('b' + j, bs[j] != null && [idxX(bs[j], j), YL[1], ZI]));
    for (const id of IDS) n['f' + id] = String(s.f) === id ? 1 : 0;
    for (const k of Object.keys(verd)) n['v' + k] = cmp.includes(k) ? 1 : 0;
    for (const k of Object.keys(reads)) n['r' + k] = read.includes(k) ? 1 : 0;
    n.tr = s.tmp ? 1 : 0; n.fc = s.ftc ? 1 : 0; n.rt = s.ret ? 1 : 0;
    return { n, d: { level: s.level, lfr: s.lfr || 'null', seek: s.seek || 'null', sstate: s.sstate ? 'found' : 'nf', found: s.found ? 't' : 'f', ret: s.ret, ti: s.ti, used: s.seeks === 99 } };
  }
  function apply({ n, d }) {
    const mvTo = (o, k) => { o.position.set(n[k + 'x'], n[k + 'y'], n[k + 'z']); vis(o, n[k + 's']); };
    mvTo(lfrTag, 'lf'); mvTo(seekTag, 'sk'); mvTo(chips[36], 'c36'); mvTo(chips[39], 'c39'); mvTo(iBadge, 'ib');
    bsTags.forEach((t, j) => mvTo(t, 'b' + j));
    for (const id of IDS) vis(rims[id], n['f' + id]);
    for (const k of Object.keys(verd)) { vis(verd[k].g, n['v' + k]); hl[verd[k].hl].visible = n['v' + k] > 0.5; }
    for (const k of Object.keys(reads)) vis(reads[k], n['r' + k]);
    vis(trayG, n.tr); vis(ftcCell.g, n.fc); vis(retG, n.rt);
    for (const k of Object.keys(rets)) rets[k].visible = d.ret === k;
    K.paint(g0.children[0], d.level === 0 ? CALL2 : GREY);
    g1lit.visible = d.level === 1; g1idle.visible = d.level !== 1;
    pick(lfrCell, d.lfr); pick(seekCell, d.seek); pick(stateCell, d.sstate); pick(foundCell, d.found);
    seeks99.visible = d.used; seeks100.visible = !d.used;
    iVals.forEach((v, i) => { v.visible = d.ti === i; });
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    for (const k of MOVERS) for (const a of ['x', 'y', 'z']) {   // 刚出现的东西直接出现在目的地，消失的东西原地消失，不满场飞
      if (from[k + 's'] < 0.02) from[k + a] = to.n[k + a];
      else if (to.n[k + 's'] < 0.02) to.n[k + a] = from[k + a];
    }
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤。标注的圆点尽量落在牌子的一头，不盖住字
  const endOf = (p, w, dir) => [p[0] + dir * w / 2, p[1] + 0.14, p[2]], backOf = (p) => [p[0], p[1] + 0.12, p[2] - LD / 2];
  const rimAt = (id) => { const c = info(id); return [c.left - 0.1, c.y + 0.08, c.z]; };
  const slotAt = (k) => [SLOTX[k] - 1.45, FT + 0.2, ZB + LANE], iAt = (k) => [SLOTX[k] + 1.25, FT + 0.25, ZB - LANE];
  const retAt = [RX - RW / 2 + 0.15, FT + 0.12, ZB - CD / 2 + 0.15];
  const gaugeAt = (L) => [GX - GW / 2 + 0.12, YL[L] + 0.1, (L ? FILES[31].z : (FILES[36].z + FILES[39].z) / 2) - CD / 2 + 0.12];
  const bsAt = (i, j) => [idxX(i, j), YL[1] + 0.32, ZI - LD / 2];
  const S0 = { level: 0 }, TMP = { tmp: [39, 36] };
  const M1 = { ...S0, ...TMP, ti: 0, f: 39, lfr: 39 }, M2 = { ...S0, ...TMP, ti: 1, f: 36, lfr: 39, seek: 39, read: ['39'] };
  const HIT = { ...M2, lfr: 36, read: ['39', '36'], sstate: 1 };
  const AFTER = { ...TMP, f: 39, lfr: 36, seek: 39, read: ['39', '36'], sstate: 1, found: 1, seeks: 99, ftc: 1 };
  const HYPO = { level: 1, ...TMP, lfr: 36, seek: 39, read: ['39', '36x'], ret: 'hypo' };
  const steps = [
    { title: '备好这次查找的 State',
      text: 'Get("lemon") 在内存表里没找到，DBImpl::Get 转来问当前这份清单。Version::Get 先备一个 State，把这次查找要随身带的东西装进去：要找的键 lemon、结果状态 kNotFound、found = false、上一个读过的文件（空）。统计用的 stats->seek_file 在函数开头也已清空。',
      code: ['db/version_set.cc', 382, 395],
      state: {},
      notes: [
        { at: [XL - 0.95, FT + 0.2, ZA + LANE], title: '要找的键', text: 'user_key 是 lemon。另有一份带序号的 ikey，读文件和二分的时候用它。' },
        { at: [XL, YL[0] + SH + 0.06, (FILES[36].z + FILES[39].z) / 2], title: 'lemon 的位置', text: '卡片横着占的一段就是文件的键范围。橙线穿过哪张卡，lemon 就落在哪个文件的范围里。' },
        { at: lfrCell.at, title: '两个记账的指针', text: 'last_file_read 记上一个读过的文件，seek_file 记第一个白读的文件。现在都是空。' },
      ] },
    { title: '第 0 层：先开一张空单子',
      text: 'ForEachOverlapping 从第 0 层查起。第 0 层的文件是内存表写满后直接刷下来的，一个文件里什么键都可能有，所以两个文件的范围叠在一起，没法一下定位到某一个，只能挨个看。先开一张空单子 tmp，准备装“范围盖住 lemon”的文件。',
      code: ['db/version_set.cc', 285, 287],
      state: { ...S0, tmp: [] },
      notes: [
        { at: gaugeAt(0), title: '为什么会重叠', text: 'apple … melon 和 cherry … orange 大半重合。同一个键可能两个文件里都有，新文件里的才算数。' },
        { at: slotAt(0), title: '空的 tmp', text: 'tmp 里放的是指向文件记录的指针。第 0 层有 2 个文件，所以预留 2 格。' },
        { at: gaugeAt(1), title: '下面的层不一样', text: '第 1 层往下，同一层的文件互不重叠。最后三步会看到它们怎么查。' },
      ] },
    { title: '000036：两头各比一次',
      text: '循环的第一个 f 是 000036（第 0 层的列表按最小键排，apple 开头的排在前面）。拿 lemon 比它的两头：不小于最小键 apple，不大于最大键 melon。两个条件都成立，lemon 落在它的范围里。这只说明“可能在里面”，到底有没有，要读了文件才知道。',
      code: ['db/version_set.cc', 288, 291],
      state: { ...S0, tmp: [], f: 36, cmp: ['36s', '36l'] },
      notes: [
        { at: verd['36s'].at, title: '比最小键', text: 'user_key ≥ smallest：lemon 排在 apple 后面。' },
        { at: verd['36l'].at, title: '比最大键', text: 'user_key ≤ largest：lemon 排在 melon 前面。' },
        { at: rimAt(36), title: 'f：正在看的文件', text: '橙框套住的就是循环变量 f 指着的那条文件记录。方括号里是它在这一层列表里的下标。' },
      ] },
    { title: '000036 记进 tmp',
      text: '两头都成立，就把 f 这个指针追加到 tmp 末尾。tmp 现在有 1 项。记的只是指针，文件本身还一个字节都没读。',
      code: ['db/version_set.cc', 292, 292],
      state: { ...S0, tmp: [36], f: 36 },
      notes: [{ at: slotAt(0), title: 'tmp[0] = 000036', text: '金牌和卡片上的文件号是同一个东西：指向同一条文件记录。' }] },
    { title: '000039：两头各比一次',
      text: '下一个 f 是 000039。同样比两头：lemon 不小于 cherry，不大于 orange，也落在范围里。两个文件的范围都盖住了 lemon——第 0 层范围重叠，这种情况很平常。',
      code: ['db/version_set.cc', 288, 291],
      state: { ...S0, tmp: [36], f: 39, cmp: ['39s', '39l'] },
      notes: [
        { at: verd['39s'].at, title: '比最小键', text: 'lemon 排在 cherry 后面。' },
        { at: verd['39l'].at, title: '比最大键', text: 'lemon 排在 orange 前面。' },
      ] },
    { title: '000039 也记进 tmp',
      text: 'tmp 追加第二项。第 0 层的 2 个文件都看过了，循环结束。此刻 tmp 里依次是 000036、000039：照列表里的顺序，旧的在前。',
      code: ['db/version_set.cc', 292, 292],
      state: { ...S0, tmp: [36, 39], f: 39 },
      notes: [{ at: slotAt(1), title: 'tmp[1] = 000039', text: '挑出来 2 个。要是一个都没挑中，第 0 层就整层跳过。' }] },
    { title: '排序：新的排前面',
      text: 'tmp 不空，按 NewestFirst 排序：文件号大的排前面。文件号是递增发的，号大就是后写出来的。同一个键如果两个文件里都有，新文件里的那条才是当前值，所以必须先读新的：000039 换到 000036 前面。',
      code: ['db/version_set.cc', 295, 296],
      state: { ...S0, ...TMP },
      notes: [
        { at: slotAt(0), title: '000039 换到前面', text: '39 比 36 大，是后写出来的文件。' },
        { at: slotAt(1), title: 'NewestFirst', text: '比较函数只有一行：a->number > b->number（277–279 行）。' },
      ] },
    { title: '读 000039 之前先记账',
      text: '对 tmp[0] 调回调 Match，参数是层号 0 和文件 000039。它开头先问：要不要记 seek_file？条件是“前面已经读过别的文件”，可 last_file_read 还是空，不记。然后把 last_file_read 指向眼前这个文件。',
      code: ['db/version_set.cc', 344, 352],
      state: M1,
      notes: [
        { at: endOf(stripAt(39, 's', LFW), LFW, 1), title: 'last_file_read', text: '黑色牌子压在 000039 上：这次查找读的第一个文件。' },
        { at: iAt(0), title: 'i = 0', text: '循环从 tmp[0] 开始，一个个交给 Match。' },
        { at: seekCell.at, title: '还不记', text: 'seek_file 要等“读了不止一个文件”才记，现在还是空。' },
      ] },
    { title: '000039：没有，接着找',
      text: '把文件号交给 TableCache 去读。000039 正好开着，直接用：按索引定位到一块数据读出来，里面没有 lemon，saver.state 还是 kNotFound。这一次磁盘白读了。Match 返回 true，意思是“接着找下一个文件”。',
      code: ['db/version_set.cc', 354, 363],
      state: { ...M1, read: ['39'], ret: 'keep' },
      notes: [
        { at: backOf(readAt(39)), title: '白读了一块', text: '范围盖住 lemon 只是“可能有”。真读了才知道没有。' },
        { at: stateCell.at, title: '状态没变', text: '读到的键不是 lemon，回调 SaveValue 什么都不改。' },
        { at: retAt, title: '返回 true', text: 'ForEachOverlapping 拿到 true，就去调下一个文件。' },
      ] },
    { title: '记下白读的 000039',
      text: '回到循环，i = 1，对 000036 调 Match。这回开头的条件成立了：seek_file 还空着，而 last_file_read 不空——既然走到了第二个文件，上一个就是白读的。把它记进 stats->seek_file：000039。只记第一个，之后再白读也不改。',
      code: ['db/version_set.cc', 344, 349],
      state: M2,
      notes: [
        { at: endOf(stripAt(39, 'l', SKW), SKW, -1), title: 'seek_file', text: '深紫牌子也压到 000039 上：它是这次查找里第一个白读的文件。' },
        { at: rimAt(36), title: 'f 换成 000036', text: 'Match 这次的参数是 tmp[1]。' },
      ] },
    { title: '上一个文件改记 000036',
      text: '再把 last_file_read 改指 000036，层号记 0。两个指针现在各指一个文件：seek_file 留在 000039 不动，last_file_read 跟着当前文件走。',
      code: ['db/version_set.cc', 351, 352],
      state: { ...M2, lfr: 36 },
      notes: [{ at: endOf(stripAt(36, 's', LFW), LFW, 1), title: '黑色牌子挪过来', text: 'last_file_read = 000036。' }] },
    { title: '读 000036：找到了',
      text: '再交给 TableCache。000036 不在开着的文件里，要现开，然后读出一块数据，里面有 lemon（序号 60）。读到的这一条交给回调 SaveValue：用户键相同，类型是普通值，于是 saver.state = kFound，值 "4" 拷给调用方。',
      code: ['db/version_set.cc', 268, 272],
      state: HIT,
      notes: [
        { at: backOf(readAt(36)), title: '读到了', text: 'lemon 在较旧的 000036 里，值 "4"。' },
        { at: stateCell.at, title: 'kFound', text: '如果读到的是删除标记，这里会是 kDeleted：查找同样到此为止，回答“没有”。' },
      ] },
    { title: '返回 false：到此为止',
      text: 'Match 看到 kFound：found = true，返回 false。ForEachOverlapping 一见 false 立刻返回（298–300 行），第 1 层到第 6 层一眼都不看。Version::Get 凭 found 返回 OK。因为是从新往旧找的，先找到的一定是最新的值。',
      code: ['db/version_set.cc', 364, 366],
      state: { ...HIT, found: 1, ret: 'stop' },
      notes: [
        { at: foundCell.at, title: 'found = true', text: 'Version::Get 最后看它决定返回 OK 还是 NotFound。' },
        { at: gaugeAt(1), title: '这些层都没碰', text: '第 1 层往下更旧，上面找到了就轮不到它们。' },
      ] },
    { title: '给 000039 扣一次额度',
      text: '回到 DBImpl::Get，重新拿到大锁后调 UpdateStats（db/db_impl.cc 1159 行）。stats.seek_file 指着 000039，把它的 allowed_seeks 减 1：100 → 99。每个文件生来带一份这样的额度：文件每 16KB 给 1 次，最少 100 次；这里假设 000039 还一次没被扣过。',
      code: ['db/version_set.cc', 403, 405],
      state: { ...AFTER, ret: 'upd' },
      notes: [
        { at: backOf(allowedAt(39)), title: '100 → 99', text: '只扣白读的那个文件。读到了东西的 000036 不扣。' },
        { at: rimAt(39), title: 'f = seek_file', text: 'UpdateStats 里的 f 就是深紫牌子压着的文件。' },
      ] },
    { title: '没扣完，先不整理',
      text: '再看额度用完没有：减到 0、而且还没有别的文件在排队，才把它记进 file_to_compact_ 并返回 true，让 DBImpl 安排后台整理，把它合并进下一层。用意：一个文件老被白读，说明它的范围和别的文件（同层或下层）叠得厉害，每次读都多一次磁盘查找；合并掉以后就不用再读它。现在是 99，什么都不做。',
      code: ['db/version_set.cc', 406, 410],
      state: { ...AFTER, ret: 'nocompact' },
      notes: [
        { at: ftcCell.at, title: '还是空', text: '额度减到 0 时，000039 会被记在这里，等后台线程来整理。' },
        { at: retAt, title: '返回 false', text: '返回 true 时 DBImpl::Get 才会去调 MaybeScheduleCompaction。' },
      ] },
    { title: '假设：到第 1 层二分',
      text: '以下是假设：如果 000036 里也没有 lemon，就轮到第 1 层。从这层往下，同一层的文件互不重叠、按键排好，所以不用挨个看，FindFile 用二分找“最大键不小于 lemon 的第一个文件”。left = 0，right = 3，中间 mid = 1 是 000032：最大键 lime 不小于 lemon，答案是 mid 或在它左边，right 收到 mid。',
      code: ['db/version_set.cc', 89, 101],
      state: { ...HYPO, bs: [0, 3, 1], cmp: ['bs1'] },
      notes: [
        { at: bsAt(1, 2), title: 'mid = 1', text: '(0 + 3) / 2 取整。比的是 mid 这个文件的最大键 lime。' },
        { at: bsAt(3, 1), title: 'right = 3', text: '从列表末尾起步。right 最后停在哪，答案就是哪。' },
        { at: retAt, title: '这是假设', text: '真实的这次读取在第 0 层就结束了。这三步演的是“没找到会怎样”。' },
      ] },
    { title: '假设：再折半一次',
      text: 'right 已经收到 1。left = 0 仍小于 right，再取中间：mid = 0，是 000031，最大键 date 比 lemon 小——它和它左边的文件都不可能有 lemon，left 跳到 mid + 1 = 1。这下 left 和 right 碰头，循环结束，返回 1。',
      code: ['db/version_set.cc', 91, 104],
      state: { ...HYPO, bs: [0, 1, 0], cmp: ['bs0'] },
      notes: [
        { at: bsAt(0, 2), title: 'mid = 0', text: '(0 + 1) / 2 取整。000031 的最大键是 date。' },
        { at: bsAt(1, 1), title: 'right = 1', text: '上一步收过来的。3 个文件，只比了 2 次。' },
      ] },
    { title: '假设：只读 000032',
      text: 'FindFile 返回 1，对应 000032（fig … lime）。二分只保证它的最大键不小于 lemon，所以再比一次最小键：lemon 不小于 fig，确实落在里面，这才调 Match 去读它。要是 lemon 比最小键还小，说明它掉在两个文件之间的空当里，这一层直接跳过。所以第 1 层往下，每层最多读一个文件。',
      code: ['db/version_set.cc', 310, 318],
      state: { ...HYPO, bs: [1, 1, null], f: 32, cmp: ['in1'] },
      notes: [
        { at: bsAt(1, 0), title: 'left = right = 1', text: '碰头的位置就是 FindFile 的返回值。' },
        { at: verd.in1.at, title: '再比最小键', text: '第 0 层一个文件要比两头；这里最大键在二分里比过了，只补比最小键。' },
        { at: rimAt(32), title: '这一层只读它', text: '读了还没有，就去第 2 层再二分一次，直到第 6 层。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.5,
    title: '读 lemon：去哪些文件里找',
    intro: '内存表里没有 lemon，轮到磁盘上的表文件。清单里第 0 层有 000036（apple … melon）和 000039（cherry … orange），第 1 层有 000031 / 000032 / 000033。看它怎么挑文件、按什么顺序读；橙框 f、黑紫两块牌子、tmp 和 left / right / mid 就是代码里的变量。',
    steps, set,
  };
}
