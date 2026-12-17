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
