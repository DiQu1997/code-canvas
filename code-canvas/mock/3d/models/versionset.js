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
// 比喻沿用外面的阶梯货架：第 0 层最高，往前一级低一层。x 方向是键的顺序（apple … plum 等距排开），
// 一张卡片横着占的那一段就是这个文件的键范围；一条深灰的线标出 lemon（变量 user_key）在键序里的位置，穿过哪张卡，lemon 就落在哪个文件的范围里。
// 最高那一级的后半截是一张"桌面"，摆着调用链、调用方线程和大锁、State 的字段；第 0 层的卡片和 tmp 在它前面。
//
// 部件 → 源码
//   调用链一排牌子    DBImpl::Get → Version::Get → ForEachOverlapping → Match → TableCache::Get → SaveValue   db/db_impl.cc:1153, db/version_set.cc:397, 298, 354-356
//                    Version::Get 返回后换成 DBImpl::Get → UpdateStats                                        db/db_impl.cc:1159
//   橙色小人 + 挂锁   调用方线程和 DBImpl 的 mutex_：进来时拿着，查文件前放开，改统计前拿回        db/db_impl.cc:1124, 1145, 1156
//   "清单已 Ref"牌    Get 开头对当前 Version 做了 Ref，最后才 Unref；删旧文件只删不在任何活着的 Version 里的
//                    db/db_impl.cc:1135-1138, 1164, 234-258；db/version_set.cc:455-461, 1149-1158
//   一张卡片          一个 FileMetaData：紫色块是文件号，两端的字是最小键 / 最大键              db/version_edit.h:18-27
//   allowed_seeks 牌  这个文件还能被白读几次（不足 100 给 100）                                 db/version_edit.h:22, db/version_set.cc:663-664
//   第 0 层两张卡前后错开   files_[0]，按最小键排（000036 在前），范围互相重叠                   db/version_set.cc:572-583, 288-294
//   第 1 层三张卡一字排开   files_[1]，互不重叠且有序                                           db/version_set.cc:304-310, 722-725
//   卡片外一圈 + 名牌 f    正在看的那个文件：循环变量 / Match 的参数 / UpdateStats 里的 f        db/version_set.cc:289, 341, 403
//   两端的墨色牌      user_key 和 smallest / largest 各比一次                                  db/version_set.cc:290-291
//   tmp 托盘          std::vector<FileMetaData*> tmp，里面的紫色块是指针                        db/version_set.cc:286-296
//   i 名牌            调 Match 的那个循环的下标                                                 db/version_set.cc:297-298
//   State 一排格子    Version::Get 里的局部结构体 State（只画了这次用得上的字段）                db/version_set.cc:329-339, 382-395
//   last_file_read 名牌  上一个读过的文件，压在那个文件的卡片上                                 db/version_set.cc:351
//   seek_file 名牌    stats->seek_file：第一个白读的文件，压在那个文件的卡片上                  db/version_set.cc:344-349
//   left / right / mid 名牌   FindFile 二分的三个下标，贴在所指文件的后沿                       db/version_set.cc:89-104
//   level 名牌        第 1 层往下那个循环的层号                                                 db/version_set.cc:305
//   file_to_compact_  额度用完的文件记在这里，等后台整理                                        db/version_set.h:157, db/version_set.cc:406-407
//
// 颜色（规程第十一节的定稿表）：橙 = 这一步正在读或写（变量名牌底下的橙圈 = 这一步刚挪过来）；金 = 算定不再变的值；
// 墨色牌 = 一次比较的结果；深灰底白字 = 变量名牌；紫色块 = 文件号（零件主色，表示文件本身）；半透明 + 虚线边 = 假设中的 / 不存在的。
// 线程画成小人，锁画成挂锁：拿着时锁身是调用方线程的橙色、锁梁合上；放开时灰色、锁梁打开。
// 数据：规程里的全局示例数据。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK, GREY = '#ced4da', DGREY = '#868e96', NAME = '#495057';
  const DARK = K.shade(color, 0.55), LIGHT = K.shade(color, 1.7), FILEC = color;

  const KEYS = ['apple', 'cherry', 'date', 'fig', 'lemon', 'lime', 'mango', 'melon', 'orange', 'plum'], LEMON = 4;
  // 文件：层、在这一层列表里的下标、最小键 / 最大键在 KEYS 里的位置、所在那一排的 z
  const FILES = {
    36: { level: 0, i: 0, s: 0, l: 7, z: -0.82 }, 39: { level: 0, i: 1, s: 1, l: 8, z: 1.19 },
    31: { level: 1, i: 0, s: 0, l: 2, z: 3.65 }, 32: { level: 1, i: 1, s: 3, l: 5, z: 3.65 }, 33: { level: 1, i: 2, s: 6, l: 9, z: 3.65 },
  };
  const IDS = Object.keys(FILES), L1 = [31, 32, 33], name = (id) => '0000' + id + '.ldb';

  // 尺寸
  const W = 19.1, D = 13.9, FT = 0.12;                              // 地板
  const P = 1.5, X0 = -6.1, HM = 0.7;                               // 相邻两个键的间距，apple 的 x，卡片比两端的键多出的边
  const kx = (k) => X0 + k * P, XL = kx(LEMON);
  const YL = [FT + 0.9, FT + 0.6, FT + 0.3], Y36 = FT + 0.15, YD = YL[0];   // 第 0 / 1 / 2 层台阶面，第 3–6 层那一级；桌面和第 0 层一样高
  const ZE = [-6.8, 2.12, 5.3, 6.16, 6.8], ZDESK = -2.4;            // 各级台阶的前后边；最高一级里桌面和第 0 层的分界
  const CD = 1.56, SH = 0.12, LANE = 0.39, LD = 0.72;               // 卡片深、厚；卡片分前后两道（后：文件号，前：键范围），每道深 LD
  const ZC = -5.92, ZR = -4.66, ZA = -3.29, ZF = -2.02;             // 桌面上：调用链、锁那一道、State 那一排；lemon 小旗
  const ZI = 2.51, ZV1 = 4.85, Z2 = 5.73, Z36 = 6.48;               // 第 1 层后面的下标道、前面的结果道；第 2 层；第 3–6 层
  const GX = -8.1, GW = 2.3, EX = 8.75, TX = 8.075, TW = 2.45;      // 层号牌的 x 和宽；第 1 层列表末尾（下标 3）的 x；tmp 托盘的 x 和宽
  const KW = 1.34, KE = KW / 2 + 0.1;                               // 键名那块字的宽；从键的位置到旁边牌子的距离
  const info = (id) => {
    const f = FILES[id], left = kx(f.s) - HM, right = kx(f.l) + HM, y = YL[f.level];
    return { left, right, cx: (left + right) / 2, w: right - left, y, top: y + SH, z: f.z, zh: f.z - LANE, zs: f.z + LANE };
  };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };   // 薄片不投影子，免得把旁边的字压暗
  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份；opacity < 1 = 半透明
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  // 虚线边：贴着一块板外沿的一圈短横段，原点在中心
  function dashed(w, d) {
    const g = new THREE.Group(), SEG = 0.3, GAP = 0.17, T = 0.07;
    const run = (len, alongX, fixed) => {
      const n = Math.max(1, Math.round((len + GAP) / (SEG + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + step * (i + 0.5), s = step - GAP;
        g.add(K.at(K.box(alongX ? s : T, 0.04, alongX ? T : s, INK, 0.02, { edges: false }), alongX ? c : fixed, 0, alongX ? fixed : c));
      }
    };
    run(w, true, -d / 2); run(w, true, d / 2); run(d, false, -w / 2); run(d, false, w / 2);
    return noShadow(g);
  }
  // 假设中的 / 不存在的东西：半透明 + 虚线边
  function ghost(lines, w, d, o = {}) {
    const h = o.h ?? 0.08, g = plate(lines, w, d, o.col || PAPER, { h, opacity: 0.5, ink: INK });
    g.add(K.at(dashed(w + 0.1, d + 0.1), 0, h - 0.03, 0));
    return g;
  }
  // "假设"横幅：不透明纸白底、虚线边，比别的牌子高一截
  function banner(text, w, d, h) {
    const g = plate(text, w, d, PAPER, { h, ink: INK });
    g.add(K.at(dashed(w + 0.12, d + 0.12), 0, h - 0.03, 0));
    return g;
  }
  // 变量名牌：深灰底白字。hot = 这一步刚挪到这里，底下垫一圈橙色套环
  function nameTag(lines, w, d, h = 0.12) {
    const hot = new THREE.Group();
    hot.add(noShadow(K.box(w + 0.22, h * 0.8, d + 0.22, CALL, 0.08)));
    hot.add(plate(lines, w, d, NAME, { h }));
    return { idle: plate(lines, w, d, NAME, { h }), hot };
  }
  // 同一个位置上的几块牌子，一次只显示一块
  const swap = (parent, variants, x, y, z) => {
    const g = put(parent, new THREE.Group(), x, y, z);
    for (const k of Object.keys(variants)) g.add(variants[k]);
    g.userData.show = (key) => { for (const k of Object.keys(variants)) variants[k].visible = k === String(key); };
    return g;
  };

  // ── 地板、桌面和四级台阶（第 0、1、2 层各一级，第 3–6 层是空的，合成一级）
  put(group, K.box(W, FT, D, K.shade(color, 1.85), 0.2), 0, 0, 0);
  put(group, K.box(W - 0.3, YD - FT, ZDESK - ZE[0], K.shade(color, 1.75), 0.03), 0, FT, (ZE[0] + ZDESK) / 2);
  [[YL[0], 1.45, ZDESK], [YL[1], 1.6, ZE[1]], [YL[2], 1.45, ZE[2]], [Y36, 1.6, ZE[3]]].forEach(([y, k, z0], i) =>
    put(group, K.box(W - 0.3, y - FT, ZE[i + 1] - z0, K.shade(color, k), 0.03), 0, FT, (z0 + ZE[i + 1]) / 2));

  // ── 调用链：一排牌子，上一行函数名、下一行它管什么；此刻正在执行的那一环是橙色。Version::Get 返回后，后面五环收掉，换成 UpdateStats
  const LINKS = [['db', 'DBImpl::Get', '一次读取', 2.3], ['get', 'Version::Get', '问文件清单', 2.5], ['feo', 'ForEachOverlapping', '挑文件、定顺序', 3.6],
    ['match', 'Match', '读一个文件', 2.1], ['tc', 'TableCache::Get', '表缓存：打开并查', 3.1], ['save', 'SaveValue', '核对读到的那条', 2.5]];
  const links = {}, linkX = {}, subG = put(group, new THREE.Group(), 0, 0, 0), updG = put(group, new THREE.Group(), 0, 0, 0);
  const mkLink = (parent, k, lines, w, cx) => {
    links[k] = swap(parent, { idle: plate(lines, w, CD, GREY), lit: plate(lines, w, CD, CALL) }, cx, YD, ZC);
    linkX[k] = cx;
  };
  const arrowHead = (parent, x) => {
    const g = new THREE.ConeGeometry(0.16, 0.3, 12);
    g.rotateZ(-Math.PI / 2);
    put(parent, noShadow(K.solid(g, DGREY, { edges: false })), x, YD + 0.16, ZC);
  };
  LINKS.reduce((x, [k, nm, cap, w], i) => {
    mkLink(i ? subG : group, k, [nm, cap], w, x + w / 2);
    if (i === 1) arrowHead(group, x - 0.225); else if (i) arrowHead(subG, x - 0.225);
    return x + w + 0.45;
  }, -9.3);
  mkLink(updG, 'upd', ['UpdateStats', '给白读的文件记账'], 2.9, linkX.get - 1.25 + 1.45);

  // ── 锁那一道（从左到右）：调用方线程、大锁、"清单已 Ref"、Match 的返回值 / file_to_compact_、"假设"横幅
  const PAWNX = -8.95, LKX = -8.05, LTX = -7.5, REFX = -1.85, RETX = 2.6, HBX = 7.2;
  const pawn = put(group, new THREE.Group(), PAWNX, YD, ZR);          // 调用方线程：站着 = 在跑
  pawn.add(K.cyl(0.3, 0.62, CALL, { rTop: 0.13, seg: 20 }));
  pawn.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 12), CALL, { edges: false }), 0, 0.79, 0));
  function padlock(col, open) {   // 平躺的挂锁：锁身 + 锁梁；开着的时候锁梁甩开
    const g = new THREE.Group(), tg = new THREE.TorusGeometry(0.17, 0.05, 8, 18, Math.PI);
    tg.rotateX(-Math.PI / 2);
    g.add(K.at(K.box(0.66, 0.18, 0.42, col, 0.08), 0, 0, 0.14));
    const sh = K.at(K.solid(tg, DGREY, { edges: false }), open ? 0.12 : 0, 0.09, open ? -0.2 : -0.07);
    if (open) sh.rotation.y = 0.55;
    g.add(sh);
    g.scale.setScalar(1.3);
    return noShadow(g);
  }
  const lockG = swap(group, { off: padlock('#adb5bd', true), held: padlock(CALL, false) }, LKX, YD, ZR);
  const lockTxt = swap(group, { off: K.at(plate('大锁：放开着', 2.6, LD, GREY), 1.3, 0, 0), held: K.at(plate('大锁：调用方线程拿着', 3.6, LD, GREY), 1.8, 0, 0) }, LTX, YD, ZR);
  const refPlate = put(group, plate('清单已 Ref：读完前不删', 3.9, 0.9, GREY), REFX, YD, ZR);
  const ret = swap(group, { keep: plate('返回 true：接着找', 4.4, LD, INK), stop: plate('返回 false：不再找', 4.4, LD, INK) }, RETX, YD, ZR);
  const ftc = put(group, plate('file_to_compact_ = nullptr', 4.6, LD, GREY), RETX, YD, ZR);
  const hypoDesk = put(group, banner('假设：第 0 层也没找到', 4.3, 0.9, 0.18), HBX, YD, ZR);
  const HLX = 6.55, hypoL1 = put(group, banner('假设：第 0 层也没找到', 5.4, 0.8, 0.2), HLX, YL[1], ZV1);

  // ── user_key（lemon）在键序里的位置：一条贴着台阶面走的深灰线，从第 0 层后沿的名牌一直通到第 1 层前沿
  const lineG = put(group, new THREE.Group(), 0, 0, 0);
  put(lineG, plate('user_key：lemon', 3.0, 0.66, NAME, { h: 0.14 }), XL, YL[0], ZF);
  put(lineG, noShadow(K.box(0.07, SH + 0.05, ZE[1] - ZF - 0.33, NAME, 0.01)), XL, YL[0], (ZF + 0.33 + ZE[1]) / 2);   // 从名牌前沿起，不穿过名牌上的字
  put(lineG, noShadow(K.box(0.07, SH + 0.05, ZE[2] - ZE[1], NAME, 0.01)), XL, YL[1], (ZE[1] + ZE[2]) / 2);
  put(lineG, noShadow(K.box(0.07, YL[0] + SH + 0.05 - YL[1], 0.04, NAME, 0.01)), XL, YL[1], ZE[1] + 0.02);

  // ── 文件卡片
  const hl = {}, rims = {}, idxG = [put(group, new THREE.Group(), 0, 0, 0), put(group, new THREE.Group(), 0, 0, 0)];
  for (const id of IDS) {
    const f = FILES[id], c = info(id);
    const rim = put(group, new THREE.Group(), c.cx, c.y, c.z);              // f：套住整张卡的一圈（平时中性灰，这一步刚指过来时橙色）+ 名牌 f
    const idle = K.box(c.w + 0.26, 0.07, CD + 0.26, DGREY, 0.1), hot = K.box(c.w + 0.3, 0.07, CD + 0.3, CALL, 0.1);
    rim.add(idle, hot);
    put(rim, plate('f', 0.66, LD, NAME, { h: 0.16 }), c.left + 3.06 - c.cx, SH, -LANE);
    rims[id] = { g: noShadow(rim), idle, hot };
    put(group, K.box(c.w, SH, CD, PAPER, 0.06), c.cx, c.y, c.z);
    put(group, plate(name(id), 2.6, LD, FILEC, { h: 0.14 }), c.left + 1.33, c.top, c.zh);
    put(idxG[f.level], K.silk('[' + f.i + ']', 0.8, LD - 0.04), c.left + 3.85, c.top + 0.012, c.zh);   // 在这一层列表里的下标，讲到循环 / 二分时才出现
    put(group, noShadow(K.box(c.w - 0.06, 0.03, LD, LIGHT, 0.05)), c.cx, c.top, c.zs);
    for (const [e, k] of [['s', f.s], ['l', f.l]]) {
      hl[id + e] = put(group, noShadow(K.box(KW + 0.04, 0.05, LD, CALL, 0.05)), kx(k), c.top, c.zs);   // 这一头这一步正在被比较时亮起的橙底
      hl[id + e].visible = false;
      put(group, K.silk(KEYS[k], KW, LD - 0.04), kx(k), c.top + 0.065, c.zs);
    }
  }
  // 第 1 层列表的末尾：下标 3，没有文件（半透明 + 虚线边）
  put(idxG[1], ghost([], 1.05, CD, { col: GREY, h: SH }), EX, YL[1], FILES[31].z);
  put(idxG[1], K.silk('[3]', 0.95, LD - 0.04), EX, YL[1] + SH + 0.012, FILES[31].z - LANE);
  put(idxG[1], K.silk('末尾', 0.95, LD - 0.04), EX, YL[1] + SH + 0.012, FILES[31].z + LANE);
  // 第 0 层两个文件的 allowed_seeks（讲到扣额度时才出现，靠卡片后道的右头），和读文件的结果（后道中间）
  const headAt = (id, from, w) => { const c = info(id); return [c.left + from + w / 2, c.top, c.zh]; };
  const tailAt = (id, w) => { const c = info(id); return [c.right - 0.05 - w / 2, c.top, c.zh]; };
  const A36 = tailAt(36, 3.9), A39 = [3.7, info(39).top, info(39).zh], readAt = (id) => headAt(id, 3.45, 3.5);
  const seeks36 = put(group, plate('allowed_seeks 100', 3.9, LD, GREY, { h: 0.1 }), ...A36);
  const backTag = new THREE.Group();
  backTag.add(noShadow(K.box(4.12, 0.08, LD + 0.22, CALL, 0.08)), plate('allowed_seeks 100', 3.9, LD, GREY, { h: 0.1 }));
  const seeks39 = swap(group, {
    dec: K.at(plate('allowed_seeks 100 → 99', 4.5, LD, CALL, { h: 0.1 }), -0.3, 0, 0), after: plate('allowed_seeks 99', 3.9, LD, GOLD, { h: 0.1 }),
    orig: plate('allowed_seeks 100', 3.9, LD, GREY, { h: 0.1 }), back: backTag,
  }, ...A39);
  const reads = {
    39: put(group, plate('读了：没有 lemon', 3.5, LD, GREY, { h: 0.1 }), ...readAt(39)),
    36: put(group, plate('找到：lemon = "4"', 3.5, LD, GOLD, { h: 0.1 }), ...readAt(36)),
    '36x': put(group, ghost('假设：也没有', 3.5, LD, { h: 0.1 }), ...readAt(36)),
  };

  // ── 比较结果牌（墨色，"A 对 B → 结论"，用完就收）。第 0 层的两头各一块，躺在键范围那一道上；第 1 层的放在卡片前面那一道
  const verd = {}, VW = 3.7;
  const stripAt = (id, e, w) => { const c = info(id), f = FILES[id]; return [e === 's' ? kx(f.s) + KE + w / 2 : kx(f.l) - KE - w / 2, c.top + 0.03, c.zs]; };
  const stripVerd = (id, e, text) => {
    const p = stripAt(id, e, VW);
    verd[id + e] = { g: put(group, plate(text, VW, LD, INK, { h: 0.09 }), ...p), hl: id + e, at: [p[0], p[1] + 0.1, p[2]] };
  };
  stripVerd(36, 's', 'lemon 对 apple → 不小于'); stripVerd(36, 'l', 'lemon 对 melon → 不大于');
  stripVerd(39, 's', 'lemon 对 cherry → 不小于'); stripVerd(39, 'l', 'lemon 对 orange → 不大于');
  const laneVerd = (key, text, w, x, h) => { verd[key] = { g: put(group, plate(text, w, LD, INK, { h: 0.2 }), x, YL[1], ZV1), hl: h, at: [x, YL[1] + 0.22, ZV1] }; };
  laneVerd('bs1', 'lime 对 lemon → 不小于', 4.4, kx(5), '32l');
  laneVerd('bs0', 'date 对 lemon → 小于', 4.2, kx(2), '31l');
  laneVerd('in1', 'lemon 对 fig → 不小于', 4.4, kx(3), '32s');
  const Q99 = [1.6, info(39).top + 0.03, info(39).zs];
  verd.q99 = { g: put(group, plate('99 对 0 → 还大于', 3.3, LD, INK, { h: 0.09 }), ...Q99), at: [Q99[0], Q99[1] + 0.1, Q99[2]] };

  // ── 层号牌（左边一列，中性）。第 1 层往下的循环变量 level 指到第 1 层时，那块牌子换成深灰名牌
  const G0Z = (FILES[36].z + FILES[39].z) / 2;
  put(group, plate(['第 0 层', '范围会重叠'], GW, CD, GREY), GX, YL[0], G0Z);
  const lvTag = nameTag(['level = 1', '不重叠 · 有序'], GW, CD, 0.08);
  const g1 = swap(group, { idle: plate(['第 1 层', '不重叠 · 有序'], GW, CD, GREY), lit: lvTag.idle, hot: lvTag.hot }, GX, YL[1], FILES[31].z);
  put(group, plate('第 2 层', GW, LD, GREY), GX, YL[2], Z2);
  put(group, plate('第 3–6 层：空', 3.6, 0.6, GREY), GX + 0.65, Y36, Z36);
  // 第 2 层：4 个文件，键范围用不到，不画
  [20, 21, 22, 23].forEach((n, i) => put(group, plate('0000' + n, 1.6, LD, FILEC, { h: 0.14 }), info(31).left + 0.8 + i * 1.65, YL[2], Z2));
  put(group, K.silk('4 个文件 · 键范围略', 5.0, LD), XL + 3.2, YL[2] + 0.012, Z2);

  // ── 指针变量：压在所指文件卡片上的深灰名牌；这一步刚挪过来时底下垫一圈橙色套环
  const LFW = 3.4, SKW = 2.4;
  const lfrTag = swap(group, nameTag('last_file_read', LFW, LD), 0, 0, 0);
  const seekTag = swap(group, nameTag('seek_file', SKW, LD), 0, 0, 0);
  // ── 二分的三个下标：贴在第 1 层卡片后沿的名牌（垫高到和文件号一样高，不被前面的卡片挡住）。
  //    一张卡后面三个位置，left / mid / right 从左到右各占一个，落在同一张卡上也不打架
  const ITW = 1.3;
  const bsTags = ['left', 'right', 'mid'].map((t) => swap(group, nameTag(t, ITW, LD, 0.3), 0, 0, 0));
  const BSSLOT = [0.72, 3.68, 2.2], idxX = (i, j) => (i >= L1.length ? EX : info(L1[i]).left + BSSLOT[j]);

  // ── State 的几个字段（桌面上深色底板的那一整排）。正在写的格子套一圈橙框
  const stateG = put(group, new THREE.Group(), 0, 0, 0), hotFrames = {};
  put(stateG, K.box(17.75, 0.05, CD + 0.16, DARK, 0.08), -0.5, YD, ZA);
  put(stateG, plate(['State', '这一整排'], 1.5, CD, DARK, { h: 0.06 }), -8.55, YD + 0.05, ZA);
  function cell(parent, key, caption, values, cx, w, y, z) {
    const vals = {};
    hotFrames[key] = put(parent, noShadow(K.box(w + 0.2, 0.09, CD + 0.2, CALL, 0.08)), cx, y - 0.05, z);
    const g = put(parent, new THREE.Group(), cx, y, z);
    g.add(K.box(w, 0.08, CD, PAPER, 0.05));
    put(g, K.silk(caption, w - 0.14, LD - 0.04), 0, 0.092, -LANE);
    for (const [k, t, c] of values) vals[k] = plate(t, w - 0.16, LD - 0.04, c, { h: 0.1 });
    noShadow(g);
    return { g: swap(g, vals, 0, 0.08, LANE), at: [cx, y + 0.2, z + LANE], cap: [cx, y + 0.1, z - LANE] };
  }
  const ptrVals = [['null', 'nullptr', GREY], ['39', name(39), FILEC], ['36', name(36), FILEC]], YC = YD + 0.05;
  const UKX = -6.6;
  cell(stateG, 'uk', 'user_key', [['v', 'lemon', GREY]], UKX, 2.3, YC, ZA).g.userData.show('v');
  const stateCell = cell(stateG, 'sstate', 'saver.state', [['nf', 'kNotFound', GREY], ['found', 'kFound', GOLD]], -3.75, 3.3, YC, ZA);
  const foundCell = cell(stateG, 'found', 'found', [['f', 'false', GREY], ['t', 'true', GOLD]], -0.9, 2.3, YC, ZA);
  const lfrCell = cell(stateG, 'lfr', 'last_file_read', ptrVals, 2.3, 3.9, YC, ZA);
  const seekCell = cell(stateG, 'seek', 'stats->seek_file', ptrVals.slice(0, 2), 6.3, 3.9, YC, ZA);

  // ── tmp 托盘：第 0 层右边前后两格，tmp[0] 对着 000036 那一排，tmp[1] 对着 000039 那一排
  const SLOTZ = [FILES[36].z, FILES[39].z], trayG = put(group, new THREE.Group(), 0, 0, 0), slotGhost = [];
  put(trayG, K.box(TW + 0.14, 0.05, SLOTZ[1] - SLOTZ[0] + CD + 0.16, DARK, 0.08), TX, YL[0], G0Z);
  SLOTZ.forEach((z, i) => {
    hotFrames['slot' + i] = put(trayG, noShadow(K.box(TW + 0.2, 0.09, CD + 0.2, CALL, 0.08)), TX, YL[0], z);
    put(trayG, K.box(TW, 0.08, CD, PAPER, 0.05), TX, YL[0] + 0.05, z);
    put(trayG, K.silk('tmp[' + i + ']', 1.3, LD - 0.04), TX - 0.5, YL[0] + 0.142, z - LANE);
    slotGhost[i] = put(trayG, ghost([], TW - 0.24, LD - 0.1, { col: GREY, h: 0.03 }), TX, YL[0] + 0.13, z + LANE);       // 空位，放进东西就收掉
  });
  noShadow(trayG);
  const chips = {};
  for (const id of [36, 39]) chips[id] = put(group, plate(name(id), TW - 0.16, LD - 0.04, FILEC, { h: 0.1 }), 0, 0, 0);
  const iTags = {};
  for (const k of [0, 1]) { const t = nameTag('i = ' + k, 0.95, LD - 0.06, 0.1); iTags[k] = t.idle; iTags[k + 'h'] = t.hot; }
  const iBadge = swap(group, iTags, 0, 0, 0);
  const chipAt = (k) => [TX, YL[0] + 0.13, SLOTZ[k] + LANE], iAt = (k) => [TX + 0.7, YL[0] + 0.13, SLOTZ[k] - LANE];

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   call 'db'|'get'|'feo'|'match'|'tc'|'save'|'upd'   调用链上亮哪一环      after 1   Version::Get 已返回：链上只剩 DBImpl::Get → UpdateStats
  //   lk 1              摆出调用方线程、大锁和"清单已 Ref"牌
//   lock 1            大锁被调用方线程拿着（缺省 = 放开着）      ln 1  显示 user_key 那条线      st 1  显示 State 那一排
  //   level 1           层号牌换成名牌 level = 1               f 文件号          一圈 + 名牌 f 套在哪个文件上
  //   cmp ['36s', …]    显示哪些比较结果牌（同时把被比的那个键垫上橙底）
  //   tmp [文件号, …]   托盘里依次放着谁（缺省 = 托盘还不存在）   ti 0|1   i 名牌在 tmp 的哪一格
  //   lfr / seek 文件号  last_file_read / seek_file 压在哪个文件上（缺省 = nullptr）
  //   sstate 1          saver.state = kFound              found 1           found = true
  //   read ['39', …]    哪些文件上显示读的结果（'36x' = 假设里的"也没有"）
  //   seeks 'dec'|'after'|'orig'|'back'   显示 allowed_seeks：正在扣 / 扣完了 / 没扣（假设里）/ 倒回 100（橙圈）     ftc 1   显示 file_to_compact_
  //   bs [left, right, mid]   二分的三个下标（可为 null）       ret 'keep'|'stop'   Match 的返回值
  //   idx0 / idx1 1     显示第 0 / 1 层卡片上的下标           hypo 1    挂上"假设"横幅
  //   hot ['lfr', 'seek', 'f', 'ib', 'lv', 'b0', 'b1', 'b2', 'sstate', 'found', 'slot0', 'slot1']   这一步正在写 / 刚挪过来的东西（橙色）
  const MOVERS = ['lf', 'sk', 'c36', 'c39', 'ib', 'b0', 'b1', 'b2'];
  function pose(s) {
    const n = {}, mv = (k, p) => { n[k + 's'] = p ? 1 : 0; [n[k + 'x'], n[k + 'y'], n[k + 'z']] = p || [0, 0, 0]; };
    const tmp = s.tmp || [], bs = s.bs || [], cmp = s.cmp || [], read = s.read || [];
    mv('lf', s.lfr && stripAt(s.lfr, 'l', LFW));
    mv('sk', s.seek && stripAt(s.seek, 's', SKW));
    for (const id of [36, 39]) { const k = tmp.indexOf(id); mv('c' + id, k >= 0 && chipAt(k)); }
    mv('ib', s.ti != null && iAt(s.ti));
    bsTags.forEach((t, j) => mv('b' + j, bs[j] != null && [idxX(bs[j], j), YL[1], ZI]));
    for (const id of IDS) n['f' + id] = String(s.f) === id ? 1 : 0;
    for (const k of Object.keys(verd)) n['v' + k] = cmp.includes(k) ? 1 : 0;
    for (const k of Object.keys(reads)) n['r' + k] = read.includes(k) ? 1 : 0;
    return { n, d: { lk: !!s.lk, call: s.call, after: !!s.after, lock: s.lock ? 'held' : 'off', ln: !!s.ln, st: !!s.st, level: s.level, tray: !!s.tmp, ti: s.ti,
      nTmp: tmp.length, lfr: s.lfr || 'null', seek: s.seek || 'null', sstate: s.sstate ? 'found' : 'nf', found: s.found ? 't' : 'f',
      ret: s.ret, seeks: s.seeks, ftc: !!s.ftc, idx0: !!s.idx0, idx1: !!s.idx1, hypo: !!s.hypo, hot: new Set(s.hot || []) } };
  }
  function apply({ n, d }) {
    const mvTo = (o, k) => { o.position.set(n[k + 'x'], n[k + 'y'], n[k + 'z']); vis(o, n[k + 's']); };
    const hotOr = (k) => (d.hot.has(k) ? 'hot' : 'idle');
    mvTo(lfrTag, 'lf'); mvTo(seekTag, 'sk'); mvTo(chips[36], 'c36'); mvTo(chips[39], 'c39'); mvTo(iBadge, 'ib');
    bsTags.forEach((t, j) => { mvTo(t, 'b' + j); t.userData.show(hotOr('b' + j)); });
    lfrTag.userData.show(hotOr('lfr')); seekTag.userData.show(hotOr('seek'));
    iBadge.userData.show(d.ti + (d.hot.has('ib') ? 'h' : ''));
    for (const id of IDS) { vis(rims[id].g, n['f' + id]); rims[id].hot.visible = d.hot.has('f'); rims[id].idle.visible = !d.hot.has('f'); }
    for (const k of Object.keys(verd)) { vis(verd[k].g, n['v' + k]); if (verd[k].hl) hl[verd[k].hl].visible = n['v' + k] > 0.5; }
    for (const k of Object.keys(reads)) vis(reads[k], n['r' + k]);
    for (const k of Object.keys(links)) links[k].userData.show(d.call === k ? 'lit' : 'idle');
    subG.visible = !d.after; updG.visible = d.after;
    pawn.visible = lockG.visible = lockTxt.visible = refPlate.visible = d.lk;
    lockG.userData.show(d.lock); lockTxt.userData.show(d.lock);
    ret.visible = !!d.ret; ret.userData.show(d.ret);
    ftc.visible = d.ftc; hypoDesk.visible = hypoL1.visible = d.hypo;
    slotGhost.forEach((g, i) => { g.visible = i >= d.nTmp; });
    lineG.visible = d.ln; stateG.visible = d.st; trayG.visible = d.tray; idxG[0].visible = d.idx0; idxG[1].visible = d.idx1;
    g1.userData.show(d.level === 1 ? (d.hot.has('lv') ? 'hot' : 'lit') : 'idle');
    lfrCell.g.userData.show(d.lfr); seekCell.g.userData.show(d.seek); stateCell.g.userData.show(d.sstate); foundCell.g.userData.show(d.found);
    for (const k of Object.keys(hotFrames)) hotFrames[k].visible = d.hot.has(k);
    seeks36.visible = !!d.seeks; seeks39.visible = !!d.seeks; seeks39.userData.show(d.seeks);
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

  // ── 小步骤。标注的锚点落在所说的东西的中心
  const up = (p, dy = 0.14) => [p[0], p[1] + dy, p[2]];
  const linkAt = (k) => [linkX[k], YD + 0.1, ZC], rowAt = (x) => [x, YD + 0.1, ZR], lockAt = [LKX, YD + 0.25, ZR + 0.1];
  const numAt = (id) => { const c = info(id); return [c.left + 1.33, c.top + 0.16, c.zh]; };
  const fAt = (id) => { const c = info(id); return [c.left + 3.06, c.top + 0.18, c.zh]; };
  const gaugeAt = (L) => [GX, YL[L] + 0.1, L ? FILES[31].z : G0Z], bsAt = (i, j) => [idxX(i, j), YL[1] + 0.32, ZI];
  const lfrAt = (id) => up(stripAt(id, 'l', LFW)), seekAt = (id) => up(stripAt(id, 's', SKW));
  // 镜头：桌面整块；第 0 层；000036 一张卡（带不带 tmp）；000039 和 tmp；tmp；调 Match 的那几步；回到 DBImpl::Get 之后；倒回去的值；第 1 层
  const V_DESK = [-9.5, -6.9, 9.5, -2.3], V_L0 = [-9.5, -2.5, 9.5, 2.2], V_36 = [-7.2, -1.9, 6, 0.2], V_36T = [-7.2, -1.9, 9.5, 0.2];
  const V_39T = [-5.7, -1.8, 9.5, 2.2], V_TMP = [-1.5, -2.5, 9.5, 2.2], V_MATCH = [-5.6, -6.9, 9.5, 2.2], V_LOCK = [-9.5, -6.9, 3.2, 2.2], V_AFTER = [-9.5, -6.9, 5.8, 2.2];
  const V_BACK = [-5.6, -5.2, 9.5, 2.2], V_L1 = [-9.5, 2.1, 9.5, 5.3];
  const LK = { lk: 1 }, B = { ...LK, ln: 1, st: 1 }, L0S = { ...B, call: 'feo' }, M = { ...B, tmp: [39, 36] };
  const M1 = { ...M, ti: 0, f: 39, lfr: 39 }, M2 = { ...M, ti: 1, f: 36, lfr: 39, seek: 39, read: ['39'] };
  const HIT = { ...M2, lfr: 36, read: ['39', '36'], sstate: 1 };
  const AFTER = { ...LK, ln: 1, after: 1, seek: 39, lock: 1 };
  const HY = { ...B, hypo: 1, tmp: [39, 36], lfr: 36, seek: 39, read: ['39', '36x'] };
  const HYPO = { ...HY, call: 'match', ti: 1, f: 36 }, H1 = { ...HY, call: 'feo', level: 1, idx1: 1 };
  const steps = [
    { title: '轮到文件清单',
      text: 'Get("lemon") 查过内存表（最新写入先放在内存里的一张有序表），没有；冻结的那张此刻不存在。于是 DBImpl::Get 来问文件清单（Version）：它记着磁盘上每一层有哪些表文件、各管哪一段键。表文件是磁盘上写好就不再修改的有序文件：内存表写满后刷下来的是它，后台整理合并出来的也是它。表文件一共分 7 层，画面上一级台阶一层。',
      code: ['db/db_impl.cc', 1147, 1153],
      state: { call: 'db' },
      notes: [
        { at: linkAt('get'), title: '调用链', text: '从左到右是谁调谁，每块牌子下一行写着它管什么。橙色的是此刻正在执行的那一环，之后每一步都看得到走到哪了。' },
        { at: numAt(39), title: '一张卡一个文件', text: '紫色块是文件号；下面一道两端的字是它的最小键和最大键，卡片横着占的一段就是它管的键范围。' },
      ] },
    { title: '放开大锁，先 Ref 清单', view: [-9.6, -6.9, 0.6, -4.0],
      text: '查内存表和查文件这一整段，大锁是放开的（1145 行），别的线程照样能写，后台照样能整理。那后台要是这期间把 000039 合并掉、删了呢？放锁之前，DBImpl::Get 先对当前这份清单做了 Ref（1138 行）。后台删旧文件时，只删不在任何一份还被引用的清单里的文件（db_impl.cc 234–258 行），所以这次读手里的清单和它列出的文件都还在，直到最后 1164 行 Unref。',
      code: ['db/db_impl.cc', 1133, 1145],
      state: { ...LK, call: 'db' },
      notes: [
        { at: lockAt, title: '大锁放开着', text: '橙色小人是调用方线程，就是发起这次 Get 的线程。挂锁是大锁 mutex_：灰色、锁梁打开 = 没人拿着。DBImpl::Get 进来时拿着它（1124 行），这里放开，到改统计数字那一步才拿回来。' },
        { at: rowAt(REFX), title: '清单被引用着', text: 'current->Ref() 让这份清单的引用数加 1。删旧文件的 RemoveObsoleteFiles 先用 AddLiveFiles 收齐所有还活着的清单里的文件号（version_set.cc 1149–1158 行），不在里面的表文件才删；清单的引用数降到 0 才销毁（version_set.cc 455–461 行）。' },
      ] },
    { title: '备好这次查找的 State', view: V_DESK,
      text: 'Version::Get 先备一个 State，把这次查找要随身带的东西放在一起：要找的键 lemon；saver 是交给读文件那一环的回执，读到了什么由它记，状态先填 kNotFound；found = false。还有两个记账用的指针，先都是空：记账是为了找出“读了却没找到”的白读文件，白读攒多了就把那个文件合并掉，调 Match 时会用到。',
      code: ['db/version_set.cc', 382, 395],
      state: { ...B, call: 'get' },
      notes: [
        { at: [-8.55, YD + 0.15, ZA], title: 'State 这一排', text: '深色底板上的五格都是这次查找要用的东西。Version::Get 一返回，State 就没了；只有 seek_file 记在 DBImpl::Get 的 stats 里，会留下来。' },
        { at: [UKX, YC + 0.14, ZA + LANE], title: '要找的键', text: 'user_key 是 lemon。另有一份 ikey：lemon 加上此刻最新的序号 103（序号是每条写入领到的先后编号），读文件和二分时用它。' },
        { at: [XL, YL[0] + 0.2, ZF], title: 'lemon 的位置', text: '从这块名牌往前的深灰线标出 lemon 在键序里的位置：它穿过哪张卡，lemon 就落在哪个文件的范围里。' },
      ] },
    { title: '第 0 层：先开一张空单子', view: V_L0,
      text: 'ForEachOverlapping 负责挑文件、定顺序，从第 0 层查起。第 0 层的文件是内存表直接刷下来的，一个文件里什么键都可能有，所以两个文件的范围叠在一起，要挨个看。往下各层由后台整理过，同一层的文件互不重叠。先开一张空单子 tmp，准备装“范围盖住 lemon”的文件。',
      code: ['db/version_set.cc', 285, 287],
      state: { ...L0S, tmp: [] },
      notes: [
        { at: gaugeAt(0), title: '为什么会重叠', text: 'apple … melon 和 cherry … orange 大半重合。同一个键可能两个文件里都有，新文件里的才算数。' },
        { at: [TX, YL[0] + 0.2, G0Z], title: '空的 tmp', text: 'tmp 里放的是指向文件记录的指针。第 0 层有 2 个文件，所以预留 2 格；虚线边的是还空着的位置。' },
      ] },
    { title: '000036：两头各比一次', view: V_36,
      text: 'f 是第 0 层列表里的第一个文件 000036：这一层在清单里按最小键排，apple 开头的在前。拿 lemon 和它的两头各比一次：不小于最小键 apple，不大于最大键 melon。两个都成立，lemon 落在它的范围里。这只说明“可能在里面”，到底有没有，要读了文件才知道。',
      code: ['db/version_set.cc', 288, 291],
      state: { ...L0S, tmp: [], idx0: 1, f: 36, cmp: ['36s', '36l'], hot: ['f'] },
      notes: [
        { at: verd['36s'].at, title: '比最小键', text: 'user_key ≥ smallest：lemon 排在 apple 后面。' },
        { at: verd['36l'].at, title: '比最大键', text: 'user_key ≤ largest：lemon 排在 melon 前面。' },
        { at: fAt(36), title: 'f：正在看的文件', text: '套住整张卡的一圈加深灰名牌 f，就是循环变量 f 指着的那条文件记录；这一圈是橙色，表示 f 这一步刚指过来。方括号里是它在这一层列表里的下标。' },
      ] },
    { title: '000036 记进 tmp', view: V_36T,
      text: '两头都成立，就把 f 这个指针追加到 tmp 末尾。tmp 现在有 1 项。记的只是指针，文件本身还一个字节都没读。',
      code: ['db/version_set.cc', 292, 292],
      state: { ...L0S, tmp: [36], idx0: 1, f: 36, hot: ['slot0'] },
      notes: [{ at: up(chipAt(0)), title: 'tmp[0] = 000036', text: '紫色块和卡片上的文件号是同一个东西：指向同一条文件记录。' }] },
    { title: '000039：照样比、照样记', view: V_39T,
      text: '下一个 f 是 000039，照此类推：lemon 不小于 cherry、不大于 orange，也落在范围里，追加到 tmp。第 0 层的 2 个文件都看过了，循环结束。tmp 里现在依次是 000036、000039，和清单里的顺序一样。',
      code: ['db/version_set.cc', 288, 292],
      state: { ...L0S, tmp: [36, 39], idx0: 1, f: 39, cmp: ['39s', '39l'], hot: ['slot1', 'f'] },
      notes: [
        { at: verd['39s'].at, title: '两头都成立', text: 'lemon 排在 cherry 后面、orange 前面。' },
        { at: up(chipAt(1)), title: 'tmp[1] = 000039', text: '挑出来 2 个。要是一个都没挑中，第 0 层就整层跳过。' },
      ] },
    { title: '排序：新的排前面', view: V_TMP,
      text: 'tmp 不空，按 NewestFirst 排序：文件号大的排前面。文件号是递增发的，号大就是后写出来的。同一个键如果两个文件里都有，新文件里的那条才是当前值，所以要先读新的：000039 换到 000036 前面。',
      code: ['db/version_set.cc', 295, 296],
      state: { ...L0S, tmp: [39, 36], hot: ['slot0', 'slot1'] },
      notes: [
        { at: up(chipAt(0)), title: '000039 换到前面', text: '39 比 36 大，是后写出来的文件。' },
        { at: up(chipAt(1)), title: 'NewestFirst', text: '比较函数只有一行：a->number > b->number（277–279 行）。' },
      ] },
    { title: '调 Match：先记账', view: V_MATCH,
      text: 'ForEachOverlapping 对 tmp[0] 调 Match。Match 负责读一个文件，它的返回值是“还要不要接着找”。它一进来先记账：记账是为了找出白读的文件（读了却没找到要的键）。先问：这次查找前面读过别的文件吗？last_file_read 是空，没有，seek_file 不动。然后把 last_file_read 指向眼前的 000039。',
      code: ['db/version_set.cc', 344, 352],
      state: { ...M1, call: 'match', hot: ['lfr', 'ib', 'f'] },
      notes: [
        { at: lfrAt(39), title: 'last_file_read', text: '这块深灰名牌压在 000039 上：这次查找读的第一个文件。底下的橙圈表示它这一步刚挪过来。上面那一排里同名的格子也填上了它。' },
        { at: up(iAt(0)), title: 'i = 0', text: '循环从 tmp[0] 开始，一个个交给 Match。Match 的参数也叫 f，套着 000039。' },
        { at: seekCell.at, title: '还不记', text: 'seek_file 要等“读了不止一个文件”才记，现在还是空。' },
      ] },
    { title: '读 000039：里面没有', view: V_MATCH,
      text: 'Match 把文件号交给表缓存（TableCache：缓存着已经打开的表文件）。000039 正好开着，直接用：按索引定位到一块数据读出来，这一块里没有 lemon，回执 saver 的状态没被改，还是 kNotFound。这一次白读了一块。怎么在文件里定位，在“表文件”那个零件里演。',
      code: ['db/version_set.cc', 354, 356],
      state: { ...M1, call: 'tc', read: ['39'] },
      notes: [
        { at: up(readAt(39)), title: '白读了一块', text: '范围盖住 lemon 只是“可能有”。真读了才知道没有。' },
        { at: stateCell.at, title: '状态没变', text: '正常情况下，SaveValue 在读到的键和 lemon 相同时才改它。' },
      ] },
    { title: '返回 true：还要接着找', view: V_MATCH,
      text: 'Match 看回执：还是 kNotFound，返回 true。这个返回值说的不是“找到没有”，而是“还要不要接着找”：true 是接着找，false 是到此为止。ForEachOverlapping 拿到 true，去取 tmp 里的下一个。',
      code: ['db/version_set.cc', 361, 363],
      state: { ...M1, call: 'match', read: ['39'], ret: 'keep' },
      notes: [
        { at: rowAt(RETX), title: 'Match 的返回值', text: 'true：这个文件里没有，接着找下一个。' },
      ] },
    { title: '再调 Match：记下白读的', view: V_MATCH,
      text: 'i = 1，对 000036 调 Match。这回开头的条件成立了：seek_file 还空着，而 last_file_read 不空。既然又来读第二个文件，上一个 000039 就是白读的，把它记进 stats->seek_file。白读了几个文件也只记第一个：记账的地方只有一格，条件又要求它还空着（344 行），所以一次读最多扣一个文件的额度，后面再白读的这次不扣。为什么选第一个，源码没有解释。',
      code: ['db/version_set.cc', 344, 349],
      state: { ...M2, call: 'match', hot: ['seek', 'f', 'ib'] },
      notes: [
        { at: seekAt(39), title: 'seek_file', text: '这块名牌也压到 000039 上：这次查找里第一个白读的文件。' },
        { at: fAt(36), title: 'f 换成 000036', text: 'Match 这次的参数是 tmp[1]。' },
        { at: up(iAt(1)), title: 'i = 1', text: 'tmp 的第二项。' },
      ] },
    { title: '上一个文件改记 000036', view: V_MATCH,
      text: '再把 last_file_read 改指 000036，层号记 0。两个指针现在各指一个文件：seek_file 留在 000039 不动，last_file_read 跟着当前文件走。',
      code: ['db/version_set.cc', 351, 352],
      state: { ...M2, call: 'match', lfr: 36, hot: ['lfr'] },
      notes: [{ at: lfrAt(36), title: '名牌挪过来', text: 'last_file_read = 000036。' }] },
    { title: '读 000036：找到了', view: V_MATCH,
      text: '再交给表缓存。000036 没开着，要现开（怎么开，在“表缓存”那个零件里演），然后读出一块数据，里面有 lemon，序号 60。读到的这一条交给 SaveValue 核对：键相同，类型是普通值，于是把回执 saver 的状态改成 kFound，值 "4" 拷给调用方。',
      code: ['db/version_set.cc', 268, 272],
      state: { ...HIT, call: 'save', hot: ['sstate'] },
      notes: [
        { at: up(readAt(36)), title: '读到了', text: 'lemon 在较旧的 000036 里，值 "4"。' },
        { at: stateCell.at, title: 'kFound', text: '如果读到的是删除标记，这里会是 kDeleted：查找同样到此为止，回答“没有”。' },
      ] },
    { title: '返回 false：到此为止', view: V_MATCH,
      text: 'Match 看到 kFound：found = true，返回 false，意思是不用再找了。ForEachOverlapping 一见 false 立刻返回（298–300 行），第 1 层到第 6 层都不看。Version::Get 凭 found 返回 OK。因为是从新往旧找的，先找到的这条就是最新的。',
      code: ['db/version_set.cc', 364, 366],
      state: { ...HIT, call: 'match', found: 1, ret: 'stop', hot: ['found'] },
      notes: [
        { at: foundCell.at, title: 'found = true', text: 'Version::Get 最后看它决定返回 OK 还是 NotFound。' },
        { at: rowAt(RETX), title: 'Match 的返回值', text: 'false：到此为止，后面的文件和层都不用看。' },
      ] },
    { title: '回来先拿回大锁', view: V_LOCK,
      text: 'Version::Get 返回了，State 和 tmp 随之销毁，调用链上后面几环也都收了。留下来的只有 DBImpl::Get 手里的 stats，里面记着 seek_file = 000039。DBImpl::Get 重新拿回大锁（1156 行）：接下来 UpdateStats 要改清单里的统计数字，它要求调用时拿着锁（db/version_set.h 80 行）。前面查文件的整段时间锁都是放开的。',
      code: ['db/db_impl.cc', 1156, 1159],
      state: { ...AFTER, call: 'db' },
      notes: [
        { at: lockAt, title: '拿回大锁', text: '挂锁合上、锁身涂成调用方线程的橙色：现在是这个线程拿着。' },
        { at: seekAt(39), title: '只剩这一笔', text: 'stats.seek_file 还指着 000039。' },
      ] },
    { title: '给 000039 扣一次额度', view: V_AFTER,
      text: 'UpdateStats 里的 f 就是 stats.seek_file：000039。把它的 allowed_seeks 减 1：100 → 99。allowed_seeks 是每个文件生来带的一份“还能被白读几次”的额度：文件每 16KB 给 1 次，不足 100 就给 100。这里假设 000039 是个小文件、还一次没被扣过。读到了东西的 000036 不扣。',
      code: ['db/version_set.cc', 403, 405],
      state: { ...AFTER, call: 'upd', f: 39, seeks: 'dec', hot: ['f'] },
      notes: [
        { at: up(A39), title: '100 → 99', text: '橙色：这一步正在改的数。' },
        { at: up(A36), title: '000036 不动', text: '它的额度还是 100。' },
        { at: linkAt('upd'), title: 'UpdateStats', text: 'DBImpl::Get 在 Version::Get 之后调的第二个函数。' },
      ] },
    { title: '没扣完，先不整理', view: V_AFTER,
      text: '再看额度用完没有：减到 0、而且还没有别的文件在排队，才把它记进 file_to_compact_ 并返回 true，让 DBImpl::Get 去安排后台整理。用意（650–662 行的注释）：白读一次就是多一次磁盘查找，注释估算它的代价约等于整理 40KB 数据，所以大约每 16KB 给一次额度，用完就安排整理。现在是 99，什么都不做。',
      code: ['db/version_set.cc', 406, 410],
      state: { ...AFTER, call: 'upd', f: 39, seeks: 'after', cmp: ['q99'], ftc: 1 },
      notes: [
        { at: verd.q99.at, title: '99 还大于 0', text: '条件不成立，UpdateStats 返回 false。' },
        { at: rowAt(RETX), title: '还是空', text: '额度减到 0、又没有别的文件在排队时，000039 会被记在这里，等后台线程来整理。' },
      ] },
    { title: '假设：倒回读 000036 那一刻',
      text: '以下是假设，不是这次读取真实发生的事：把时间倒回 Match 刚读 000036 的那一刻，假如它里面也没有 lemon。从这一步到最后都是假设：桌面上和第 1 层前沿各挂一条“假设”横幅，虚线边、半透明的牌子是只在假设里才有的东西。画面回到那一刻：State 和 tmp 又出现了，调用链回到 Match，大锁放开着。哪几个值倒回去了，下一步推近看。',
      code: ['db/version_set.cc', 354, 356],
      state: { ...HYPO, seeks: 'orig' },
      notes: [
        { at: up(rowAt(HBX), 0.1), title: '假设横幅', text: '挂着横幅的这一段都是假设。第 1 层前沿也有一条，推近到第 1 层时看得见。' },
        { at: up(readAt(36)), title: '假如这里也没有', text: '虚线边的半透明牌子只在假设里才有。真实情况是 000036 里有 lemon，查找在第 0 层就结束了。' },
      ] },
    { title: '假设：三个值倒回去', view: V_BACK,
      text: '推近看倒回去的三个值（橙圈）：saver.state 回到 kNotFound，found 回到 false，000039 的 allowed_seeks 回到 100（还没扣）。假如 000036 里也没有 lemon，回执的状态就一直是 kNotFound，Match 返回 true：接着找。可 tmp 里的两个文件都读过了，第 0 层这段循环走完（297–302 行），第 0 层没找到。',
      code: ['db/version_set.cc', 361, 363],
      state: { ...HYPO, seeks: 'back', ret: 'keep', hot: ['sstate', 'found'] },
      notes: [
        { at: stateCell.at, title: 'kNotFound', text: '真实那次在这里变成了 kFound；假设里一直没变。' },
        { at: foundCell.at, title: 'false', text: '真实那次是 true。' },
        { at: up(A39), title: 'allowed_seeks 100', text: '扣额度发生在 Version::Get 返回之后，倒回这一刻时还没扣。' },
      ] },
    { title: '假设：第 1 层用二分', view: V_L1,
      text: '于是往下一层走。第 1 层往下，同一层的文件互不重叠、按键排好，所以不用挨个看：FindFile 用二分找“最大键不小于 lemon 的第一个文件”。方括号里是文件在这一层列表里的下标，一共 3 个。left 从 0 起，right 从 3 起（3 是末尾，那里没有文件），答案夹在两者之间。这里要找的是第一个不小于的，所以后面写的是 right = mid；表文件那个零件里找的是最后一个小于的，写法相应不同。',
      code: ['db/version_set.cc', 87, 90],
      state: { ...H1, bs: [0, 3, null], hot: ['b0', 'b1', 'lv'] },
      notes: [
        { at: bsAt(0, 0), title: 'left = 0', text: '名牌贴在它所指的那个文件后面；底下的橙圈表示这一步刚设。' },
        { at: bsAt(3, 1), title: 'right = 3', text: '指着末尾。right 最后停在哪，答案就是哪。' },
        { at: gaugeAt(1), title: 'level = 1', text: '第 1 层往下那个循环的层号（305 行），此刻是 1。' },
      ] },
    { title: '假设：看中间那个', view: V_L1,
      text: 'left 小于 right，取中间：mid = (0 + 3) / 2 取整 = 1，是 000032。拿它的最大键 lime 和 lemon 比：lime 不小于 lemon。',
      code: ['db/version_set.cc', 91, 94],
      state: { ...H1, bs: [0, 3, 1], cmp: ['bs1'], hot: ['b2'] },
      notes: [
        { at: bsAt(1, 2), title: 'mid = 1', text: '这一轮要看的文件。' },
        { at: verd.bs1.at, title: '比的是最大键', text: '000032 的最大键 lime 对 lemon。' },
      ] },
    { title: '假设：right 收过来', view: V_L1,
      text: 'mid 的最大键不小于 lemon，说明答案就是 mid 或者在它左边，mid 右边的文件都不用看了：right = mid = 1。',
      code: ['db/version_set.cc', 98, 101],
      state: { ...H1, bs: [0, 1, 1], hot: ['b1'] },
      notes: [{ at: bsAt(1, 1), title: 'right = 1', text: '从末尾挪到了 000032。000033 被排除。' }] },
    { title: '假设：再折半一次', view: V_L1,
      text: '照样再来一轮：left = 0 仍小于 right = 1，mid = 0，是 000031，最大键 date 比 lemon 小，它和它左边的文件都不可能有 lemon，left = mid + 1 = 1（画面上 left 已经挪到 000032）。left 和 right 碰头，循环结束，返回 1（103–104 行）。3 个文件只比了 2 次。',
      code: ['db/version_set.cc', 91, 97],
      state: { ...H1, bs: [1, 1, 0], cmp: ['bs0'], hot: ['b0', 'b2'] },
      notes: [
        { at: bsAt(0, 2), title: 'mid = 0', text: '这一轮看的是 000031。' },
        { at: verd.bs0.at, title: 'date 小于 lemon', text: '000031 整个排在 lemon 前面。' },
        { at: bsAt(1, 0), title: 'left = 1', text: '和 right 落在同一个文件上，这就是返回值。' },
      ] },
    { title: '假设：再比一次最小键', view: V_L1,
      text: 'FindFile 返回 1，f 是 000032（fig … lime）。二分只保证它的最大键不小于 lemon，所以再比一次最小键：lemon 不小于 fig，确实落在它的范围里。要是 lemon 比最小键还小，说明它掉在这个文件前面的空当里（和左边那个文件之间，或者在整层最前面），这一层直接跳过。',
      code: ['db/version_set.cc', 310, 313],
      state: { ...H1, f: 32, cmp: ['in1'], hot: ['f'] },
      notes: [
        { at: verd.in1.at, title: '补比最小键', text: '第 0 层一个文件要比两头；这里最大键在二分里比过了，只补比最小键。' },
        { at: fAt(32), title: 'f = 000032', text: '这一层里可能有 lemon 的只有它。' },
      ] },
    { title: '假设：这一层只读它', view: V_L1,
      text: '落在范围里，就对 000032 调 Match 去读，和第 0 层读一个文件是同一个函数。读到了就返回 false 收工；还没有就返回 true，到第 2 层再二分一次，这样一层层往下，空的层直接跳过。所以第 1 层往下，每层最多读一个文件；第 0 层则是范围盖住的有几个就可能读几个。',
      code: ['db/version_set.cc', 315, 318],
      state: { ...H1, call: 'match', f: 32 },
      notes: [
        { at: linkAt('match'), title: '又到 Match', text: '调用链回到“读一个文件”这一环，参数是层号 1 和 000032。' },
        { at: fAt(32), title: '第 1 层只读它', text: '另外两个文件靠二分排除了，没有读。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.5,
    title: '读 lemon：去哪些文件里找',
    intro: '这是 Get("lemon") 的中间一段：内存表里没找到，DBImpl::Get 来问文件清单；清单挑出该读哪些文件、按什么顺序，读文件本身交给表缓存。横着的方向是键的顺序：一张卡片横着占的那一段就是这个文件管的键范围，卡片上的紫色块是文件号。数据：第 0 层有 000036（apple … melon）和 000039（cherry … orange），第 1 层有三个文件。最后几步是假设：第 0 层也没找到时怎么往下找。',
    steps, set,
  };
}
