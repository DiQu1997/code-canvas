// 写队列 DBImpl::writers_ —— 比喻：一条单向排队通道，尽头一条黄线，黄线外是唯一的"队首位"；整块板朝出口削成箭头尖。
//
// 部件 → 源码（db/db_impl.cc，除非另注）
//   通道 + 地上的箭头   std::deque<Writer*> writers_（db_impl.h:186）；队尾进 push_back（1213），队首出 pop_front（1262）
//   金色黄线            while (!w.done && &w != writers_.front()) w.cv.Wait()（1214–1216）：不是队首就过不去
//   队首位（尖头垫）    writers_.front()：唯一醒着往下走的线程，引擎画的橙色小人站这里（1221 起）；队列非空时垫子是金色
//   一张箭头形小床      一个 Writer（43–52），跟着线程一起来（1207–1213）
//     床上躺着的橙色小人  睡在自己 cv 上的调用方线程（1215）；枕头 = Writer::cv（51）
//     床边的白色小包      Writer::batch（48）
//   "合并"托盘          tmp_batch_（db_impl.h:187）：BuildBatchGroup 把队首和后面几位的批次依次 Append 进去（1316–1322）
//   金色捆带            BuildBatchGroup 的返回值 write_batch（1226）：只有队首一个时就是它自己的批次（1285），不进托盘
//   通道边的金色长条    从队首到 last_writer 的范围（1298、1324）：这几位被一起写、之后一起出队叫醒（1260–1270）
//
// 没画的：Writer::sync / done 两个标志、合并上限（1 MB；队首批次不超过 128 KB 时是它的大小 + 128 KB，1293–1296）——这些写在图例里。
// 简化：源码是把批次内容抄进 tmp_batch_，原批次还在各自的 Writer 里；这里画成小包挪进托盘。
//
// 状态 { waiting: 0..4, grouped: 0..4 }
//   waiting  队列里有几个 Writer（含队首）。队首只有一个小包（人是引擎的小人），其余每位是一张床 + 睡着的人 + 小包
//   grouped  从队首数起有几位的批次已并成一个大批次：这几位的小包叠进"合并"托盘并捆上金带，通道边亮起同样长的金条
export const demo = [
  { waiting: 0, grouped: 0 },
  { waiting: 3, grouped: 0 },
  { waiting: 3, grouped: 3 },
  { waiting: 4, grouped: 2 },
];

const PAPER = '#fffaf0', GOLD = '#e0b34a', METAL = '#ced4da';
const BASE = 0.14;                    // 底板厚
const LANE_Z = -0.46;                 // 通道中线
const SLOT_X = [0.45, -0.55, -1.55];  // 第 2、3、4 位的床（第 1 位是队首位）
const STOP_X = 1.0;                   // 黄线
const HEAD = [1.5, 0];                // 队首位
const HEAD_SILK_Z = 0.245;            // “队首”两个字印在垫子靠前的一条上，小人站在它后面
const HEAD_PACK = [1.42, BASE, 0.64]; // 队首自己的批次放在脚边
const TRAY = [0.7, 0.5], TRAY_D = 0.62; // tmp_batch_ 托盘
const BODY = [-0.1, 0.05, -0.2], BODY_H = 0.15; // 床上平躺的身子（床自己的坐标）
const PACK_H = 0.09;

export default function writequeue(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group(), g = new T.Group();
  g.scale.set(w / 4.2, 1, d / 1.8); // 按 4.2 × 1.8 设计，脚印变了就整体拉伸
  group.add(g);
  const add = (o, x, y, z) => { g.add(K.at(o, x, y, z)); return o; };
  const prism = (pts, h, c, opt) => { // 平面多边形（x, z）挤出成薄板
    const s = new T.Shape();
    pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
    const geo = new T.ExtrudeGeometry(s, { depth: h, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    return K.solid(geo, c, opt);
  };
  const dark = K.shade(color, 0.6), light = K.shade(color, 1.5), padOff = K.shade(color, 1.25);

  // 底板：出口那头削成箭头尖
  add(prism([[-2.1, -0.9], [1.55, -0.9], [2.1, -0.3], [2.1, 0.3], [1.55, 0.9], [-2.1, 0.9]], BASE, color), 0, 0, 0);
  // 通道：深色地面、后挡边、指向队首的箭头
  add(K.box(3.0, 0.02, 0.84, dark, 0.05), -0.55, BASE, LANE_Z);
  add(K.box(3.0, 0.1, 0.05, K.shade(color, 0.8), 0.02), -0.55, BASE, -0.872);
  for (let x = -1.85; x < 0.8; x += 0.5) {
    add(prism([[-0.13, -0.2], [-0.01, -0.2], [0.13, 0], [-0.01, 0.2], [-0.13, 0.2], [0.01, 0]], 0.012, K.shade(color, 1.25),
      { edges: false }), x, BASE + 0.02, LANE_Z);
  }
  // 黄线和队首位
  add(K.box(0.09, 0.035, 0.84, GOLD, 0.02), STOP_X, BASE, LANE_Z);
  const pad = add(prism([[1.08, -0.82], [1.52, -0.82], [2.02, -0.28], [2.02, 0.28], [1.87, 0.46], [1.08, 0.46]], 0.04, padOff), 0, BASE, 0);
  add(K.silk('队首', 0.8, 0.42, { ink: K.INK }), HEAD[0], BASE + 0.052, HEAD_SILK_Z);
  const top = BASE + 0.04;
  // tmp_batch_ 托盘
  add(K.box(0.7, 0.05, TRAY_D, METAL, 0.06), TRAY[0], BASE, TRAY[1]);
  add(K.box(0.58, 0.012, TRAY_D - 0.12, dark, 0.04), TRAY[0], BASE + 0.05, TRAY[1]);
  const trayName = add(K.silk('合并', 0.54, 0.42, { ink: PAPER }), TRAY[0], BASE + 0.074, TRAY[1]);
  const trayTop = BASE + 0.062;
  // 名字
  add(K.silk(label, 2.3, 0.85, { sub, ink: K.inkOn(color) }), -0.88, BASE + 0.012, 0.46);

  // ---- 会变的东西：每个都有一组当前值 cur 和目标值 to，set 时从 cur 走到 to ----
  const movers = [];
  // 默认的 mover：值是 [x, y, z, 大小]，大小 0 = 不在
  const mover = (obj, put) => {
    const m = { obj, cur: null, to: null, pop: !put, put: put || ((v) => {
      obj.position.set(v[0], v[1], v[2]);
      obj.scale.setScalar(Math.max(v[3], 0.001));
      obj.visible = v[3] > 0.01;
    }) };
    g.add(obj);
    movers.push(m);
    return m;
  };

  // 第 2–4 位：床 + 枕头 + 睡着的线程
  const beds = SLOT_X.map(() => {
    const bed = new T.Group();
    bed.add(prism([[-0.43, -0.39], [0.27, -0.39], [0.43, 0], [0.27, 0.39], [-0.43, 0.39], [-0.27, 0]], 0.05, light)); // 箭头形，尖朝队首
    bed.add(K.at(K.box(0.22, 0.05, 0.26, PAPER, 0.05), 0.19, 0.05, -0.2)); // 枕头 = cv
    // 睡着的线程：平躺的身子 + 枕在枕头上的头，头朝队首
    bed.add(K.at(K.box(0.46, BODY_H, 0.26, threads.caller, 0.11, { edges: false }), ...BODY));
    bed.add(K.at(K.solid(new T.SphereGeometry(0.125, 20, 14), threads.caller, { edges: false }), 0.2, 0.21, -0.2));
    return mover(bed);
  });
  // 四个批次小包（第 0 个是队首的）
  const packs = [0, 1, 2, 3].map(() => mover(K.box(0.34, PACK_H - 0.005, 0.24, PAPER, 0.03)));
  const BED_Y = BASE + 0.02;
  const packHome = (i) => (i === 0 ? HEAD_PACK : [SLOT_X[i - 1], BED_Y + 0.05, LANE_Z + 0.22]);
  // 捆带：值是 [x, y, z, 大小, 高]
  const strapMesh = K.box(0.1, 1, 0.275, GOLD, 0.02);
  const strap = mover(strapMesh);
  strap.put = (v) => {
    strapMesh.position.set(v[0], v[1], v[2]);
    strapMesh.scale.set(Math.max(v[3], 0.001), Math.max(v[4], 0.001), Math.max(v[3], 0.001));
    strapMesh.visible = v[3] > 0.01;
  };
  // 通道边的金条：从黄线往队尾伸，值是 [长度]
  const barMesh = K.box(1, 0.06, 0.06, GOLD, 0.02);
  barMesh.position.set(STOP_X + 0.045, BASE, -0.03);
  const bar = mover(barMesh, (v) => {
    barMesh.scale.x = Math.max(v[0], 0.001);
    barMesh.position.x = STOP_X + 0.045 - v[0] / 2;
    barMesh.visible = v[0] > 0.01;
  });

  let gen = 0;
  function set(state = {}, animate) {
    const waiting = Math.max(0, Math.min(4, Math.round(state.waiting ?? 0)));
    const grouped = Math.max(0, Math.min(waiting, Math.round(state.grouped ?? 0)));
    const merged = grouped >= 2; // 两位以上才会换用 tmp_batch_
    K.paint(pad, waiting > 0 ? GOLD : padOff);
    trayName.visible = !merged; // 托盘里叠了小包就不留字，免得从包底下露出半截
    beds.forEach((m, i) => { m.to = [SLOT_X[i], BED_Y, LANE_Z, i + 1 < waiting ? 1 : 0]; });
    packs.forEach((m, i) => {
      const p = merged && i < grouped ? [TRAY[0], trayTop + i * PACK_H, TRAY[1]] : packHome(i);
      m.to = [p[0], p[1], p[2], i < waiting ? 1 : 0];
    });
    strap.to = merged ? [TRAY[0], trayTop, TRAY[1], 1, grouped * PACK_H + 0.012]
      : [HEAD_PACK[0], HEAD_PACK[1], HEAD_PACK[2], grouped ? 1 : 0, PACK_H + 0.012];
    bar.to = [merged ? STOP_X + 0.045 - (SLOT_X[grouped - 2] - 0.45) : 0];

    const me = ++gen;
    const from = movers.map((m) => {
      if (!m.cur) return m.to;
      // 原来不在的东西就地冒出来，不从老位置飞过来
      return m.pop && m.cur[3] < 0.01 ? m.to.map((v, j) => (j === 3 ? 0 : v)) : m.cur.slice();
    });
    const step = (k) => {
      if (me !== gen) return; // 被更新的 set 顶掉了
      movers.forEach((m, i) => {
        m.cur = m.to.map((v, j) => from[i][j] + (v - from[i][j]) * k);
        m.put(m.cur);
      });
    };
    if (animate) K.tween(480, step); else step(1);
  }
  set({}, false);

  // 图例的点用设计坐标算，再按脚印拉伸
  const at = (x, y, z) => [x * w / 4.2, y, z * d / 1.8];
  const legend = [
    { at: at(STOP_X, BASE + 0.035, LANE_Z + 0.25), title: '只放行队首',
      text: '不是队首的线程在这里等：睡在自己的条件变量上，直到被叫醒。', ref: ['db/db_impl.cc', 1214, 1216] },
    { at: at(SLOT_X[0] + BODY[0], BED_Y + BODY[1] + BODY_H, LANE_Z + BODY[2]), title: '每个线程一份',
      text: '每个排队的线程带着一份：批次、要不要落盘、完成了没、一个条件变量。', ref: ['db/db_impl.cc', 47, 51] },
    { at: at(TRAY[0], BASE + 0.05, TRAY[1] + TRAY_D / 2 - 0.03), title: '并成一个大批次',
      text: '队首把后面的批次并进来，上限 1MB；自己很小时只到自身加 128KB。', ref: ['db/db_impl.cc', 1293, 1296] },
    { at: at(HEAD[0] + 0.4, top, 0.1), title: '写完叫醒大家', // 垫子的尖头上，小人站上来也挡不住
      text: '队首替大家写完，把被带上的标成完成并叫醒，再叫醒新队首。', ref: ['db/db_impl.cc', 1260, 1274] },
  ];

  return { group, top, stand: [HEAD[0] * w / 4.2, HEAD[1] * d / 1.8], set, legend };
}
