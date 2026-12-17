// TableCache：一座斜面卡带架。每条槽里躺着的卡带 = 一个已经打开的表文件（TableAndFile）。
//
// 部件 → 源码
//   斜面架子 + 6 条槽                 cache_ = NewLRUCache(entries)              db/table_cache.cc:37
//       真实容量 = max_open_files − 10 = 990，这里只画 6 条                      db/db_impl.cc:121-124, include/leveldb/options.h:88
//   一张卡带                          TableAndFile { file, table }               db/table_cache.cc:14-17
//     顶端的灰色提手                  RandomAccessFile* file（占着一个打开的文件） db/table_cache.cc:52
//     正面最下面的深色条              Table 里读进内存的 index_block              table/table.cc:55-71（Table::Open）
//     正面上面 4 条浅色条             表文件里的数据块：内容还在磁盘上，用到时才经 file 去读（条数只是示意）
//   空槽（整条深色的）                缓存里没有这个文件，要用得先打开再 Insert    db/table_cache.cc:48-73
//   卡带躺在槽底                      在 lru_ 链表上：没人用，按"多久没用"排队     util/cache.cc:187-190
//   卡带被往上抽出一截、发亮          Lookup → Ref，挪到 in_use_ 链表，有人正拿着用 util/cache.cc:219-225, 254-261
//   架子前的箭头条，指向"先淘汰"      lru_.next 是最久没用的，满了从这头删        util/cache.cc:295-301
//
// 状态 { open: 0..6, hit: -1 | 0..5 }，默认 { open: 3, hit: -1 }
//   open  从"先淘汰"那一头起有几张卡带
//   hit   这次读命中第几张：它沿槽往上抽出一截、变亮、提手变金色；-1 = 没人在用
export const demo = [
  { open: 0, hit: -1 },
  { open: 3, hit: -1 },
  { open: 3, hit: 1 },
  { open: 6, hit: -1 },
];

const N = 6;
const PAPER = '#fffaf0', GOLD = '#e0b34a', STEEL = '#868e96';

export default function tablecache(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const dark = K.shade(color, 0.6), pale = K.shade(color, 1.55), pit = K.shade(color, 0.22);
  const BASE = 0.14;
  group.add(K.box(w, BASE, d, color, 0.14));

  // 斜面架子：靠后放（它最高）。侧面是三角形，斜面朝前上方 45°，正对默认视角
  const rw = w - 0.16, pitch = (rw - 0.05) / N;
  const zb = -d / 2 + 0.04, RUN = 0.84, zf = zb + RUN, LIP = 0.05, SLOPE = RUN * Math.SQRT2;
  {
    const s = new T.Shape();
    s.moveTo(0, 0); s.lineTo(0, LIP); s.lineTo(RUN, LIP + RUN); s.lineTo(RUN, 0); s.closePath();
    const geo = new T.ExtrudeGeometry(s, { depth: rw, bevelEnabled: false });
    geo.rotateY(Math.PI / 2); // 截面的横轴 → -z，拉伸方向 → +x
    group.add(K.at(K.solid(geo, dark), -rw / 2, BASE, zf));
  }
  // 斜面上的东西都放进这个组：组内 y 沿斜面向上，z 垂直斜面向外
  const ramp = new T.Group();
  ramp.position.set(0, BASE + LIP, zf);
  ramp.rotation.x = -Math.PI / 4;
  group.add(ramp);
  for (let i = 0; i <= N; i++) { // 槽与槽之间的棱
    ramp.add(K.at(K.box(0.05, SLOPE, 0.06, dark, 0.01), -rw / 2 + 0.025 + i * pitch, 0, 0.03));
  }

  const L = 0.8, S0 = 0.05, PULL = 0.26; // 卡带长度、槽底留边、命中时抽出多少
  const cards = [];
  for (let i = 0; i < N; i++) {
    const x = -rw / 2 + 0.025 + (i + 0.5) * pitch;
    ramp.add(K.at(K.box(pitch - 0.05, SLOPE - 0.04, 0.012, pit, 0.02, { edges: false }), x, 0.02, 0.006)); // 槽
    const g = new T.Group();
    const body = K.at(K.box(0.4, L, 0.1, pale, 0.03), 0, 0, 0.05);
    const blocks = [0.225, 0.365, 0.505, 0.645].map((y) => K.at(K.box(0.3, 0.11, 0.016, color, 0.004, { edges: false }), 0, y, 0.106));
    const index = K.at(K.box(0.3, 0.14, 0.016, K.shade(color, 0.42), 0.004, { edges: false }), 0, 0.05, 0.106);
    const grip = K.at(K.box(0.4, 0.07, 0.13, STEEL, 0.03), 0, L - 0.01, 0.055);
    g.add(body, ...blocks, index, grip);
    ramp.add(K.at(g, x, S0, 0.012));
    cards.push({ g, body, grip, s: 0, pull: 0 });
  }

  // 淘汰方向：架子前一条平躺的箭头，从"新来的"一头指向"最久没用"的一头
  {
    const x0 = -rw / 2, x1 = rw / 2, s = new T.Shape();
    s.moveTo(x1, -0.16); s.lineTo(x0 + 0.3, -0.16); s.lineTo(x0 + 0.3, -0.2); s.lineTo(x0, 0);
    s.lineTo(x0 + 0.3, 0.2); s.lineTo(x0 + 0.3, 0.16); s.lineTo(x1, 0.16); s.closePath();
    const geo = new T.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const az = zf + 0.22;
    group.add(K.at(K.solid(geo, dark), 0, BASE, az));
    group.add(K.at(K.silk('先淘汰', 0.85, 0.32, { ink: PAPER }), x0 + 0.78, BASE + 0.062, az));
    group.add(K.at(K.silk('容量 990', 0.95, 0.32, { ink: PAPER }), x1 - 0.56, BASE + 0.062, az));
  }

  if (label) {
    group.add(K.at(K.silk(label, 1.9, 0.86, { sub, ink: K.inkOn(color) }), 0.5, BASE + 0.012, d / 2 - 0.45));
  }

  const place = (c) => {
    c.g.visible = c.s > 0.02;
    c.g.scale.setScalar(Math.max(c.s, 0.02));
    c.g.position.y = S0 + c.pull * PULL;
  };
  cards.forEach(place);

  let seq = 0;
  function set(state, animate) {
    const st = state || {};
    const open = Math.max(0, Math.min(N, Math.round(st.open ?? 3)));
    const hit = st.hit >= 0 && st.hit < open ? Math.round(st.hit) : -1;
    const gen = ++seq;
    const from = cards.map((c) => ({ s: c.s, pull: c.pull }));
    cards.forEach((c, i) => {
      const on = i === hit;
      K.paint(c.body, on ? PAPER : pale);
      c.body.material.emissive.set(on ? PAPER : '#000000');
      c.body.material.emissiveIntensity = on ? 0.4 : 0;
      K.paint(c.grip, on ? GOLD : STEEL);
    });
    const step = (k) => {
      if (gen !== seq) return; // 被更新的一次 set 取代了
      cards.forEach((c, i) => {
        c.s = from[i].s + ((i < open ? 1 : 0) - from[i].s) * k;
        c.pull = from[i].pull + ((i === hit ? 1 : 0) - from[i].pull) * k;
        place(c);
      });
    };
    if (animate) K.tween(450, step); else step(1);
  }
  set({}, false);

  return { group, top: BASE, stand: [-1.15, d / 2 - 0.3], set };
}
