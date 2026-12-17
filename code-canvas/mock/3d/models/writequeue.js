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

// ───────────────────────── 进入内部：三个线程同时写，为什么磁盘只写一次 ─────────────────────────
// 部件 → 源码（db/db_impl.cc，除非另注）
//   后排的垫子 + 橙色小人   一个调用方线程。站在垫子上 = 在跑；躺在自己 Writer 的 cv 那一格上 = 睡在 w.cv.Wait() 里（1215）；
//                          在 cv 上立起来 = 被 Signal 叫醒了、还在等锁。线程来了才有垫子
//   垫子前面那张卡片        这个线程栈上的 Writer w（1207–1210）。从后往前五格：cv、done、sync、batch、status（43–52，
//                          画的顺序和结构体里相反，为了让睡着的人躺在最后排、不挡字）
//   长轨 writers_          std::deque<Writer*>（db_impl.h:186），名字印在轨道左端。一格存一个地址，短箭头指回那张 Writer；
//                          弹出后那一格空掉、"队首"往右挪——双端队列在内存里就是这样，剩下的元素不搬家
//   灰白色的锁             mutex_（db_impl.h:174）。放在谁的垫子上 = 此刻谁拿着；回到左后角的底座 = 没人拿
//   轨道前面的舌片          指针变量：队首 front()（深灰）、first / last_writer（金）、BuildBatchGroup 里的 w 和收尾循环里的
//                          ready（浅橙，带套环，套在它指的那一格上）
//   金片 result            先夹在 A 的 batch 格右端（1285）；挪到 tmp_batch_ 名牌后面 = 换成了临时批次（1318），
//                          回到 Write 后同一个指针叫 write_batch（1226）
//   轨道左前方的横条        数值变量，赋值的那一步才出现，用完就收：size（1288、1309）、max_size（1293–1296）、
//                          last_sequence（1223、1228）、全库最后序号（versions_，1223 读、1257 存）。旧值变灰并划掉
//   前排长托盘              tmp_batch_（db_impl.h:187）：12 字节的头（序号 8 + 条数 4，write_batch.cc:26–27）+ 追加进来的记录；
//                          第一次用到（1318）才出现
//   右前角两个去处          日志 000041.log（1236）和内存表 mem_（1245）：只画去向，细节在别的零件里演
//   墨色长条                这一步的一次比较结果，下一步就收
//
// 字节数都是真的：Put 的批次 = 12 字节头 + 类型 1 + 键长 1 + 键 + 值长 1 + 值（write_batch.cc:98–103），
//   kiwi=7 是 20、fig=3 是 19、lime=9 是 20；Append 不抄来源的头（write_batch.cc:144–148），所以合并后是 12 + 8 + 7 + 8 = 35；
//   日志里每条记录前有 7 字节的头（log_format.h），所以是 42。
//
// 颜色：浅橙 = 这一步正在读或写的东西；金 = 已经记下、之后不再动的；墨色条 = 比较结果；饱和的橙色只给线程小人。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const HOT = K.shade(CALL, 1.6), cardC = K.shade(color, 1.45), darkC = K.shade(color, 0.6), floorC = K.shade(color, 1.8);
  const padC = K.shade(color, 1.2), bedC = K.shade(color, 1.15);

  // ── 尺寸
  const W = 19.6, D = 11.4, FT = 0.12;
  const LANE = { P: { x: -6.1, w: 2.2 }, A: { x: -2.9, w: 3.0 }, B: { x: 1.2, w: 3.0 }, C: { x: 4.9, w: 3.0 } };
  const IDS = ['P', 'A', 'B', 'C'], ABC = ['A', 'B', 'C'];
  const XL = -8.5, LW = 2.3;                                  // 最左一列：后面是锁的底座，轨道上是 writers_ 的名字，前面是托盘的名牌
  const ZPAD = -4.85, ZPP = -3.0, PADD = 0.9, PT = FT + 0.08; // 线程垫子：后排的 z、前一个线程那块的 z、深、顶面
  const CW = 3.0, ZC0 = -4.2, CT = FT + 0.1, RT = CT + 0.06;  // Writer 卡片：宽、后沿、底板顶面、格子顶面
  const ROWS = [['cv', 0.62], ['done', 0.62], ['sync', 0.62], ['batch', 1.1], ['status', 0.62]];
  const ROWZ = {};
  const CDEP = ROWS.reduce((z, [k, d]) => { ROWZ[k] = ZC0 + z + d / 2; return z + d; }, 0), ZCM = ZC0 + CDEP / 2;
  const ZPC = ZC0 + CDEP - 0.75;                              // 前一个 Writer 那块牌子的中心
  const ZR = 0.25, RD = 0.8, RAILT = FT + 0.12, CELLT = RAILT + 0.08;   // writers_ 轨道
  const ZT0 = ZR + RD / 2, TL = 2.0, TWD = 0.64;              // 舌片：起点、长、宽
  const SLOT = { front: -1.08, first: -0.36, last: 0.36, iter: 1.08, ready: 1.08 };
  const VX = -7.35, VW = 4.6, VROW = [ZT0 + 0.55, ZT0 + 1.25];  // 数值变量的横条：中心、宽、两排的 z
  const ZVD = 3.3;                                            // 比较结果那一排
  const ZTRAY = 4.75, TRD = 1.5, TRT = FT + 0.1, ZRES = 3.6;  // tmp_batch_ 托盘；result 金片在名牌后面
  const TX0 = -7.25, TX1 = 4.0;                               // 托盘底板的左右沿
  const XE = 8.15, EW = 3.2, ZLOG = 1.5, ZMEM = 4.3;          // 两个去处（各自底板的中心）
  const HOME = [XL + 0.6, PT, ZPAD];                          // 锁没人拿时放的地方

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 一块印着字的平板，原点在底面中心；lines 多于一行时各占一等份。返回 { g, box }
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.06, ink = o.ink || K.inkOn(col), box = K.box(w, h, d, col, o.r ?? 0.05);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(box);
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return { g: noShadow(g), box };
  }
  // 同一块板上换字：texts 里的每一句各印一份，show(i) 只留第 i 句。lead 是上面一行不变的字（可省）
  function vplate(texts, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.06, ink = o.ink || K.inkOn(col), box = K.box(w, h, d, col, o.r ?? 0.05);
    g.add(box);
    const half = (d - 0.06) / 2;
    if (o.lead) g.add(K.at(K.silk(o.lead, w - 0.1, half, { ink }), 0, h + 0.012, -half / 2));
    const silks = texts.map((t) => put(g, o.lead ? K.silk(t, w - 0.1, half, { ink }) : K.silk(t, w - 0.1, d - 0.06, { ink }), 0, h + 0.012, o.lead ? half / 2 : 0));
    const show = (i) => silks.forEach((s, j) => { s.visible = j === i; });
    show(0);
    return { g: noShadow(g), box, show };
  }
  // 舌片：趴在轨道前面的地上，印着变量名；belt 1 / 2 = 再加一圈套在那一格上的套环（2 更大一圈，两个变量同指一格时不重合）
  function tongue(text, col, off, belt) {
    const g = new THREE.Group(), z0 = belt ? 0.1 * belt : 0, len = TL - z0;
    if (belt) {   // 套环是一圈框，中间露出那一格
      const w = CW + 0.2 * belt, d = RD + 0.2 * belt, h = RAILT - FT + (belt === 1 ? 0.06 : -0.02), t = 0.11;
      for (const sx of [-1, 1]) g.add(K.at(K.box(t, h, d, col, 0.03), -off + sx * (w - t) / 2, 0, -RD / 2));
      for (const sz of [-1, 1]) g.add(K.at(K.box(w, h, t, col, 0.03), -off, 0, -RD / 2 + sz * (d - t) / 2));
    }
    g.add(K.at(K.box(TWD, 0.07, len, col, 0.05), 0, 0, z0 + len / 2));
    g.add(K.at(K.silk(text, TWD - 0.04, len - 0.1, { rot: true, ink: K.inkOn(col) }), 0, 0.082, z0 + len / 2));
    return noShadow(g);
  }
  function arrow(a, b, col) {   // 一根固定的箭头 a → b；userData.parts 留着好改色
    const g = new THREE.Group(), v = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = v.length();
    const sg = new THREE.BoxGeometry(1, 0.1, 0.1), hg = new THREE.ConeGeometry(0.17, 0.3, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false }), head = K.solid(hg, col, { edges: false });
    shaft.scale.x = len - 0.28; head.position.x = len - 0.15;
    g.add(shaft, head);
    g.userData.parts = [shaft, head];
    g.position.set(a[0], a[1], a[2]);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), v.normalize());
    return noShadow(g);
  }

  // ── 地板
  group.add(K.box(W, FT, D, floorC, 0.2));

  // ── 线程：垫子 + 小人。小人的原点在脚底，躺下时绕 z 轴放倒，头朝 +x
  const padZ = (id) => (id === 'P' ? ZPP : ZPAD);
  const standAt = (id) => [LANE[id].x + (id === 'P' ? -0.55 : 0.02), PT, padZ(id)];
  const lieAt = (id) => [LANE[id].x + 0.5, CT + 0.05 + 0.21, ROWZ.cv];
  const sitAt = (id) => [LANE[id].x + 0.95, CT + 0.05, ROWZ.cv];
  const lockAt = (id) => (id ? [LANE[id].x + (id === 'P' ? 0.5 : 0.98), PT, padZ(id)] : HOME);
  const men = {}, pads = {};
  IDS.forEach((id) => {
    const L = LANE[id], g = put(group, new THREE.Group(), L.x, FT, padZ(id));
    g.add(K.box(L.w, 0.08, PADD, padC, 0.1));
    if (id !== 'P') put(g, plate('线程 ' + id, 1.0, 0.78, darkC).g, -0.95, 0.08, 0);
    pads[id] = g;
    const m = put(group, new THREE.Group(), 0, 0, 0);
    m.add(K.cyl(0.21, 0.58, CALL, { rTop: 0.13, edges: false }));
    m.add(K.at(K.solid(new THREE.SphereGeometry(0.18, 20, 14), CALL, { edges: false }), 0, 0.72, 0));
    men[id] = m;
  });

  // ── 每个线程栈上的 Writer
  const REC = { A: ['kiwi = 7', '20 字节', '8 字节', 'kiwi', '101'], B: ['fig = 3', '19 字节', '7 字节', 'fig', '102'], C: ['lime = 9', '20 字节', '8 字节', 'lime', '103'] };
  const cards = {}, rows = {}, rets = {};
  ABC.forEach((id) => {
    const g = put(group, new THREE.Group(), LANE[id].x, FT, ZCM), rz = (k) => ROWZ[k] - ZCM, r = {};
    g.add(K.box(CW, 0.1, CDEP + 0.06, cardC, 0.08));
    r.cv = plate('cv 条件变量', 1.7, 0.56, PAPER);
    put(g, r.cv.g, -0.59, 0.1, rz('cv'));
    put(g, K.box(1.14, 0.05, 0.56, bedC, 0.12), 0.87, 0.1, rz('cv'));          // 睡觉的地方：头会伸出卡片一点
    r.done = vplate(['done = false', 'done = true'], CW - 0.12, 0.56, PAPER);
    put(g, r.done.g, 0, 0.1, rz('done'));
    r.sync = plate('sync = false', CW - 0.12, 0.56, PAPER);
    put(g, r.sync.g, 0, 0.1, rz('sync'));
    put(g, plate('batch', 0.92, 1.04, darkC).g, -0.98, 0.1, rz('batch'));
    r.batch = plate([REC[id][0], REC[id][1]], 1.9, 1.04, PAPER);
    put(g, r.batch.g, 0.49, 0.1, rz('batch'));
    r.status = vplate(['status：默认', 'status = OK'], CW - 0.12, 0.56, PAPER);
    put(g, r.status.g, 0, 0.1, rz('status'));
    cards[id] = g; rows[id] = r;
    rets[id] = put(group, plate(['线程 ' + id + ' 已返回', '结果 OK'], CW, 1.3, cardC).g, LANE[id].x, FT, ZCM);   // 返回之后，卡片的位置上留一块牌子
  });
  // 前一个线程的 Writer：只画一块牌子
  const pst = vplate(['正在写日志', '写完了'], 2.2, 1.5, cardC, { lead: '前一个 Writer' });
  cards.P = put(group, pst.g, LANE.P.x, FT, ZPC);

  // ── writers_：一条长轨，名字印在左端，后面四格
  const RX0 = XL - LW / 2 - 0.05, RX1 = LANE.C.x + CW / 2 + 0.1;
  put(group, K.box(RX1 - RX0, RAILT - FT, RD, darkC, 0.08), (RX0 + RX1) / 2, FT, ZR);
  put(group, K.silk('writers_', LW - 0.2, RD - 0.1, { ink: '#ffffff' }), XL, RAILT + 0.012, ZR);
  const cells = {}, links = {};
  IDS.forEach((id) => {
    const L = LANE[id];
    put(group, K.box(L.w - 0.1, 0.02, RD - 0.1, K.shade(color, 0.42), 0.05, { edges: false }), L.x, RAILT, ZR);   // 空格的底
    cells[id] = put(group, plate(id === 'P' ? '→ 前一个' : '→ ' + id + ' 的 Writer', L.w - 0.1, RD - 0.1, PAPER, { h: 0.08 }).g, L.x, RAILT, ZR);
    const ax = L.x - L.w / 2 + 0.3;   // 靠左，不压卡片上的字
    links[id] = arrow([ax, CELLT + 0.06, ZR - 0.25], [ax, CELLT + 0.06, ZC0 + CDEP + 0.08], INK);
    group.add(links[id]);
  });

  // ── 大锁：左后角的底座 + 一把会挪的锁
  put(group, K.box(LW, 0.08, PADD, padC, 0.1), XL, FT, ZPAD);
  put(group, plate('mutex_', 1.14, 0.78, darkC).g, XL - 0.54, PT, ZPAD);
  put(group, K.box(1.02, 0.015, 0.64, darkC, 0.05, { edges: false }), HOME[0], PT, ZPAD);
  const lock = put(group, new THREE.Group(), ...HOME);
  lock.add(K.box(0.96, 0.2, 0.58, METAL, 0.08));
  lock.add(K.at(K.silk('大锁', 0.62, 0.52), 0.15, 0.212, 0));
  lock.add(K.at(K.solid(new THREE.TorusGeometry(0.11, 0.04, 8, 18, Math.PI), darkC, { edges: false }), -0.32, 0.2, 0));
  noShadow(lock);

  // ── 指针变量的舌片
  const tongues = {
    front: put(group, tongue('队首 front()', darkC, SLOT.front, 0), 0, FT, ZT0),
    first: put(group, tongue('first', GOLD, SLOT.first, 0), 0, FT, ZT0),
    last: put(group, tongue('last_writer', GOLD, SLOT.last, 1), 0, FT, ZT0),
    iter: put(group, tongue('这一轮的 w', HOT, SLOT.iter, 2), 0, FT, ZT0),
    ready: put(group, tongue('ready', HOT, SLOT.ready, 2), 0, FT, ZT0),
  };
  const TONGUES = Object.keys(tongues);
  const tongueX = (k, id) => LANE[id].x + (id === 'P' ? -0.7 : SLOT[k]);

  // ── result：先夹在 A 的 batch 格右端，后来挪到 tmp_batch_ 名牌后面
  const RAX = LANE.A.x + CW / 2;
  const resA = put(group, new THREE.Group(), RAX, FT, ROWZ.batch);
  resA.add(K.at(K.box(0.12, 0.26, 1.1, GOLD, 0.03), 0.0, 0, 0));
  resA.add(K.at(K.box(1.0, 0.07, 0.56, GOLD, 0.05), 0.55, 0, 0));
  resA.add(K.at(K.silk('result', 0.94, 0.5), 0.56, 0.082, 0));
  noShadow(resA);
  const resT = put(group, new THREE.Group(), XL, FT, ZRES);
  resT.add(K.at(K.box(LW + 0.1, 0.3, 0.12, GOLD, 0.03), 0, 0, ZTRAY - TRD / 2 - ZRES - 0.02));   // 夹在名牌后沿上的金条
  resT.add(K.box(LW, 0.07, 0.62, GOLD, 0.05));
  const resName = ['result', 'write_batch'].map((t) => put(resT, K.silk(t, LW - 0.1, 0.56), 0, 0.082, 0));
  noShadow(resT);

  // ── tmp_batch_ 托盘：名牌 | 序号 | 条数 | 三个记录位 | 总字节数。第一次用到才出现
  const trayG = put(group, new THREE.Group(), 0, FT, ZTRAY);
  put(trayG, plate(['tmp_batch_', '临时批次'], LW, TRD, darkC, { h: 0.1 }).g, XL, 0, 0);
  put(trayG, K.box(TX1 - TX0, TRT - FT, TRD, METAL, 0.08), (TX0 + TX1) / 2, 0, 0);
  const seqCell = vplate(['0', '101'], 1.84, TRD - 0.16, PAPER, { lead: '序号 · 8 字节', h: 0.08 });
  const cntCell = vplate(['0', '1', '2', '3'], 1.84, TRD - 0.16, PAPER, { lead: '条数 · 4 字节', h: 0.08 });
  const SEQX = TX0 + 1.0, CNTX = TX0 + 2.95, recX = (i) => TX0 + 5.25 + i * 2.38, TOTX = TX1 + 0.95;
  put(trayG, seqCell.g, SEQX, TRT - FT, 0);
  put(trayG, cntCell.g, CNTX, TRT - FT, 0);
  const recs = ABC.map((id, i) => {
    put(trayG, K.box(2.22, 0.02, TRD - 0.16, K.shade(color, 0.75), 0.05, { edges: false }), recX(i), TRT - FT, 0);   // 空位
    const p = plate([REC[id][0], REC[id][2]], 2.22, TRD - 0.16, PAPER, { h: 0.08 });
    put(trayG, p.g, recX(i), TRT - FT, 0);
    return p;
  });
  const total = vplate(['12 字节', '20 字节', '27 字节', '35 字节'], 1.7, TRD, darkC, { lead: '一共', h: 0.1 });
  put(trayG, total.g, TOTX, 0, 0);

  // ── 两个去处：日志和内存表。只在写出去的那几步出现，别的时候只留半透明的占位
  const exitG = put(group, new THREE.Group(), XE, FT, 0);
  put(exitG, K.box(EW, 0.05, 2.3, cardC, 0.08), 0, 0, ZLOG);
  put(exitG, plate('日志 000041.log', EW - 0.1, 0.66, darkC).g, 0, 0.05, ZLOG - 0.78);
  const logHead = plate('头 7', 0.95, 0.7, METAL, { h: 0.08 }), logBody = plate('批次 35', 2.08, 0.7, PAPER, { h: 0.08 });
  const logSum = plate('一条记录 · 42 字节', EW - 0.1, 0.66, cardC);
  put(exitG, logHead.g, -1.07, 0.05, ZLOG - 0.05);
  put(exitG, logBody.g, 0.5, 0.05, ZLOG - 0.05);
  put(exitG, logSum.g, 0, 0.05, ZLOG + 0.72);
  put(exitG, K.box(EW, 0.05, 2.7, cardC, 0.08), 0, 0, ZMEM);
  put(exitG, plate('内存表 mem_', EW - 0.1, 0.66, darkC).g, 0, 0.05, ZMEM - 0.97);
  const memRecs = ABC.map((id, i) => {
    const p = plate(REC[id][3] + ' · 序号 ' + REC[id][4], EW - 0.1, 0.6, PAPER, { h: 0.08 });
    put(exitG, p.g, 0, 0.05, ZMEM - 0.3 + i * 0.64);
    return p;
  });
  const XA1 = XE - EW / 2 - 0.05;
  const toLog = arrow([TOTX + 0.3, FT + 0.18, ZTRAY - TRD / 2 - 0.05], [XA1, FT + 0.18, ZLOG + 0.3], darkC);
  const toMem = arrow([TOTX + 0.88, FT + 0.18, ZTRAY], [XA1, FT + 0.18, ZMEM + 0.3], darkC);
  group.add(toLog, toMem);
  const paintArrow = (a, col) => a.userData.parts.forEach((m) => K.paint(m, col));

  // ── 半透明的占位：还没来的线程、还没用到的托盘和两个去处。用到时换成实物
  function ghost(lines, w, d, x, z) {
    const g = put(group, new THREE.Group(), x, FT, z);
    g.add(K.box(w, 0.04, d, cardC, 0.1, { opacity: 0.4 }));
    [].concat(lines).forEach((t, i, a) => put(g, K.silk(t, Math.min(w - 0.2, 7), 0.7, { ink: K.shade(color, 0.45) }), 0, 0.052, (i - (a.length - 1) / 2) * 0.74));
    return g;
  }
  const ZL0 = ZPAD - PADD / 2, ZL1 = ZC0 + CDEP;
  const ghosts = {
    B: ghost(['线程 B', '还没来'], CW, ZL1 - ZL0, LANE.B.x, (ZL0 + ZL1) / 2),
    C: ghost(['线程 C', '还没来'], CW, ZL1 - ZL0, LANE.C.x, (ZL0 + ZL1) / 2),
    tray: ghost('tmp_batch_ 临时批次 · 要合并时才用', TOTX + 0.85 - (XL - LW / 2), TRD, (TOTX + 0.85 + XL - LW / 2) / 2, ZTRAY),
    log: ghost('日志 000041.log', EW, 2.3, XE, ZLOG),
    mem: ghost('内存表 mem_', EW, 2.7, XE, ZMEM),
  };

  // ── 数值变量：一条横条 = 名字 + 先后取过的值。赋值的那一步才出现；旧值变灰、划掉
  function strip(name, nameW, values, row) {
    const g = put(group, new THREE.Group(), VX, FT, VROW[row]), vw = (VW - nameW) / values.length;
    put(g, plate(name, nameW - 0.05, 0.62, darkC).g, -VW / 2 + nameW / 2, 0, 0);
    const xs = values.map((v, j) => -VW / 2 + nameW + (j + 0.5) * vw);
    const vals = values.map((v, j) => {
      const p = plate(v, vw - 0.06, 0.62, PAPER, { h: 0.08 });
      put(g, p.g, xs[j], 0, 0);
      p.strike = put(p.g, K.box(vw - 0.16, 0.012, 0.03, INK, 0.005, { edges: false }), 0, 0.094, 0.03);
      return p;
    });
    return { g, vals, at: (j) => [VX + xs[j], FT + 0.1, VROW[row]] };
  }
  const VARS = {
    size: strip('size', 1.3, ['20', '39', '59'], 0),
    max: strip('max_size', 1.9, ['1048576', '131092'], 1),
    seq: strip('last_sequence', 2.6, ['100', '103'], 0),
    vseq: strip('全库最后序号', 2.6, ['100', '103'], 1),
  };
  const VKEYS = Object.keys(VARS);

  // ── 比较结果：一条墨色的长条，"A 对 B → 结论"
  const VERD = {
    wait: '不是队首，done 为假 → 睡下',
    head: '已是队首 → 跳出循环',
    syncB: 'B 不要求 sync → 可以并',
    sizeB: '39 ≤ 131092 → 没超',
    okC: '59 ≤ 131092 → 也没超',
    self: 'ready 是自己 → 不用标记',
    next: 'ready 不是 last_writer → 继续',
    stop: 'ready = last_writer → 停',
    ret: 'done 为真 → 直接返回',
  };
  const verdG = put(group, new THREE.Group(), 0, FT, ZVD), verds = {};
  for (const k of Object.keys(VERD)) verds[k] = put(verdG, plate(VERD[k], 4.6, 0.62, INK, { h: 0.08 }).g, 0, 0, 0);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   th { P, A, B, C }  线程：'run' 站在垫子上 / 'sleep' 躺在 cv 上 / 'woke' 被叫醒了、在 cv 上立起来等锁 / 不写 = 不在
  //   wr 'PABC'          哪几个 Writer 存在          q 'PABC'   队列里按顺序有谁（第一个就是队首）
  //   ret 'A'            哪几个线程已返回（卡片的位置上留一块"已返回"）
  //   lock 'A' | null    大锁在谁手里                done 'BC'  哪几个 Writer 已被标成完成（status 也填了）
  //   pst 0|1            前一个 Writer 牌子上的字
  //   first / last / iter / ready   这几个指针各指着谁
  //   result 'A' | 'tmp' | 'wb'     result 指着 A 的批次 / tmp_batch_ / 回到 Write 后改叫 write_batch
  //   size 0..2  max 0..1  seq 0..1  vseq 0..1   四个数值变量各取第几个值（不写 = 这一步没有这个变量）
  //   tray 0..3  tmp_batch_ 里有几条记录（不写 = 托盘还没出现）     num 1 = 序号已填成 101
  //   io 'log' | 'mem' | 'done'     两个去处：正在写日志 / 正在写内存表 / 都写完了（不写 = 不显示）
  //   hi ['A.done', 'seqc', 'cnt', 'rec0', 'recs', 'size', …]  这一步正在读 / 写的格子（浅橙；recs = 整个 tmp_batch_）
  //   verdict [哪一句, x]   比较结果的长条摆在哪个 x
  const MOVERS = [...IDS.map((id) => ['t' + id, ['x', 'y', 'z']]), ...TONGUES.map((k) => [k, ['x']]), ['vd', ['x']]];
  function pose(s) {
    const n = {}, th = s.th || {}, wr = s.wr || '', q = s.q || '', ret = s.ret || '';
    for (const id of IDS) {
      const p = th[id] === 'sleep' ? lieAt(id) : th[id] === 'woke' ? sitAt(id) : standAt(id);
      [n['t' + id + 'x'], n['t' + id + 'y'], n['t' + id + 'z']] = p;
      n['t' + id + 'r'] = th[id] === 'sleep' ? -Math.PI / 2 : 0;
      n['t' + id + 's'] = th[id] ? 1 : 0;
      n['c' + id] = wr.includes(id) ? 1 : 0;
      n['q' + id] = q.includes(id) ? 1 : 0;
      n['p' + id] = th[id] || wr.includes(id) || ret.includes(id) ? 1 : 0;
      n['e' + id] = ret.includes(id) ? 1 : 0;
    }
    [n.lx, n.ly, n.lz] = lockAt(s.lock);
    const tg = { front: q[0], first: s.first, last: s.last, iter: s.iter, ready: s.ready };
    for (const k of TONGUES) { n[k + 's'] = tg[k] ? 1 : 0; n[k + 'x'] = tg[k] ? tongueX(k, tg[k]) : 0; }
    n.tr = s.tray != null ? 1 : 0;
    for (let i = 0; i < 3; i++) n['r' + i] = (s.tray || 0) > i ? 1 : 0;
    n.ra = s.result === 'A' ? 1 : 0;
    n.rt = s.result === 'tmp' || s.result === 'wb' ? 1 : 0;
    n.ex = s.io ? 1 : 0;
    n.lg = s.io ? 1 : 0;
    n.mm = s.io === 'mem' || s.io === 'done' ? 1 : 0;
    for (const k of VKEYS) n['v' + k] = s[k] != null ? 1 : 0;
    n.vds = s.verdict ? 1 : 0; n.vdx = s.verdict ? s.verdict[1] : 0;
    return { n, d: { done: s.done || '', hi: new Set(s.hi || []), vars: VKEYS.map((k) => s[k]), tray: s.tray || 0, num: s.num ? 1 : 0,
      wb: s.result === 'wb' ? 1 : 0, verdict: s.verdict ? s.verdict[0] : null, pst: s.pst || 0, io: s.io } };
  }
  function apply({ n, d }) {
    for (const id of IDS) {
      const m = men[id];
      m.position.set(n['t' + id + 'x'], n['t' + id + 'y'], n['t' + id + 'z']);
      m.rotation.z = n['t' + id + 'r'];
      vis(m, n['t' + id + 's']);
      vis(pads[id], n['p' + id]);
      vis(cards[id], n['c' + id]);
      vis(cells[id], n['q' + id]);
      vis(links[id], Math.min(n['q' + id], n['c' + id]));
      if (rets[id]) vis(rets[id], n['e' + id]);
    }
    lock.position.set(n.lx, n.ly, n.lz);
    for (const k of TONGUES) { tongues[k].position.x = n[k + 'x']; vis(tongues[k], n[k + 's']); }
    vis(trayG, n.tr);
    const allHot = d.hi.has('recs');
    recs.forEach((r, i) => { vis(r.g, n['r' + i]); K.paint(r.box, allHot || d.hi.has('rec' + i) ? HOT : PAPER); });
    vis(resA, n.ra); vis(resT, n.rt);
    resName[0].visible = !d.wb; resName[1].visible = !!d.wb;
    verdG.position.x = n.vdx; vis(verdG, d.verdict ? n.vds : 0);
    for (const k of Object.keys(verds)) verds[k].visible = d.verdict === k;
    pst.show(d.pst);
    for (const id of ABC) {
      const r = rows[id], fin = d.done.includes(id), on = (k) => d.hi.has(id + '.' + k);
      r.done.show(fin ? 1 : 0); r.status.show(fin ? 1 : 0);
      K.paint(r.cv.box, on('cv') ? HOT : PAPER);
      K.paint(r.sync.box, on('sync') ? HOT : PAPER);
      K.paint(r.batch.box, on('batch') ? HOT : PAPER);
      K.paint(r.done.box, on('done') ? HOT : fin ? GOLD : PAPER);
      K.paint(r.status.box, on('status') ? HOT : fin ? GOLD : PAPER);
    }
    seqCell.show(d.num); cntCell.show(d.tray); total.show(d.tray);
    K.paint(seqCell.box, allHot || d.hi.has('seqc') ? HOT : PAPER);
    K.paint(cntCell.box, allHot || d.hi.has('cnt') ? HOT : PAPER);
    VKEYS.forEach((k, i) => {
      vis(VARS[k].g, n['v' + k]);
      VARS[k].vals.forEach((p, j) => {
        p.g.visible = d.vars[i] != null && j <= d.vars[i];
        p.strike.visible = j < d.vars[i];
        K.paint(p.box, j < d.vars[i] ? METAL : d.hi.has(k) ? HOT : PAPER);
      });
    });
    vis(exitG, n.ex); vis(toLog, n.ex); vis(toMem, n.ex);
    vis(logHead.g, n.lg); vis(logBody.g, n.lg); vis(logSum.g, n.lg);
    ghosts.B.visible = n.pB < 0.5; ghosts.C.visible = n.pC < 0.5;
    ghosts.tray.visible = n.tr < 0.5; ghosts.log.visible = ghosts.mem.visible = n.ex < 0.5;
    K.paint(logBody.box, d.io === 'log' ? HOT : PAPER);
    paintArrow(toLog, d.io === 'log' ? HOT : darkC);
    memRecs.forEach((p) => { vis(p.g, n.mm); K.paint(p.box, d.io === 'mem' ? HOT : PAPER); });
    paintArrow(toMem, d.io === 'mem' ? HOT : darkC);
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    for (const [k, axes] of MOVERS) for (const a of axes) {   // 刚出现的直接出现在目的地，消失的原地消失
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

  // ── 小步骤。标注的 at 都正好落在所说的东西上（编号圆点由页面画在它的右上方）
  const rowAt = (id, k) => [LANE[id].x + (k === 'batch' ? 0.49 : k === 'cv' ? -0.59 : 0), RT + 0.02, ROWZ[k]];
  const cellAt = (id) => [LANE[id].x, CELLT + 0.02, ZR];
  const tongueAt = (k, id) => [tongueX(k, id), FT + 0.09, ZT0 + TL / 2 + 0.1];
  const lockTop = (id) => { const p = lockAt(id); return [p[0], p[1] + 0.22, p[2]]; };
  const bedAt = (id) => [LANE[id].x + 0.95, CT + 0.3, ROWZ.cv];
  const trayAt = (x) => [x, TRT + 0.1, ZTRAY];
  const resTAt = [XL, FT + 0.09, ZRES];
  const logAt = [XE + 0.5, FT + 0.15, ZLOG - 0.05], memAt = [XE, FT + 0.15, ZMEM + 0.34];
  const mid = (a, b) => (LANE[a].x + LANE[b].x) / 2;
  // 镜头：左半边（锁、前一个线程、A）；全部线程的后半场；组批时 A 这一带；……
  const X0 = -W / 2, Z0 = -D / 2, Z1 = D / 2, AR = LANE.A.x + CW / 2 + 0.2, BR = LANE.B.x + CW / 2 + 0.2, CR = LANE.C.x + CW / 2 + 0.3;
  const VIEW = {
    left: [X0, Z0, AR + 1.2, ZVD + 0.5],
    lanes: [X0, Z0, CR, ZT0 + 0.4],
    bench: [X0, ROWZ.batch - 0.8, AR + 1.4, ZVD + 0.5],
    ab: [LANE.A.x - 1.8, ROWZ.done - 0.4, BR, ZVD + 0.5],
    benchB: [X0, ROWZ.batch - 0.8, BR, ZVD + 0.5],
    copyA: [X0, ROWZ.batch - 0.8, LANE.B.x - 1.0, Z1],
    copyB: [CNTX - 1.1, ROWZ.batch - 0.8, BR, Z1],
    all3: [X0, ROWZ.batch - 0.8, CR, Z1],
    seq: [X0, ZT0 - 0.2, recX(0) + 1.3, Z1],
    out: [recX(0) - 1.3, ZLOG - 1.4, W / 2, Z1],
    back: [X0, Z0, AR + 0.6, ZT0 + 0.3],
    tray: [X0, ZRES - 0.5, TOTX + 1.1, Z1],
    vars: [X0, ZR - 0.6, AR, ZVD],
    pop: [LANE.A.x - 1.8, ZC0 + CDEP - 0.9, CR, ZVD + 0.5],
    bc: [LANE.B.x - 1.8, Z0, CR, ZVD + 0.5],
    end: [LANE.A.x - 1.8, Z0, CR, ZVD + 0.5],
  };
  const WAIT = { th: { P: 'run', A: 'sleep', B: 'sleep', C: 'sleep' }, wr: 'PABC', q: 'PABC' };
  const LEAD = { th: { A: 'run', B: 'sleep', C: 'sleep' }, wr: 'ABC', q: 'ABC', lock: 'A' };
  const GROUP = { ...LEAD, first: 'A', last: 'A', result: 'A', size: 0, max: 1 };
  const MERGED = { ...LEAD, last: 'C', result: 'wb', tray: 3, num: 1 };
  const steps = [
    { title: 'A 造 Writer，排队尾',
      text: '线程 A 的 Put("kiwi", "7") 走到 DBImpl::Write。它先在自己的栈上造一个 Writer：batch 指向要写的那个批次（批次：这次要写的记录打成的一包，这里就一条 kiwi = 7），sync = false，done = false，外加一个条件变量 cv（让线程睡下、等别人来叫醒用的）。然后拿大锁 mutex_（保护 DBImpl 里共享状态的一把锁，同一时刻只有一个线程拿得到），把这个 Writer 的地址排到队列 writers_ 的队尾。此刻队首是更早来的一个写线程，它正放开大锁在写日志，所以 A 拿得到锁。半透明的几块是后面才用到的：线程 B、C 的位置，前排合并用的 tmp_batch_，右边的日志和内存表。',
      code: ['db/db_impl.cc', 1207, 1213],
      state: { th: { P: 'run', A: 'run' }, wr: 'PA', q: 'PA', lock: 'A' },
      notes: [
        { at: rowAt('A', 'sync'), title: 'A 的 Writer', text: '它是 Write 函数里的一个局部变量，在 A 自己的栈上。五个字段：cv、done、sync、batch、status（这里从后往前排）。' },
        { at: cellAt('A'), title: '队列里存的是地址', text: 'writers_ 是一个双端队列，每格一个指针，指回线程栈上的那个 Writer。新来的排在右边。' },
        { at: lockTop('A'), title: '大锁在 A 手里', text: 'writers_ 受大锁保护，动它之前要先拿到锁。锁放在谁的垫子上，就是谁拿着；左后角印着 mutex_ 的底座是它没人拿时待的地方。' },
      ] },
    { title: 'A 不是队首：睡下',
      text: '排好队后查一个条件：我的 Writer 还没被别人办完（done 是 false），而且我不是队首——那就在自己的 cv 上睡下。Wait 在睡着的同时放开大锁，别的线程才进得来；被叫醒时它先把锁拿回来，再回到 while 重查一遍。',
      code: ['db/db_impl.cc', 1214, 1216],
      view: VIEW.left,
      state: { th: { P: 'run', A: 'sleep' }, wr: 'PA', q: 'PA', verdict: ['wait', LANE.A.x], hi: ['A.done'] },
      notes: [
        { at: bedAt('A'), title: '睡在自己的 cv 上', text: '每个 Writer 各有一个条件变量，所以之后可以点名叫醒其中一个线程。' },
        { at: tongueAt('front', 'P'), title: '队首不是 A', text: '队首还是前一个 Writer。排在队首的那个才往下走。' },
        { at: lockTop(null), title: '大锁放开了', text: '锁回到底座上：此刻没人拿着。' },
      ] },
    { title: 'B、C 进来，同样睡下',
      text: '线程 B 的 Put("fig", "3") 和线程 C 的 Put("lime", "9") 先后走了同一段代码：各自造 Writer（批次分别是 19 和 20 字节），拿锁，把地址排到队尾；都不是队首，各自在自己的 cv 上睡下，放开锁。现在队列里有四个地址：前一个、A、B、C。三个新来的都睡着，大锁没人拿。后来的人就是这样攒起来的：前一个线程写日志和内存表的那段时间，锁是放开的。',
      code: ['db/db_impl.cc', 1207, 1216],
      view: VIEW.lanes,
      state: { ...WAIT },
      notes: [
        { at: rowAt('B', 'batch'), title: 'B 的批次', text: '一个批次 = 12 字节的头 + 记录。fig = 3 这条记录 7 字节，一共 19。' },
        { at: cellAt('C'), title: '先来后到', text: '队列里的顺序就是之后写进日志的顺序：A、B、C。' },
        { at: [LANE.P.x, FT + 0.1, ZPC + 0.35], title: '它还在写', text: '前一个线程是队首，正在把自己的批次写进日志和内存表。A、B、C 谁也没碰过日志。' },
      ] },
    { title: '前一个写完，叫醒 A',
      text: '前一个线程写完了，拿回大锁做收尾：把自己从队首弹出去；队列还不空，就叫醒新的队首——Signal 的是 A 那个 Writer 的条件变量。B 和 C 它没有叫：这一下只叫新队首。',
      code: ['db/db_impl.cc', 1271, 1274],
      view: VIEW.left,
      state: { th: { P: 'run', A: 'woke', B: 'sleep', C: 'sleep' }, wr: 'PABC', q: 'ABC', lock: 'P', pst: 1, hi: ['A.cv'] },
      notes: [
        { at: rowAt('A', 'cv'), title: '叫的是 A 的 cv', text: 'A 醒了、立了起来，但还得等前一个线程返回、放开大锁，才能从 Wait 里出来。' },
        { at: tongueAt('front', 'A'), title: '队首换成 A', text: '前一个那一格空了。队列里的元素不搬家，是“队首”往后挪了一格。' },
        { at: lockTop('P'), title: '锁在它手里', text: '弹出和叫醒都是在拿着大锁的时候做的。' },
      ] },
    { title: 'A 醒来重查：是队首了',
      text: '前一个线程返回，放开大锁，它的 Writer 随栈帧消失。A 拿到锁，从 Wait 里出来，回到 while 重查：done 还是 false——没人替它写；但它现在是队首，循环条件不成立，往下走。done 不为真，所以也不在下面那个 if 里返回：这一趟由 A 来写。（接着的 MakeRoomForWrite 确认内存表还有地方，这里不展开。）',
      code: ['db/db_impl.cc', 1214, 1219],
      view: VIEW.left,
      state: { ...LEAD, verdict: ['head', LANE.A.x], hi: ['A.done'] },
      notes: [
        { at: rowAt('A', 'done'), title: 'done 还是 false', text: '如果刚才是被别人“顺带写掉”再叫醒的，这里会是 true。' },
        { at: lockTop('A'), title: '锁回到 A 手里', text: 'Wait 返回时已经重新拿到了锁。B、C 还睡着。' },
      ] },
    { title: '组批开始：先看队首',
      text: 'A 调 BuildBatchGroup，想把排在后面的也一起带上。先记三样：first 指向队首的 Writer，也就是 A 自己；result 是最后要写出去的批次，暂时就是 A 自己那一份；size 是到目前为止的字节数，A 的批次 20 字节（12 字节的头 + 8 字节的一条记录）。',
      code: ['db/db_impl.cc', 1284, 1288],
      view: VIEW.bench,
      state: { ...LEAD, first: 'A', result: 'A', size: 0, hi: ['A.batch', 'size'] },
      notes: [
        { at: tongueAt('first', 'A'), title: 'first', text: '金色舌片：一个指针变量，挂在哪一格前面，就指着那一格里的 Writer。' },
        { at: [RAX + 0.56, FT + 0.09, ROWZ.batch], title: 'result', text: '此刻指着 A 自己的批次。如果后面没人可并，就原样返回它，序号也直接填进这一份。' },
        { at: VARS.size.at(0), title: 'size = 20', text: '数值变量画成横条：名字后面是它先后取过的值，浅橙色是这一步刚写的。' },
      ] },
    { title: '算上限 max_size',
      text: '合并不能没完没了，要有个上限。先设成默认的 1MB（1048576 字节）；再看队首自己的批次：不超过 128KB 就算小，上限改成“自己的大小 + 128KB”，这里是 20 + 131072 = 131092。原因写在源码注释里：小的写入本来很快，不该为了捎带别人被拖慢太多。',
      code: ['db/db_impl.cc', 1293, 1296],
      view: VIEW.bench,
      state: { ...LEAD, first: 'A', result: 'A', size: 0, max: 1, hi: ['max'] },
      notes: [
        { at: VARS.max.at(0), title: '先是 1048576', text: '第 1293 行赋的默认值，紧接着被改掉，所以变灰、划掉了。' },
        { at: VARS.max.at(1), title: '改成 131092', text: '当前值。size 是 20，远小于 128KB（131072）。' },
      ] },
    { title: 'last_writer 先指自己',
      text: 'last_writer 记的是“这一批的最后一个是谁”，收尾时靠它知道弹到哪里为止。它是 Write 里的变量，BuildBatchGroup 通过指针改它；此刻还没并进任何人，先指着队首 A 自己。',
      code: ['db/db_impl.cc', 1298, 1298],
      view: VIEW.bench,
      state: { ...GROUP },
      notes: [
        { at: tongueAt('last', 'A'), title: 'last_writer', text: '带套环的金色舌片，套环套在它指的那一格上。此刻和 first 指着同一格。' },
      ] },
    { title: '看 B：要不要落盘',
      text: '迭代器跳过队首，从第二个 Writer 开始，这一轮的 w 是 B。先比 sync（sync：要求等数据真正落到磁盘才返回）：如果 B 要求而队首 A 不要求，就不能并——这一趟落不落盘只看队首 A，B 会以为落盘了其实没有。B 不要求 sync，过。反过来没问题：队首要求 sync 时，可以带上不要求的。',
      code: ['db/db_impl.cc', 1299, 1306],
      view: VIEW.ab,
      state: { ...GROUP, iter: 'B', hi: ['B.sync', 'A.sync'], verdict: ['syncB', mid('A', 'B')] },
      notes: [
        { at: tongueAt('iter', 'B'), title: 'w：正在看的', text: '浅橙色的套环套在 B 那一格上。这个 w 是 BuildBatchGroup 里的局部变量，不是 Write 里那个。' },
        { at: rowAt('B', 'sync'), title: 'w->sync', text: 'B 的 sync 是 false。' },
        { at: rowAt('A', 'sync'), title: 'first->sync', text: '队首 A 的 sync 也是 false。只有“B 要、A 不要”这一种组合不能并。' },
      ] },
    { title: '看 B：加上会不会超',
      text: '再把 B 批次的 19 字节加进 size，得 39，和上限比：没超过 131092，可以并。要是超了，循环到此为止，B 留给下一趟。',
      code: ['db/db_impl.cc', 1308, 1313],
      view: VIEW.benchB,
      state: { ...GROUP, iter: 'B', size: 1, hi: ['B.batch', 'size'], verdict: ['sizeB', mid('A', 'B')] },
      notes: [
        { at: rowAt('B', 'batch'), title: 'B 的 19 字节', text: '加的是 B 整个批次的大小，连它自己那 12 字节的头。' },
        { at: VARS.size.at(1), title: 'size = 39', text: '20 + 19。旧值 20 划掉了。' },
      ] },
    { title: '改用临时批次，先抄 A',
      text: 'result 还指着 A 自己的批次。那是调用方的东西，不往里塞别人的记录，所以第一次真要合并时，换成 DBImpl 自带的 tmp_batch_（此刻是空的：只有 12 字节的头，序号 0、条数 0），并先把 A 的批次追加进去。Append 抄的是记录，不抄来源那 12 字节的头，同时把条数加上：现在 1 条，共 20 字节。',
      code: ['db/db_impl.cc', 1316, 1321],
      view: VIEW.copyA,
      state: { ...GROUP, iter: 'B', size: 1, result: 'tmp', tray: 1, hi: ['A.batch', 'cnt', 'rec0'] },
      notes: [
        { at: resTAt, title: 'result 换了', text: '金片从 A 的批次挪到了 tmp_batch_ 的名牌后面：result 现在指着这个临时批次。' },
        { at: trayAt(recX(0)), title: '抄进来的 kiwi', text: '是复制：A 自己的批次原样留在 A 的 Writer 里。' },
        { at: trayAt(CNTX), title: '条数 0 → 1', text: '批次头里的条数：目标的条数 + 来源的条数。' },
      ] },
    { title: '追加 B，批尾记成 B',
      text: '再把 B 的批次追加到 result 后面：条数变 2，共 27 字节。B 自己的批次原封不动，还在 B 的 Writer 里。然后 last_writer 指向 B：到 B 为止，都算这一批。',
      code: ['db/db_impl.cc', 1322, 1324],
      view: VIEW.copyB,
      state: { ...GROUP, iter: 'B', size: 1, result: 'tmp', tray: 2, last: 'B', hi: ['B.batch', 'cnt', 'rec1'] },
      notes: [
        { at: trayAt(recX(1)), title: '接在 kiwi 后面', text: 'fig = 3 这条记录 7 字节。顺序和排队顺序一致。' },
        { at: tongueAt('last', 'B'), title: 'last_writer → B', text: '金色套环从 A 那一格移到 B 那一格。first 不动。' },
      ] },
    { title: '看 C：照样并进来',
      text: '下一轮的 w 是 C，照此类推：C 不要求 sync；size 加 20 得 59，没超。这回 result 已经是 tmp_batch_，不用再换，直接追加，last_writer 指向 C。队列到头，循环结束，返回 result。注意 size 是 59，而合并后其实是 35 字节：size 把每份批次自己的头也算了进去，它是用来卡上限的估算。',
      code: ['db/db_impl.cc', 1316, 1326],
      view: VIEW.all3,
      state: { ...GROUP, iter: 'C', size: 2, result: 'tmp', tray: 3, last: 'C', hi: ['C.sync', 'C.batch', 'cnt', 'rec2', 'size'], verdict: ['okC', LANE.C.x - 1.0] },
      notes: [
        { at: trayAt(recX(2)), title: '三条齐了', text: 'kiwi、fig、lime，条数 3，一共 35 字节 = 12 + 8 + 7 + 8。' },
        { at: tongueAt('last', 'C'), title: 'last_writer → C', text: '这一批从 A 到 C。w 和 last_writer 此刻指着同一格。' },
        { at: VARS.size.at(2), title: 'size = 59', text: '20 + 19 + 20，离上限 131092 还远。' },
      ] },
    { title: '填起始序号 101',
      text: 'BuildBatchGroup 返回了，它的局部变量 first、w、size、max_size 随之消失；返回的那个指针在 Write 里叫 write_batch，还是指着 tmp_batch_。接下来填序号（序号：每条写入领到的先后编号，同一个键有新旧几条时靠它分新旧）。A 成为队首往下走时（第 1223 行）读到全库的最后序号是 100，记在自己的 last_sequence 里；这一批就从 101 起，SetSequence 把 101 写进批次头的前 8 个字节。批次里只存这一个起始序号：kiwi、fig、lime 依次是 101、102、103，写进内存表时边写边加一。',
      code: ['db/db_impl.cc', 1226, 1227],
      view: VIEW.seq,
      state: { ...MERGED, seq: 0, vseq: 0, hi: ['seqc'] },
      notes: [
        { at: trayAt(SEQX), title: '序号 0 → 101', text: '三条记录共用头里这一个起始序号。' },
        { at: resTAt, title: '改叫 write_batch', text: '还是那片金片、还是指着 tmp_batch_，只是换了函数，变量名不同。' },
        { at: VARS.seq.at(0), title: 'last_sequence = 100', text: 'A 手里的局部变量，是从“全库最后序号”读来的。101 = 它加 1。' },
      ] },
    { title: 'last_sequence 加 3',
      text: '这一批有几条，序号就用掉几个。条数 3 是刚才 Append 时累加在批次头里的，于是 last_sequence 加 3，变成 103。它现在还只是 A 手里的局部变量，全库的最后序号仍是 100，要等写完才存回去。',
      code: ['db/db_impl.cc', 1228, 1228],
      view: VIEW.seq,
      state: { ...MERGED, seq: 1, vseq: 0, hi: ['cnt', 'seq'] },
      notes: [
        { at: trayAt(CNTX), title: '读条数 3', text: 'Count 读的就是批次头里这 4 个字节。' },
        { at: VARS.seq.at(1), title: '100 → 103', text: '旧值 100 划掉，103 是当前值。' },
        { at: VARS.vseq.at(0), title: '全库的还是 100', text: '别的线程此刻来读，看到的最后序号仍是 100。' },
      ] },
    { title: '放开大锁，写日志',
      text: 'A 放开大锁，把整个合并批次追加到日志 000041.log（日志：写入先追加到磁盘上的这个文件里，出了事靠它恢复）。35 字节的批次前面加 7 字节的头，在日志里是一条 42 字节的记录。队首 A 没要求 sync，所以不等数据落盘（落不落盘只看队首自己）。放锁是安全的：此刻负责写日志的只有队首 A，B、C 都睡着，不会有第二个线程同时写。也正因为锁放开了，新来的写入可以排到队尾，等下一个队首一起带走。怎么写进日志文件，在“写日志”那个零件里演。',
      code: ['db/db_impl.cc', 1234, 1243],
      state: { ...MERGED, lock: null, seq: 1, vseq: 0, io: 'log', hi: ['recs'] },
      notes: [
        { at: lockTop(null), title: '大锁没人拿', text: '锁回到了左后角的底座上。写日志和接下来写内存表的这段时间，A 不占着锁。' },
        { at: trayAt(TOTX), title: '三份一起去', text: '35 字节：一个头加 kiwi、fig、lime 三条记录。' },
        { at: logAt, title: '日志里的一条记录', text: '7 字节的头 + 35 字节的批次 = 42 字节。三次 Put，日志只追加这一次。' },
      ] },
    { title: '再写内存表',
      text: '日志写成功后，把同一个批次里的三条记录依次插进内存表（内存表：最新写入的数据先放在内存里的一张有序表）：kiwi、fig、lime 分别带着序号 101、102、103。这时大锁仍然放开着，B、C 仍然睡着。怎么插进去，在“内存表”那个零件里演。',
      code: ['db/db_impl.cc', 1244, 1246],
      view: VIEW.out,
      state: { ...MERGED, lock: null, seq: 1, vseq: 0, io: 'mem', hi: ['recs'] },
      notes: [
        { at: memAt, title: '三条进了内存表', text: '起始序号 101，每插一条加一。从这一刻起数据已在内存表里，但全库的最后序号还没改。' },
        { at: [XE, FT + 0.12, ZLOG + 0.72], title: '日志已经写完', text: '先日志、后内存表：日志没写成，就不会动内存表。' },
      ] },
    { title: '拿回大锁',
      text: '两处都写完，A 重新拿回大锁。接下来要动 tmp_batch_、全库的最后序号和队列，这些都受大锁保护。从放锁到这里，B、C 一直睡着。',
      code: ['db/db_impl.cc', 1247, 1247],
      view: VIEW.back,
      state: { ...MERGED, seq: 1, vseq: 0, io: 'done' },
      notes: [
        { at: lockTop('A'), title: '锁回到 A 手里', text: '从底座挪回了 A 的垫子。' },
        { at: lockTop(null), title: '底座空了', text: '如果这段时间有新线程来排队，它们此刻已经在队尾睡下了。这个例子里没有。' },
      ] },
    { title: '清空 tmp_batch_',
      text: '写出去的如果是 tmp_batch_（这次是），就把它清空：只剩 12 字节的头，序号和条数归零，留给下一个队首用。如果当时没人可并、写的是 A 自己的批次，就不用清。',
      code: ['db/db_impl.cc', 1255, 1255],
      view: VIEW.tray,
      state: { ...LEAD, last: 'C', tray: 0, seq: 1, vseq: 0, hi: ['seqc', 'cnt'] },
      notes: [
        { at: trayAt(recX(1)), title: '记录位空了', text: '三条记录都已经在日志和内存表里，这里不用再留。' },
        { at: trayAt(TOTX), title: '回到 12 字节', text: '只剩一个头。' },
      ] },
    { title: '把 103 存回全库',
      text: 'A 把手里的 last_sequence 存回 versions_：全库的最后序号从 100 变成 103。在这之后开始的读，拿到的最后序号是 103，就看得到 kiwi、fig、lime 这三条了。',
      code: ['db/db_impl.cc', 1257, 1257],
      view: VIEW.vars,
      state: { ...LEAD, last: 'C', tray: 0, seq: 1, vseq: 1, hi: ['vseq'] },
      notes: [
        { at: VARS.vseq.at(1), title: '100 → 103', text: '全库的最后序号改了：旧值 100 划掉。' },
        { at: VARS.seq.at(1), title: '从这里抄过去', text: 'A 的局部变量 last_sequence，第 15 步算出来的 103。' },
      ] },
    { title: '收尾：弹出 A 自己',
      text: '进收尾循环：ready 取队首，弹出。第一个弹出来的是 A 自己——自己不用标记，也不用叫醒。ready 还不是 last_writer（它指着 C），循环继续。',
      code: ['db/db_impl.cc', 1260, 1268],
      view: VIEW.pop,
      state: { ...LEAD, q: 'BC', ready: 'A', last: 'C', verdict: ['self', LANE.A.x] },
      notes: [
        { at: tongueAt('ready', 'A'), title: 'ready', text: '浅橙色套环：刚从队首弹出来的那个 Writer。这一格已经空了。' },
        { at: tongueAt('last', 'C'), title: '弹到这里为止', text: 'last_writer 还指着 C：BuildBatchGroup 留下的记号现在派上用场。' },
        { at: tongueAt('front', 'B'), title: '队首挪到 B', text: 'B 没被叫醒：它马上也会被 A 弹出去。' },
      ] },
    { title: '弹出 B：标完成、叫醒',
      text: '再取队首：B。它不是 A 自己，于是替它办完：把这次写入的结果抄进 B 的 status，把 done 置为 true，再 Signal 它的 cv。B 被叫醒了，但要等拿到大锁才能从 Wait 里出来。B 还不是 last_writer，循环继续。',
      code: ['db/db_impl.cc', 1261, 1268],
      view: VIEW.bc,
      state: { ...LEAD, th: { A: 'run', B: 'woke', C: 'sleep' }, q: 'C', ready: 'B', last: 'C', done: 'B', hi: ['B.status', 'B.done', 'B.cv'], verdict: ['next', LANE.B.x] },
      notes: [
        { at: rowAt('B', 'done'), title: 'done = true', text: '这是留给 B 的话：你的事已经办完了。是 A 拿着锁的时候替它写的。' },
        { at: rowAt('B', 'status'), title: 'status = OK', text: '日志和内存表都写成功，所以是 OK。要是 A 写失败了，B、C 拿到的也是同一个错误。' },
        { at: tongueAt('ready', 'B'), title: 'ready → B', text: 'B 那一格也空了，队首挪到 C。' },
      ] },
    { title: '弹出 C：到此为止',
      text: 'C 同样：status、done = true、Signal。这次 ready 等于 last_writer，循环 break——这一批正好处理完。之后看队列：已经空了，没有新队首要叫醒。如果写日志期间又来了人，这里会叫醒排在最前面的那个，就像前面 A 被叫醒那样。',
      code: ['db/db_impl.cc', 1263, 1274],
      view: VIEW.bc,
      state: { th: { A: 'run', B: 'woke', C: 'woke' }, wr: 'ABC', q: '', lock: 'A', ready: 'C', last: 'C', done: 'BC', hi: ['C.status', 'C.done', 'C.cv'], verdict: ['stop', LANE.C.x - 1.0] },
      notes: [
        { at: tongueAt('ready', 'C'), title: 'ready = last_writer', text: '两个套环套在同一格上：这就是停下的条件。' },
        { at: rowAt('C', 'done'), title: 'C 也标完成了', text: 'B 的两格变成金色：已经定下、不再动。B、C 都醒了，都在等大锁。' },
        { at: cellAt('C'), title: '队列空了', text: '四格都空，所以这次没有新队首要叫。' },
      ] },
    { title: 'A 返回，B、C 跟着返回',
      text: 'A 的 done 一直是 false：它不是被人代办的，而是自己走到函数末尾，返回自己写日志和内存表的结果 OK（第 1276 行），返回时放开大锁。B、C 都在等这把锁，谁先拿到由系统调度定，这里画成 B 先：它从 Wait 里出来，回到 while，done 已经是 true，跳出循环；紧接着 if (w.done) 直接返回 status——A 替它填的那个 OK。C 随后也一样。B 和 C 从头到尾没往日志和内存表里写过一个字节：三次 Put，日志只写了一次。',
      code: ['db/db_impl.cc', 1214, 1219],
      view: VIEW.end,
      state: { th: { B: 'run', C: 'woke' }, wr: 'BC', ret: 'A', q: '', lock: 'B', done: 'BC', hi: ['B.done'], verdict: ['ret', LANE.B.x] },
      notes: [
        { at: [LANE.A.x, FT + 0.1, ZCM], title: 'A 已经返回', text: '它栈上的 Writer 跟着消失；队列里早就没有指向它的地址了。' },
        { at: rowAt('B', 'done'), title: 'B 查到 done', text: '和第 5 步 A 醒来时查的是同一行，只是这次 done 为真。' },
        { at: lockTop('B'), title: '这次画成 B 先', text: '被叫醒的线程要先重新拿到大锁才能动，所以 B、C 一个一个返回；谁先不由这段代码决定。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.4,
    title: '三个线程同时写，磁盘只写一次',
    intro: '这是一次 Put 走进 DBImpl::Write 之后的那一段：排队、并批、写出去、收尾；真正怎么写日志、怎么插内存表在别的零件里演。线程 A、B、C 几乎同时写 kiwi = 7、fig = 3、lime = 9，都不要求 sync。它们来的时候，更早的一个写线程正排在队首写日志。颜色：橙色小人是调用方线程，站着是在跑、躺着是睡着；浅橙色是这一步正在读或写的东西；金色是已经记下、之后不再动的东西；墨色长条是一次比较的结果；半透明的是还没来、还没用到的；灰白色的锁放在谁的垫子上，大锁就在谁手里。',
    steps, set,
  };
}
