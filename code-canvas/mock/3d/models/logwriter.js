// log::Writer —— 比喻：一台只会往外吐纸带的打条机。
//
// 红色机身是 Writer 自己；灰色出纸槽不是它的，是它手里那个 WritableFile* dest_（db/log_writer.h:42）。
// 纸带从机身的出纸口朝 +x（通往 Env / 磁盘的方向）吐出来，吐出去的就不再回头改。
//
//   纸带上的一段           一条物理记录：前端一截彩色的头 + 白色的数据（EmitPhysicalRecord，db/log_writer.cc:82–108；
//                          先 Append 头再 Append 数据，cc:99–101，所以头在出纸方向的最前面）
//   头的三道色，宽 4:2:1   校验和 4 字节（暗红，cc:94–96）+ 长度 2 字节（金，cc:89–90）+ 类型 1 字节（墨，cc:91）；
//                          kHeaderSize = 4 + 2 + 1（db/log_format.h:30）
//   机身顶上的 7 根字模    char buf[kHeaderSize]（cc:88）：每条记录出纸前先在这里排好的 7 字节头，配色同纸带上的头
//   出纸槽的长度 + 挡块    一个块 kBlockSize = 32768（db/log_format.h:27）；纸带长度 = block_offset_（log_writer.h:43，
//                          只增不减，cc:106）；纸带前沿到挡块的空隙 = leftover（cc:44），小于 7 就换新块（cc:46–54）
//   槽底的 > 形记号        出纸方向：只往后追加
//
// 状态：{ records: 0..6 }，当前块里已经追加了几条记录（默认 2）。0 = 空槽（新日志文件，block_offset_ = 0，cc:23）。
// 数量增加时纸带整体往 +x 滑出一段、新记录从出纸口露出来，字模同时往下压一下。
// 分片（FIRST / MIDDLE / LAST，cc:59–72）在造型上没有表现，只在图例里用一句话讲。
export const demo = [{ records: 0 }, { records: 2 }, { records: 3 }, { records: 6 }];

const PAPER = '#fffaf0', GOLD = '#e0b34a', STEEL = '#ced4da', IRON = '#868e96';
// 每条记录数据段的长度（示意：真实记录长短不一，头永远一样长）
const PAYLOAD = [0.26, 0.16, 0.30, 0.18, 0.24, 0.14];
const UNIT = 0.018;                      // 纸带上 1 字节头占的长度
const HEAD = [4, 2, 1];                  // 校验和 / 长度 / 类型，共 kHeaderSize = 7

export default function logwriter(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const headColors = [K.shade(color, 0.55), GOLD, K.INK];
  const ink = K.inkOn(color);

  const HX = 0.85, HH = 0.9;             // 机身：靠 -x 一端，最高
  const x0 = -w / 2 + HX;                // 出纸口
  const xStop = w / 2 - 0.1;             // 挡块朝纸带的那一面：x0 → xStop 是一个块
  const zTape = 0.25, wTape = 0.62;      // 纸带在 z 方向的中线和宽度
  const yFloor = 0.24;

  // 底座 + 机身（Writer）+ 铭牌台
  group.add(K.box(w, 0.16, d, K.shade(color, 0.7), 0.12));
  group.add(K.at(K.box(HX, HH, d, color, 0.1), -w / 2 + HX / 2, 0, 0));
  const deckW = w - HX + 0.1, deckD = 0.9;
  group.add(K.at(K.box(deckW, 0.5, deckD, color, 0.1), w / 2 - deckW / 2, 0, -d / 2 + deckD / 2));
  if (label) {
    group.add(K.at(K.silk(label, w - HX - 0.3, 0.88, { sub, ink }), x0 + (w - HX) / 2, 0.512, -d / 2 + deckD / 2));
  }

  // 出纸槽（dest_）：槽底、前沿、挡块
  const trayW = w / 2 - 0.02 - x0 + 0.05, trayX = x0 - 0.05 + trayW / 2;
  const zBack = -d / 2 + deckD, zFront = d / 2 - 0.04, zLip = 0.64;
  group.add(K.at(K.box(trayW, yFloor - 0.16, zFront - zBack, STEEL, 0.03), trayX, 0.16, (zFront + zBack) / 2));
  group.add(K.at(K.box(trayW, 0.06, zFront - zLip, STEEL, 0.03), trayX, yFloor, (zFront + zLip) / 2));
  group.add(K.at(K.box(0.08, 0.14, 0.72, IRON, 0.02), xStop + 0.04, yFloor, zTape));
  // 出纸口
  group.add(K.at(K.box(0.02, 0.14, 0.72, K.INK, 0.004, { edges: false }), x0 + 0.005, yFloor - 0.02, zTape));

  // 槽底的出纸方向记号
  const chev = new T.Shape();
  [[-0.1, 0.18], [-0.03, 0.18], [0.1, 0], [-0.03, -0.18], [-0.1, -0.18], [0.03, 0]]
    .forEach(([x, y], i) => (i ? chev.lineTo(x, y) : chev.moveTo(x, y)));
  const chevGeo = new T.ExtrudeGeometry(chev, { depth: 0.008, bevelEnabled: false });
  chevGeo.rotateX(-Math.PI / 2);
  for (const k of [0.2, 0.5, 0.8]) {
    group.add(K.at(K.solid(chevGeo, IRON, { edges: false }), x0 + (xStop - x0) * k, yFloor, zTape));
  }

  // 前沿上的尺寸线：这一段 = 一个块
  const yLip = yFloor + 0.06, zDim = (zFront + zLip) / 2, xMid = (x0 + xStop) / 2, a = x0 + 0.03, b = xStop - 0.03;
  const bar = (len, depth) => K.box(len, 0.012, depth, K.INK, 0.004, { edges: false });
  group.add(K.at(bar(xMid - 0.5 - a, 0.025), (a + xMid - 0.5) / 2, yLip, zDim));
  group.add(K.at(bar(b - xMid - 0.5, 0.025), (b + xMid + 0.5) / 2, yLip, zDim));
  group.add(K.at(bar(0.025, 0.2), a, yLip, zDim), K.at(bar(0.025, 0.2), b, yLip, zDim));
  group.add(K.at(K.silk('块 32768', 0.9, 0.38), xMid, yLip + 0.012, zDim));

  // 机身顶上的字模：buf[kHeaderSize]，7 根，从出纸方向数 4 + 2 + 1
  const xBody = -w / 2 + HX / 2, pitch = 0.105;
  group.add(K.at(K.box(0.78, 0.03, 0.72, PAPER, 0.03), xBody, HH, zTape));
  const stamp = new T.Group();
  let cell = 6;
  HEAD.forEach((n, f) => {
    for (let j = 0; j < n; j++, cell--) {
      stamp.add(K.at(K.box(0.09, 0.09, wTape, headColors[f], 0.01), xBody + (cell - 3) * pitch, 0, zTape));
    }
  });
  const yStamp = HH + 0.03;
  stamp.position.y = yStamp;
  group.add(stamp);
  group.add(K.at(K.silk('头 7 字节', 0.82, 0.4, { ink }), xBody, HH + 0.012, (zLip + d / 2) / 2));

  // 纸带：tape 的原点是纸带最前沿（块的起点），每条记录往 -x 方向排；还没吐出来的部分藏在机身里
  const tape = new T.Group(), recs = [], starts = [];
  const headLen = UNIT * 7;
  let s = 0;
  PAYLOAD.forEach((p) => {
    const rec = new T.Group();
    let x = -s;
    HEAD.forEach((n, f) => {
      const len = n * UNIT;
      rec.add(K.at(K.box(len, 0.05, wTape, headColors[f], 0.003, { edges: false }), x - len / 2, 0, 0));
      x -= len;
    });
    rec.add(K.at(K.box(p, 0.045, wTape, PAPER, 0.006), x - p / 2, 0, 0));
    tape.add(rec);
    recs.push(rec);
    starts.push(s);
    s += headLen + p;
  });
  starts.push(s);
  tape.position.set(x0, yFloor + 0.012, zTape);
  group.add(tape);

  let out = 0, gen = 0;                  // out：已经吐出来的纸带长度（= block_offset_）
  const place = (len) => {
    out = len;
    tape.position.x = x0 + len;
    recs.forEach((r, i) => { r.visible = len - starts[i] > 1e-4; });
  };

  function set(state, animate) {
    const n = Math.max(0, Math.min(PAYLOAD.length, Math.round((state && state.records) ?? 2)));
    const from = out, to = starts[n], me = ++gen;
    stamp.position.y = yStamp;
    if (!animate || from === to) { place(to); return; }
    K.tween(450, (k) => {
      if (me !== gen) return;
      place(from + (to - from) * k);
      stamp.position.y = yStamp - (to > from ? 0.05 * Math.sin(Math.PI * k) : 0);
    });
  }
  set({}, false);

  // 图例：锚点都落在不随状态移动的部件上（字模、出纸口、尺寸线、挡块）
  const legend = [
    { at: [xBody, yStamp + 0.09, zTape], title: '7 字节的头',
      text: '每条记录前面都有：校验和 4 + 长度 2 + 类型 1 字节。', ref: ['db/log_format.h', 29, 30] },
    { at: [x0 + 0.015, yFloor + 0.12, zTape], title: '只往后追加',
      text: '每条记录接在上一条后面，写出去就不再改；自己不碰磁盘，字节交给下面的文件对象。', ref: ['db/log_writer.cc', 99, 101] },
    { at: [xMid, yLip + 0.012, zDim], title: '一块 32768',
      text: '日志文件按固定 32768 字节切块，记录一条接一条排进当前块。', ref: ['db/log_format.h', 27, 27] },
    { at: [xStop + 0.04, yFloor + 0.14, zTape], title: '放不下就切段',
      text: '当前块剩的地方放不下一整条时，记录被切成首、中、尾几段，各带自己的头。', ref: ['db/log_writer.cc', 59, 74] },
  ];

  return { group, top: HH, stand: [xBody, -0.62], set, legend };
}

// ───────────────────────── 进入内部：一个批次怎么变成日志文件里的一条记录 ─────────────────────────
//
// 画面从后往前：
//   按真实比例的块      一条 = 一个块 kBlockSize = 32768 字节，刻度每 4096 一道；放不下时前面再排出下一块、  db/log_format.h:27
//                     再下一块（文件里它们首尾相接，这里像一行行字那样折下来画）
//   橙色套环 + 舌片     block_offset_：当前块里已经写到哪                                              db/log_writer.h:43, log_writer.cc:106
//   橙色半透明的一段    leftover（块里还空着的）；前端压上一小块墨色 = 先留给头的 7 字节，剩下的是 avail      db/log_writer.cc:44, 59
//   放大条             35 字节在按比例的块上只有 0.02 宽，所以把 block_offset_ 附近另画一条，一格 1 字节；
//                     头的三道色 4:2:1 和外面的造型一致。最后一步换成"块的交界"的放大条
//   墨色算式牌          比较 / 计算的结果（结果牌）                                                    db/log_writer.cc:46, 60, 63, 94–95
//   7 个格子           char buf[kHeaderSize]：[0..3] 校验和、[4][5] 长度、[6] 类型                      db/log_writer.cc:88–96
//   纸色的一条 + ptr    要写的内容（Slice）和 ptr、left                                                db/log_writer.cc:35–36, 75–76
//   最前面一排牌子      begin / end / fragment_length，以及 type 的四块灯（当前那块亮）                   db/log_writer.cc:42, 60–72
//
// 数据：规程里的全局示例数据。合并后的批次 = 12（序号 101、条数 3）+ kiwi 8 + fig 7 + lime 8 = 35 字节
// （db/write_batch.cc:5–14、98–103：一条 Put = 类型 1 + 键长 1 + 键 + 值长 1 + 值）。
// 校验和是真的：crc32c(01 + 那 35 字节) = 0x8a315c91，Mask 后 0x5ba5ff3a。
// 第二个例子（40000 字节、从只剩 2000 的地方写起）和最后的边角（停在 32765）是另举的，文字里都明说。
// 状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK, LGREY = '#e9ecef';
  const CALL2 = K.shade(CALL, 1.6), OLD = K.shade(color, 1.6), CRC = K.shade(color, 0.55);
  const FIELD = [CRC, CRC, CRC, CRC, GOLD, GOLD, INK], TYPES = ['FULL', 'FIRST', 'MIDDLE', 'LAST'];

  // 尺寸
  const W = 20.4, D = 11, FT = 0.12, TH = 0.1, PH = 0.14, SG = 0.72;   // 地板；托盘的厚度；记录的厚度（矮一点，不挡后面的字）；牌子的深（字高约 0.37）
  const BLOCK = 32768, XS0 = -8.4, LS = 17.4, xb = (b) => XS0 + (b / BLOCK) * LS;   // 按真实比例的块：字节 → x
  const ZR = [-4.3, -1.9, 0.5], SD = 0.8, HW = 0.22;                   // 三块各自的 z；条的深；头画多宽（夸大了）
  const LA = SD / 2 + 0.04 + SG / 2, LB = LA + SG + 0.04;              // 每一块前面的两条字道：舌片、说明牌
  const UZ = 0.3, XZ0 = -9, ZD = 0.9, ZLA = ZD / 2 + 0.04 + SG / 2, ZLB = ZLA + SG + 0.04;   // 放大条：一格多宽、起点、深、前面两条字道
  const zxA = (b) => XZ0 + (b - 1192) * UZ, XTB = XZ0 + 40 * UZ;       // 放大条上的字节 → x；交界放大条上块边界的 x
  const ZSRC = 3.2, SRCD = 1.3, ZLS = ZSRC + SRCD / 2 + 0.04 + SG / 2, ZBRD = ZLS + SG + 0.06;   // buf 和要写的内容那一排；它前面的字道；最前面的牌子
  const XBUF = -9.9, CW = 0.9, XSL = -2.2, UB = 0.3, SLW = 35 * UB;    // buf 的起点和格宽；要写的内容的起点、每字节多宽、总宽
  const ZCALC = 1.5;                                                  // 算式牌

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // 一块会换字的字：say(一行或几行, 字色)。每种字只造一次
  function words(w, d) {
    const g = new THREE.Group(), cache = {};
    let shown = null;
    g.say = (text, ink = INK) => {
      const lines = text == null || text === '' ? [] : [].concat(text), key = lines.join('\n') + '|' + ink, n = lines.length;
      if (key === shown) return;
      if (shown != null) cache[shown].forEach((m) => { m.visible = false; });
      if (!cache[key]) cache[key] = lines.map((t, i) => put(g, K.silk(t, w, d / n, { ink }), 0, 0, (i - (n - 1) / 2) * d / n));
      cache[key].forEach((m) => { m.visible = true; });
      shown = key;
    };
    return g;
  }
  // 一块印着字的牌子，原点在底面中心；say(字, 底色) 可以换字换色
  function sign(w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, body = put(g, K.box(w, h, d, col, o.r ?? 0.05), 0, 0, 0);
    const txt = put(g, words(w - 0.12, d - 0.06), 0, h + 0.012, 0);
    let now = col;
    g.say = (text, c = col) => {
      if (c !== now) { K.paint(body, c); now = c; }
      txt.say(text, K.inkOn(c));
    };
    if (o.text != null) g.say(o.text);
    return noShadow(g);
  }
  // 一根可以拉长的条：左端在原点，stretch 摆到 x0 → x1
  function bar(h, d, col, opt) {
    const geo = new THREE.BoxGeometry(1, h, d);
    geo.translate(0.5, h / 2, 0);
    return K.solid(geo, col, opt);
  }
  const stretch = (m, x0, x1, on = 1) => { m.position.x = x0; m.scale.x = Math.max(x1 - x0, 0.001); m.visible = on > 0.02 && x1 - x0 > 0.004; };
  // 套环：变量此刻指着的位置，环的正中就是那个位置。做得矮，只比记录高一点，免得挡住它后面的字
  const belt = (depth, h = 0.28) => K.box(0.14, h, depth, CALL, 0.04);

  // ── 地板
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));

  // ── 按真实比例的块，三条（后两条只在切段时出现）
  const rows = [['FIRST', 30768, 32768], ['MIDDLE', 0, 32768], ['LAST', 0, 5253]].map(([nm, na, nb], r) => {
    const g = put(group, new THREE.Group(), 0, FT, ZR[r]);
    put(g, K.box(LS + 0.12, TH, SD, STEEL, 0.04), XS0 + LS / 2, 0, 0);
    for (let i = 0; i <= 8; i++) put(g, K.box(0.05, 0.03, i % 2 ? 0.08 : 0.14, INK, 0.01, { edges: false }), xb(i * 4096), 0, -SD / 2 - (i % 2 ? 0.05 : 0.08));
    const cap = put(g, sign(1.5, SD, PAPER), XS0 - 0.95, 0, 0);
    const head = put(g, K.box(HW, PH, SD - 0.08, INK, 0.02), 0, TH, 0), data = put(g, bar(PH, SD - 0.08, color), 0, TH, 0);
    const name = put(g, K.silk(nm, Math.min(xb(nb) - xb(na) - 0.04, 3), SD - 0.14, { ink: '#ffffff' }), (xb(na) + xb(nb)) / 2, TH + PH + 0.012, 0);
    const note = put(g, sign(8.4, SG, CALL2), 0, 0, LB);
    return { g, cap, head, data, name, note };
  });
  [0, 8192, 16384, 24576, 32768].forEach((v) => put(group, K.silk(String(v), 1.6, 0.62), xb(v) + (v === BLOCK ? 0.3 : 0), FT + 0.012, ZR[0] - SD / 2 - 0.47));
  const old = put(rows[0].g, bar(PH - 0.02, SD - 0.08, OLD), XS0, TH, 0);
  const oldText = put(rows[0].g, K.silk('前面已经写进来的记录', 6, SD - 0.2), xb(15384), TH + PH - 0.008, 0);
  // leftover / avail：盖在空着的那一段上
  const free = put(group, bar(0.05, SD - 0.08, CALL, { opacity: 0.45 }), 0, FT + TH, 0);
  const slot = put(group, K.box(HW, 0.07, SD - 0.08, INK, 0.02, { opacity: 0.5 }), 0, FT + TH, 0);
  // block_offset_
  const ring = put(group, new THREE.Group(), 0, FT, 0);
  put(ring, belt(SD + 0.26), 0, 0, 0);
  const tongue = put(ring, sign(4.9, SG, CALL), 0, 0, LA);

  // ── 放大条：block_offset_ = 1200 附近，一格 1 字节
  function tray(g) {
    put(g, K.box(60 * UZ + 0.12, TH, ZD, STEEL, 0.04), 0, 0, 0);
    for (let i = 0; i <= 60; i++) put(g, K.box(0.03, 0.03, 0.08, INK, 0.008, { edges: false }), XZ0 + i * UZ, 0, -ZD / 2 - 0.05);
  }
  function header(h, opt) {   // 校验和 4 + 长度 2 + 类型 1，原点在这 7 个字节的正中
    const g = new THREE.Group();
    let x = -3.5 * UZ;
    [[4, CRC], [2, GOLD], [1, INK]].forEach(([nb, c]) => { put(g, K.box(nb * UZ - 0.03, h, ZD - 0.1, c, 0.02, opt), x + nb * UZ / 2, 0, 0); x += nb * UZ; });
    return g;
  }
  const zoomA = put(group, new THREE.Group(), 0, FT, ZR[1]);
  tray(zoomA);
  put(zoomA, K.box(8 * UZ - 0.03, PH - 0.02, ZD - 0.1, OLD, 0.02), zxA(1196), TH, 0);
  put(zoomA, K.silk('前一条记录', 8 * UZ - 0.2, 0.62), zxA(1196), TH + PH - 0.008, 0);
  const zGhost = put(zoomA, header(PH - 0.02, { opacity: 0.4 }), zxA(1203.5), TH, 0);
  const zHead = put(zoomA, header(PH), zxA(1203.5), TH, 0);
  const zData = put(zoomA, new THREE.Group(), zxA(1224.5), TH, 0);
  put(zData, K.box(35 * UZ - 0.03, PH, ZD - 0.1, PAPER, 0.02), 0, 0, 0);
  put(zData, K.silk('数据 35 字节：序号 101 · 条数 3 · kiwi · fig · lime', 35 * UZ - 0.4, 0.64), 0, PH + 0.012, 0);
  const zMarks = [1200, 1207, 1242].map((b) => put(zoomA, sign(1.3, SG, PAPER, { text: String(b) }), zxA(b), 0, ZLA));
  const zRing = put(zoomA, belt(ZD + 0.26), 0, 0, 0);
  const zFree = put(zoomA, bar(0.05, ZD - 0.1, CALL, { opacity: 0.45 }), 0, TH, 0);   // leftover / avail 在放大条上的样子
  put(zoomA, K.silk('放大看 block_offset_ 附近 · 每格 1 字节', 10.5, SG - 0.06), -3.6, 0.012, ZLB);
  const flush = put(zoomA, sign(6.2, SG, INK, { text: 'Flush()：交给文件对象 dest_' }), 6.9, 0, ZLB);
  // 放大镜：从按比例的块上 1200 那一点，张开到放大条两端的一片浅色
  const lensShape = new THREE.Shape();
  lensShape.moveTo(xb(1200), -(ZR[0] + SD / 2)); lensShape.lineTo(XZ0, -(ZR[1] - ZD / 2)); lensShape.lineTo(-XZ0, -(ZR[1] - ZD / 2));
  const lensGeo = new THREE.ShapeGeometry(lensShape);
  lensGeo.rotateX(-Math.PI / 2);
  const lens = put(group, K.solid(lensGeo, PAPER, { opacity: 0.55, edges: false }), 0, FT + 0.004, 0);

  // ── 放大条：块的交界（最后一步）。左边是这一块的最后 40 字节，右边是下一块的开头
  const zoomT = put(group, new THREE.Group(), 0, FT, ZR[2]);
  tray(zoomT);
  put(zoomT, K.box(37 * UZ - 0.03, PH - 0.02, ZD - 0.1, OLD, 0.02), XZ0 + 18.5 * UZ, TH, 0);
  put(zoomT, K.silk('前面的记录，写到 32765 为止', 8, 0.62), XZ0 + 18.5 * UZ, TH + PH - 0.008, 0);
  for (let i = 0; i < 3; i++) {
    put(zoomT, K.box(UZ - 0.04, PH, ZD - 0.1, IRON, 0.02), XTB - (2.5 - i) * UZ, TH, 0);
    put(zoomT, K.silk('0', UZ - 0.02, 0.62, { ink: '#ffffff' }), XTB - (2.5 - i) * UZ, TH + PH + 0.012, 0);
  }
  put(zoomT, header(PH - 0.02, { opacity: 0.4 }), XTB + 3.5 * UZ, TH, 0);
  put(zoomT, belt(ZD + 0.1), XTB, 0, 0);
  put(zoomT, sign(10.6, SG, INK, { text: 'leftover = 32768 − 32765 = 3，小于 7 → 放不下头' }), -4.5, 0, ZLA);
  put(zoomT, sign(2.1, SG, IRON, { text: '补 3 个 0' }), XTB - 1.5 * UZ - 0.3, 0, ZLA);
  put(zoomT, sign(4.4, SG, CALL, { text: 'block_offset_ = 0' }), XTB + 3.1, 0, ZLA);
  put(zoomT, K.silk('放大看块的交界：左边是这一块的最后 40 字节，右边是下一块的开头', 16, SG - 0.06), -0.9, 0.012, ZLB);

  // ── 算式牌
  const calc = put(group, sign(13.6, 1.5, INK), 0.2, FT, ZCALC);

  // ── buf[7]：7 个格子，没填的半透明
  const cells = FIELD.map((c, i) => {
    const g = put(group, new THREE.Group(), XBUF + CW * (i + 0.5), FT, ZSRC);
    const empty = put(g, K.box(CW - 0.06, 0.1, SRCD, STEEL, 0.04, { opacity: 0.55 }), 0, 0, 0);
    const full = put(g, K.box(CW - 0.06, 0.2, SRCD, c, 0.04), 0, 0, 0);
    const idx = put(g, words(CW - 0.1, 0.56), 0, 0, -SRCD / 4), val = put(g, words(CW - 0.14, 0.68), 0, 0.212, SRCD / 4 - 0.02);
    return { empty, full, idx, val, ink: K.inkOn(c) };
  });
  [['buf[0..3] 校验和', 0, 4], ['长度', 4, 2], ['类型', 6, 1]].forEach(([t, i, nb]) =>
    put(group, K.silk(t, nb * CW - 0.08, SG - 0.06), XBUF + CW * (i + nb / 2), FT + 0.012, ZLS));
  const hiB = put(group, K.box(CW + 0.16, 0.05, SRCD + 0.24, GOLD, 0.06), XBUF + CW * 6.5, FT, ZSRC);

  // ── 要写的内容：35 字节的批次（第一个例子）/ 40000 字节的大记录（第二个例子），ptr 和 left
  const XSC = XSL + SLW / 2;
  const hiA = put(group, K.box(SLW + 0.24, 0.05, SRCD + 0.24, GOLD, 0.06), XSC, FT, ZSRC);
  const slice = put(group, new THREE.Group(), XSC, FT, ZSRC);
  [[8, '序号 101', LGREY], [4, '条数 3', LGREY], [8, 'kiwi = 7', PAPER], [7, 'fig = 3', PAPER], [8, 'lime = 9', PAPER]].reduce((x, [nb, t, c]) => {
    put(slice, sign(nb * UB - 0.04, SRCD, c, { h: 0.14, text: [t, nb + ' 字节'] }), x + nb * UB / 2 - SLW / 2, 0, 0);
    return x + nb * UB;
  }, 0);
  const rec = put(group, new THREE.Group(), XSC, FT, ZSRC);
  put(rec, K.box(SLW, 0.1, SRCD, PAPER, 0.04), 0, 0, 0);
  put(rec, K.silk('另一条记录 · 40000 字节 · 红色 = 已经写出去的', SLW - 0.3, 0.62), 0, 0.112, SRCD / 4);
  put(rec, K.box(SLW - 0.1, 0.06, 0.5, LGREY, 0.03), 0, 0.1, -SRCD / 4);
  const done = [[0, 1993], [1993, 34754], [34754, 40000]].map(([a, b]) =>
    put(rec, K.box((b - a) / 40000 * (SLW - 0.1) - 0.03, 0.16, 0.5, color, 0.02), ((a + b) / 80000 - 0.5) * (SLW - 0.1), 0.1, -SRCD / 4));
  const ptr = put(group, new THREE.Group(), 0, FT, ZSRC);
  put(ptr, belt(SRCD + 0.24, 0.28), 0, 0, 0);
  put(ptr, sign(1.3, SG, CALL, { text: 'ptr' }), 0.6, 0, ZLS - ZSRC);
  const left = put(group, sign(3.4, SG, CALL2), XSC + 0.6, FT, ZLS);

  // ── 最前面一排：begin / end / fragment_length / type
  const bBegin = put(group, sign(2.9, SG, STEEL), -8.65, FT, ZBRD), bEnd = put(group, sign(2.5, SG, STEEL), -5.8, FT, ZBRD);
  const bLen = put(group, sign(5.4, SG, STEEL), -1.7, FT, ZBRD);
  put(group, K.silk('type', 1.1, SG - 0.06), 1.7, FT + 0.012, ZBRD);
  const lamps = TYPES.map((t, i) => put(group, sign(1.7, SG, STEEL), 3.25 + i * 1.76, FT, ZBRD));
  const lampX = (t) => 3.25 + (t - 1) * 1.76;

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   mode 'A' 第一个例子（默认）| 'B' 大记录切段 | 'T' 块尾的边角      rows 画出几块（默认 1）
  //   bo [第几块, 字节]   block_offset_ 的套环        piece [[起, 止] ×3]  每一块上新写进去的那一段
  //   free [第几块, 起点字节, 0|1]  空着的那一段；1 = 前端先留出头，剩下的是 avail     cap { 块号: [字, 放在哪个字节下面, 底色] }
  //   zg / zh / zd  放大条上头的虚影 / 头 / 数据      zbo 放大条上的套环在哪个字节      flush Flush 的牌子
  //   zf 放大条上空着的那一段从哪个字节起（1200 = leftover，1207 = avail）
  //   say [两行字]  算式牌      buf 7 个格子里的字（空 = 没填）     hi 被算校验和的范围描金边
  //   ptr 0..1  ptr 走到要写内容的哪里      left 牌子上的字      done 大记录已经写出去几段
  //   begin / end 真假      fl fragment_length      type 1..4
  function pose(s) {
    const mode = s.mode || 'A', A = mode === 'A', B = mode === 'B', T = mode === 'T', n = {};
    const [br, bb] = s.bo || [0, 1200], nrow = s.rows || 1, f = s.free;
    n.rx = xb(bb); n.rz = ZR[br];
    n.o0 = xb(B ? 30768 : T ? 32765 : 1200);
    n.r1 = nrow >= 2 ? 1 : 0; n.r2 = nrow >= 3 ? 1 : 0;
    [0, 1, 2].forEach((r) => {
      const p = s.piece && s.piece[r];
      n['pv' + r] = p ? 1 : 0; n['pa' + r] = xb(p ? p[0] : 0); n['pb' + r] = xb(p ? p[1] : 0);
      n['cv' + r] = s.cap && s.cap[r] ? 1 : 0;
    });
    n.fv = f ? 1 : 0; n.fx = f ? xb(f[1]) : 0; n.fz = f ? ZR[f[0]] : 0; n.fh = f && f[2] ? 1 : 0;
    n.zA = A ? 1 : 0; n.zT = T ? 1 : 0;
    n.zg = s.zg ? 1 : 0; n.zh = s.zh ? 1 : 0; n.zd = s.zd ? 1 : 0; n.zx = zxA(s.zbo || 1200); n.fl = s.flush ? 1 : 0;
    n.zfv = s.zf ? 1 : 0; n.zfx = zxA(s.zf || 1200);
    n.fm = s.say ? 1 : 0; n.hi = s.hi ? 1 : 0;
    n.sl = A ? 1 : 0; n.rb = B ? 1 : 0; n.px = XSL + (s.ptr || 0) * SLW;
    for (let i = 0; i < 3; i++) n['k' + i] = (s.done || 0) > i ? 1 : 0;
    return { n, d: { mode, bo: bb, cap: s.cap || {}, say: s.say, left: s.left, buf: s.buf || [], begin: s.begin, end: s.end, fl: s.fl, type: s.type || 0 } };
  }
  function apply({ n, d }) {
    const B = d.mode === 'B';
    ring.position.set(n.rx, FT, n.rz);
    tongue.position.x = clamp(n.rx, -W / 2 + 2.6, W / 2 - 2.6) - n.rx;
    tongue.say('block_offset_ = ' + d.bo);
    stretch(old, XS0, n.o0);
    oldText.visible = n.o0 - XS0 > 7;
    vis(rows[1].g, n.r1); vis(rows[2].g, n.r2);
    rows[0].cap.say(d.mode === 'A' ? '当前块' : '这一块'); rows[1].cap.say('下一块'); rows[2].cap.say('再下一块');
    rows.forEach((row, r) => {
      const a = n['pa' + r], b = n['pb' + r], on = n['pv' + r], hw = B ? HW : 0, c = d.cap[r];
      row.head.visible = B && on > 0.5 && b - a > HW;
      row.head.position.x = a + HW / 2;
      stretch(row.data, a + hw, Math.max(b, a + hw + 0.03), on);
      row.name.visible = B && on > 0.5 && b - a > 0.9;
      vis(row.note, n['cv' + r]);
      if (c) { row.note.say(c[0], c[2] || CALL2); row.note.position.x = clamp(xb(c[1]), -W / 2 + 4.3, W / 2 - 4.3); }
    });
    free.position.z = slot.position.z = n.fz;
    stretch(free, n.fx + HW * n.fh, xb(BLOCK), n.fv);
    slot.position.x = n.fx + HW / 2; slot.visible = n.fv > 0.5 && n.fh > 0.5;

    vis(zoomA, n.zA); lens.visible = n.zA > 0.5;
    vis(zGhost, n.zg); vis(zHead, n.zh); vis(zData, n.zd);
    zRing.position.x = n.zx;
    stretch(zFree, n.zfx, -XZ0, n.zfv);
    vis(zMarks[1], n.zh); vis(zMarks[2], n.zd); vis(flush, n.fl);
    vis(zoomT, n.zT);
    vis(calc, n.fm); if (d.say) calc.say(d.say);

    const src = Math.max(n.sl, n.rb);
    vis(slice, n.sl); vis(rec, n.rb); vis(hiA, n.hi * n.sl); vis(hiB, n.hi);
    done.forEach((m, i) => vis(m, n['k' + i]));
    ptr.position.x = n.px; vis(ptr, src);
    vis(left, d.left ? src : 0); if (d.left) left.say(d.left);
    cells.forEach((c, i) => {
      const v = d.buf[i];
      c.full.visible = !!v; c.empty.visible = !v;
      c.idx.position.y = (v ? 0.2 : 0.1) + 0.012;
      c.idx.say('[' + i + ']', v ? c.ink : INK); c.val.say(v || '', c.ink);
    });
    const flag = (sg, name, v) => sg.say(v == null ? name : name + ' = ' + v, v == null ? STEEL : v ? CALL2 : PAPER);
    flag(bBegin, 'begin', d.begin); flag(bEnd, 'end', d.end);
    bLen.say(d.fl == null ? 'fragment_length' : 'fragment_length = ' + d.fl, d.fl == null ? STEEL : CALL2);
    lamps.forEach((l, i) => l.say(TYPES[i], d.type === i + 1 ? CALL : STEEL));
  }
  let cur = pose({}), gen = 0;
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    // 刚出现的东西直接出现在目的地（新写的一段从起点长出来），消失的东西原地消失
    const snap = (v, keys) => { for (const k of keys) { if (from[v] < 0.02) from[k] = to.n[k]; else if (to.n[v] < 0.02) to.n[k] = from[k]; } };
    snap('fv', ['fx', 'fz', 'fh']); snap('zfv', ['zfx']);
    for (const r of [0, 1, 2]) {
      snap('pv' + r, ['pa' + r, 'pb' + r]);
      if (cur.n['pv' + r] < 0.02) from['pb' + r] = to.n['pa' + r];
    }
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤
  // 标注的锚点一律落在牌子的角上 / 条的后沿，不压字
  const onRow = (r, b, y = 0.34) => [xb(b), FT + y, ZR[r] - SD / 2];
  const tongueAt = (r, b) => [clamp(xb(b), -W / 2 + 2.6, W / 2 - 2.6) + 2.45, FT + 0.1, ZR[r] + LA - SG / 2];
  const capAt = (r, b) => [clamp(xb(b), -W / 2 + 4.3, W / 2 - 4.3) - 4.2, FT + 0.1, ZR[r] + LB - SG / 2];
  const cellAt = (i) => [XBUF + CW * (i + 0.5), FT + 0.24, ZSRC - SRCD / 2];
  const brd = (x, w) => [x - w / 2, FT + 0.1, ZBRD - SG / 2];
  const calcAt = [0.2 - 6.8, FT + 0.1, ZCALC - 0.75], zA = (b, y = 0.34) => [zxA(b), FT + y, ZR[1] - ZD / 2];
  const sliceAt = (nb) => [XSL + nb * UB, FT + 0.18, ZSRC - SRCD / 2];
  const LEFTOVER = ['leftover = 32768 − 1200 = 31568', 16984], AVAIL = ['avail = 31568 − 7 = 31561', 16984];
  const A0 = { bo: [0, 1200], ptr: 0, left: 'left = 35', begin: true };
  const A1 = { ...A0, free: [0, 1200, 1], cap: { 0: AVAIL }, zf: 1207, fl: 35 };         // avail 算出来以后，一直留到这一圈结束
  const A2 = { ...A1, zg: 1, end: true, type: 1 };                                       // 造头的几步
  const BUF1 = ['', '', '', '', '23', '00', ''], BUF2 = ['', '', '', '', '23', '00', '01'], BUF3 = ['3a', 'ff', 'a5', '5b', '23', '00', '01'];
  const A3 = { ...A1, zh: 1, end: true, type: 1, buf: BUF3 };                            // 交出去的几步
  const PALE = K.shade(color, 1.75);
  const FIRST = [30768, 32768], C_FIRST = ['FIRST：头 7 + 数据 1993', 31768, PALE];
  const B0 = { mode: 'B' };
  const steps = [
    { title: '进来一条 35 字节的记录',
      text: 'DBImpl 把合并好的批次原样交给 AddRecord：12 字节的批次头（起始序号 101、条数 3），后面是 kiwi、fig、lime 三条，一共 12 + 8 + 7 + 8 = 35 字节。ptr 指着还没写出去的第一个字节，left 是还剩多少没写，begin 记着“接下来这一段是不是第一段”。',
      code: ['db/log_writer.cc', 34, 42],
      state: { ...A0 },
      notes: [
        { at: sliceAt(12), title: '要写的内容', text: '一条 Put 占：类型 1 + 键长 1 + 键 + 值长 1 + 值。kiwi 和 lime 各 8 字节，fig 7 字节。日志不管里面是什么，只当它是 35 个字节。' },
        { at: tongueAt(0, 1200), title: 'block_offset_', text: 'Writer 自己只记这一个数：当前块里已经写到哪。这里假设 000041.log 的当前块已经写了 1200 字节。' },
        { at: onRow(0, 20480, 0.14), title: '一块 32768 字节', text: '日志文件按固定大小切块。这一条按真实比例画，35 字节在上面只有头发丝宽，所以前面另画了一条放大的。' },
      ] },
    { title: '这一块还剩多少',
      text: '循环的每一圈先算 leftover：块的大小 32768 减去已经写到的位置 1200，还剩 31568 字节。橙色半透明的那一段就是它。',
      code: ['db/log_writer.cc', 44, 45],
      state: { ...A0, free: [0, 1200, 0], cap: { 0: LEFTOVER }, zf: 1200 },
      notes: [
        { at: capAt(0, 16984), title: 'leftover', text: '当前块里还空着的字节数，从 block_offset_ 一直到块尾。' },
        { at: [zxA(1222), FT + 0.16, ZR[1] + ZD / 2], title: '放大条上也是', text: '从 1200 往后全空着。放大条只画得下 1200 附近这几十个字节，右端还远没到块尾。' },
      ] },
    { title: '够放 7 字节的头吗',
      text: '每一段前面都要有 7 字节的头。要是块尾剩下的地方连一个头都放不下，就得换新块（最后一步演这个）。现在剩 31568，够，if 不成立，整段跳过。',
      code: ['db/log_writer.cc', 46, 46],
      state: { ...A0, free: [0, 1200, 0], cap: { 0: LEFTOVER }, zf: 1200, zg: 1, say: ['leftover < kHeaderSize ？  31568 < 7 不成立', '放得下 7 字节的头 → 不换块'] },
      notes: [
        { at: calcAt, title: '比的是这两个数', text: 'kHeaderSize = 4 + 2 + 1 = 7：校验和 4 字节、长度 2 字节、类型 1 字节。' },
        { at: zA(1203.5), title: '头将来放这里', text: '放大条上半透明的三格（4 + 2 + 1）是头的位置，现在还没写。' },
      ] },
    { title: '这一段能放多少',
      text: 'avail 是扣掉头以后，这一块还能装的数据：31568 − 7 = 31561。fragment_length 是这一段实际写多少：left 和 avail 里小的那个。35 比 31561 小得多，所以整条一次写完，fragment_length = 35。',
      code: ['db/log_writer.cc', 59, 60],
      state: { ...A1, zg: 1, say: ['fragment_length = min( left 35 , avail 31561 ) = 35', '整条都放得下：这一段就是全部'] },
      notes: [
        { at: zA(1203.5), title: '先留出头', text: '橙色那一段让出了头的 7 格，从 1207 起才是能放数据的地方。' },
        { at: capAt(0, 16984), title: 'avail', text: '扣掉头以后，这一块还能装 31561 字节数据。' },
        { at: brd(-1.7, 5.4), title: 'fragment_length', text: '这一圈要写出去的数据字节数。' },
      ] },
    { title: '定类型：FULL',
      text: 'end 的意思是“写完这一段，这条记录就没有剩的了”：left 等于 fragment_length，为真。begin 也为真——第一段同时就是最后一段，说明整条记录没被切开，类型是 FULL。另外三种留给被切开的记录：FIRST、MIDDLE、LAST。',
      code: ['db/log_writer.cc', 62, 65],
      state: { ...A2, say: ['end = ( left == fragment_length ) = ( 35 == 35 ) = true', 'begin 和 end 都为真 → type = FULL'] },
      notes: [
        { at: brd(-5.8, 2.5), title: 'end', text: '刚算出来：这一段写完就结束。' },
        { at: brd(lampX(1), 1.7), title: 'type', text: '四块灯里亮的那块就是 type 现在的值。' },
      ] },
    { title: '造头：先填长度',
      text: 'EmitPhysicalRecord 在栈上开一个 7 字节的数组 buf。长度占第 4、5 两格，低位在前：35 是 0x0023，所以 buf[4] = 23，buf[5] = 00。两个字节最多表示 65535，而一段最长也就 32768 − 7 = 32761，装得下。',
      code: ['db/log_writer.cc', 84, 90],
      state: { ...A2, buf: BUF1, say: ['length = 35 = 0x0023', 'buf[4] = 低 8 位 23      buf[5] = 高 8 位 00'] },
      notes: [
        { at: cellAt(4.5), title: '长度 2 字节', text: '格子里印的是十六进制。读的一方先读这两格，才知道后面的数据有多长。' },
        { at: cellAt(1.5), title: '前 4 格还空着', text: '校验和要等类型和数据都定了才能算，所以最后填。' },
      ] },
    { title: '再填类型',
      text: '第 6 格放类型，一个字节。FULL 的编号是 1。编号 0 特意空着不用：预先分配出来的文件里是一片 0，读到类型 0 就知道那里不是真记录。',
      code: ['db/log_writer.cc', 91, 91],
      state: { ...A2, buf: BUF2, say: ['buf[6] = type', 'FULL = 1（FIRST = 2，MIDDLE = 3，LAST = 4）'] },
      notes: [
        { at: cellAt(6.5), title: '类型 1 字节', text: '读的一方靠它知道这一段是整条，还是某条记录的头、中、尾。' },
      ] },
    { title: '算校验和：连类型一起',
      text: '校验和用 crc32c，算的范围是“类型那 1 个字节 + 35 字节数据”（描金边的两处），得到 0x8a315c91。把类型算进去，读的时候类型坏了也查得出来；类型又正好紧挨在数据前面，读的一方对文件里连着的 1 + 35 个字节算一遍就能核对。四种类型各自的 crc 在造 Writer 时已经算好存着，这里接着数据往下算就行。',
      code: ['db/log_writer.cc', 93, 94],
      state: { ...A2, buf: BUF2, hi: 1, say: ['crc32c( 类型 01 + 数据 35 字节 )', '= 0x8a315c91'] },
      notes: [
        { at: cellAt(6.5), title: '类型也在里面', text: 'type_crc_[t] 是“只有类型这一个字节”的 crc，构造函数里对每种类型预先算好。' },
        { at: sliceAt(12), title: '35 字节数据', text: 'Extend 从类型的 crc 接着往下算这 35 个字节，结果等于对 36 个字节一起算。' },
        { at: cellAt(4.5), title: '长度不在里面', text: '长度那两格没有被校验和盖住，读的时候另外检查它有没有超出块的范围。' },
      ] },
    { title: 'Mask 一下再写进头',
      text: '算出来的值不直接存，先做一次 Mask：32 位循环右移 15 位，再加上常数 0xa282ead8，得到 0x5ba5ff3a，低位在前写进 buf[0..3]。源码注释给的理由：对一段本身就含有 crc 的数据再算 crc 会出问题，所以凡是要存进文件的 crc 都先变个样。读的时候用 Unmask 变回去再比。',
      code: ['db/log_writer.cc', 95, 96],
      state: { ...A2, buf: BUF3, say: ['Mask：右移 15 位（循环）再加 0xa282ead8 → 0x5ba5ff3a', '低位在前写进 buf[0..3]：3a ff a5 5b'] },
      notes: [
        { at: cellAt(1.5), title: '校验和 4 字节', text: '0x5ba5ff3a 拆成 3a ff a5 5b。头的 7 个字节到这里全填好了。' },
      ] },
    { title: '先把头交出去',
      text: 'buf 填满了。第一次 Append 只交这 7 个字节，接在文件末尾，也就是当前块的 1200–1206。Writer 自己不碰磁盘，字节都交给 dest_ 这个文件对象。',
      code: ['db/log_writer.cc', 98, 99],
      state: { ...A3, piece: [[1200, 1207]] },
      notes: [
        { at: zA(1203.5), title: '头落在文件里', text: '三道色和 buf 的格子一一对应：校验和 4、长度 2、类型 1。' },
        { at: [zxA(1207) + 0.65, FT + 0.1, ZR[1] + ZLA - SG / 2], title: '1207', text: '头占 1200–1206，数据要从 1207 开始。' },
      ] },
    { title: '再交数据，然后 Flush',
      text: '第二次 Append 把 35 字节的数据原样交出去，落在 1207–1241。头和数据分两次交，数据直接从调用方那块内存拿，不用先和头拼到一起。随后 Flush：让文件对象把自己攒着的缓冲交给操作系统。这不等于落盘——要不要等磁盘写完（Sync）由调用方决定，这次三个 Put 都没要求。',
      code: ['db/log_writer.cc', 100, 104],
      state: { ...A3, zd: 1, piece: [[1200, 1242]], flush: 1 },
      notes: [
        { at: [zxA(1224.5), FT + 0.26, ZR[1] + ZD / 2], title: '数据原样进去', text: '日志里的一条记录 = 7 字节的头 + 原样的数据，没有别的。' },
        { at: [6.9 - 3.1, FT + 0.1, ZR[1] + ZLB - SG / 2], title: 'Flush', text: '每写一段都 Flush 一次：字节到了操作系统手里，进程自己崩了也不会丢（整机断电另说）。' },
        { at: onRow(0, 1242), title: '按比例只有这么点', text: '同一条记录在按真实比例的块上只有头发丝宽，就压在套环底下。' },
      ] },
    { title: '记下写到哪了',
      text: 'block_offset_ 加上 7 + 35 = 42，变成 1242：下一条记录从这里接着写。回到 AddRecord，ptr 往后挪 35，left 减到 0，循环结束，这条记录写完了。',
      code: ['db/log_writer.cc', 106, 106],
      state: { ...A0, fl: 35, end: true, type: 1, buf: BUF3, bo: [0, 1242], zbo: 1242, zh: 1, zd: 1, piece: [[1200, 1242]], ptr: 1, left: 'left = 0', begin: false },
      notes: [
        { at: zA(1242), title: '套环挪了 42 格', text: '放大条上看得清：从 1200 挪到 1242。上面按比例的那条上它几乎没动。' },
        { at: tongueAt(0, 1242), title: 'block_offset_ = 1242', text: '只增不减；它只在块里计数，到了块尾才归零。' },
        { at: sliceAt(35), title: 'ptr 到头了', text: 'left = 0，do…while 的条件不成立，退出。' },
      ] },
    { title: '另一个例子：一条大记录',
      text: '换一个场面（和上面那条无关）：要写的记录有 40000 字节，而当前块已经写到 30768，只剩 2000。扣掉头，avail = 1993，比 left 小，所以这一段只能写 1993 字节。end 为假（后面还有），begin 为真 → 类型是 FIRST：一条被切开的记录的第一段。',
      code: ['db/log_writer.cc', 59, 67],
      state: { ...B0, bo: [0, 30768], free: [0, 30768, 1], cap: { 0: ['avail = 2000 − 7 = 1993，比 left 小', 31768] }, ptr: 0, left: 'left = 40000', begin: true, end: false, fl: 1993, type: 2 },
      notes: [
        { at: onRow(0, 31900, 0.2), title: '只剩这么一截', text: '墨色是留给头的 7 字节（画宽了），橙色是 avail：1993 字节。' },
        { at: brd(-5.8, 2.5), title: 'end = false', text: 'left 是 40000，fragment_length 是 1993，不相等：写完这一段还没完。' },
        { at: brd(lampX(2), 1.7), title: 'FIRST', text: 'begin 为真、end 为假。' },
      ] },
    { title: '写出 FIRST，这一块满了',
      text: '和刚才一样造头、交头、交数据：头里的长度是 1993（c9 07），类型是 2，校验和只管这一段。block_offset_ 变成 30768 + 7 + 1993 = 32768，正好到块尾。回到循环：ptr 往后挪 1993，left 剩 38007，begin 改成假——后面的段都不再是第一段。left 还大于 0，再来一圈。',
      code: ['db/log_writer.cc', 74, 78],
      state: { ...B0, bo: [0, 32768], piece: [FIRST], cap: { 0: ['FIRST：头 7 + 数据 1993，这一块满了', 31768, PALE] }, ptr: 1993 / 40000, done: 1, left: 'left = 38007', begin: false, end: false, fl: 1993, type: 2, buf: ['··', '··', '··', '··', 'c9', '07', '02'] },
      notes: [
        { at: onRow(0, 31768), title: '第一段', text: '每一段都是一条完整的物理记录：自己的头、自己的校验和。' },
        { at: [XSL + SLW * 1993 / 40000, FT + 0.3, ZSRC - SRCD / 2], title: 'ptr 挪了 1993', text: '红色是已经写出去的部分，后面还有 38007 字节。' },
        { at: cellAt(1.5), title: '校验和画成 ··', text: '这条记录的内容是随便举的，算不出真的校验和，所以没印数。' },
      ] },
    { title: '第二圈：换新块',
      text: '又算 leftover：32768 − 32768 = 0，小于 7，进到换块的分支。leftover 是 0，没有空隙要填，直接把 block_offset_ 归零。Writer 并不真的“翻页”：文件照样往后追加，只是它自己的计数从 0 重新数，文件里新的一块就从这里开始。',
      code: ['db/log_writer.cc', 44, 54],
      state: { ...B0, rows: 2, bo: [1, 0], piece: [FIRST], cap: { 0: ['leftover = 0，小于 7 → 换新块', 31768] }, ptr: 1993 / 40000, done: 1, left: 'left = 38007', begin: false },
      notes: [
        { at: tongueAt(1, 0), title: 'block_offset_ = 0', text: '套环跳到下一块的开头。两块在文件里首尾相接，这里折成两行画。' },
        { at: capAt(0, 31768), title: 'leftover = 0', text: '上一段正好写到块尾，所以这次不用补 0。' },
      ] },
    { title: '整块都装不完：MIDDLE',
      text: '新块是空的，avail = 32768 − 0 − 7 = 32761，可 left 还有 38007，这一段只能写 32761，正好占满整块。begin 为假，end 也为假 → MIDDLE：既不是第一段也不是最后一段。写出去之后 block_offset_ 又到了 32768，left 剩 5246。',
      code: ['db/log_writer.cc', 59, 72],
      state: { ...B0, rows: 2, bo: [1, 32768], piece: [FIRST, [0, 32768]], cap: { 0: C_FIRST, 1: ['MIDDLE：头 7 + 数据 32761，占满整块', 16384, PALE] }, ptr: 34754 / 40000, done: 2, left: 'left = 5246', begin: false, end: false, fl: 32761, type: 3, buf: ['··', '··', '··', '··', 'f9', '7f', '03'] },
      notes: [
        { at: onRow(1, 12000), title: '中间的一段', text: '一段最多 32761 字节，长度用两个字节存，装得下（0x7ff9 → f9 7f）。' },
        { at: brd(lampX(3), 1.7), title: 'MIDDLE', text: 'begin 和 end 都为假。记录再长，中间也只是更多的 MIDDLE。' },
      ] },
    { title: '第三圈：收尾的 LAST',
      text: '照此类推：leftover 又是 0，再换一块；avail = 32761，left 只剩 5246，放得下，fragment_length = 5246，end 为真 → LAST。写完 block_offset_ = 7 + 5246 = 5253，left = 0，循环结束。一条 40000 字节的记录变成了三段，读的时候按 FIRST → MIDDLE → LAST 拼回去。',
      code: ['db/log_writer.cc', 68, 78],
      state: { ...B0, rows: 3, bo: [2, 5253], piece: [FIRST, [0, 32768], [0, 5253]], cap: { 0: C_FIRST, 1: ['MIDDLE：头 7 + 数据 32761', 16384, PALE], 2: ['LAST：头 7 + 数据 5246', 17700, PALE] }, ptr: 1, done: 3, left: 'left = 0', begin: false, end: true, fl: 5246, type: 4, buf: ['··', '··', '··', '··', '7e', '14', '04'] },
      notes: [
        { at: onRow(2, 2626), title: '最后一段', text: '1993 + 32761 + 5246 = 40000。三个头一共多占了 21 字节。' },
        { at: tongueAt(2, 5253), title: '后面接着写', text: '下一条记录从 5253 开始，不会另起一块。' },
        { at: brd(lampX(4), 1.7), title: 'LAST', text: 'begin 为假、end 为真。' },
      ] },
    { title: '边角：块尾不到 7 字节',
      text: '再看一个边角（又是另举的）：假如前面的记录写完后 block_offset_ 停在 32765，块里只剩 3 个字节。下一条记录来的时候 leftover = 3，小于 7，放不下一个头，而头不能被块的边界切开。于是先往文件里补 3 个 0 把这一块填满（读的时候跳过），block_offset_ 归零，从新块的开头写。所以块尾永远不会留下 1 到 6 字节没人管的空隙。',
      code: ['db/log_writer.cc', 46, 54],
      state: { mode: 'T', rows: 2, bo: [1, 0] },
      notes: [
        { at: [XTB - 1.5 * UZ, FT + 0.34, ZR[2] - ZD / 2], title: '补上的 3 个 0', text: '代码里那个全是 0 的字面量有 6 个字节，按 leftover 取前几个：空隙最多也就 6 字节。' },
        { at: [XTB + 3.5 * UZ, FT + 0.3, ZR[2] - ZD / 2], title: '头落在新块里', text: '半透明的三格：下一段的头整个放进新块。' },
        { at: [-4.5 - 5.3, FT + 0.1, ZR[2] + ZLA - SG / 2], title: '正好剩 7 呢', text: '7 不小于 7，不换块：会写出一个只有头、数据长度为 0 的 FIRST，数据全部放到后面的块里。' },
      ] },
  ];
  steps.forEach((s) => set(s.state, false));   // 把每一步用到的字先造出来
  set(steps[0].state, false);

  return {
    group, size: [W, D], height: 1.2,
    title: '批次怎么变成日志里的一条记录',
    intro: '先看合并后的批次（序号 101，kiwi / fig / lime，共 35 字节）怎么变成 000041.log 里的一条记录；再另举一条 40000 字节的大记录，看块里放不下时怎么切成三段。橙色的套环和牌子都是代码里的变量。',
    steps, set,
  };
}
