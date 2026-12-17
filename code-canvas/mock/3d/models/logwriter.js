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
//   最后面一条横幅      现在演的是哪个例子：例一（全局示例数据里的那一批）/ 例二（另举的大记录）/ 假设（块尾只剩 3 字节）
//   按真实比例的块      一条 = 一个块 kBlockSize = 32768 字节，刻度每 4096 一道；例二里前面再排出下一块、     db/log_format.h:27
//                     再下一块（文件里它们首尾相接，这里像一行行字那样折下来画）
//   套环 + 深灰名牌     block_offset_：当前块里已经写到哪；这一步挪动时套环变橙                         db/log_writer.h:43, log_writer.cc:106
//   橙色半透明的一段    leftover（块里还空着的）；前端让出头的 7 字节以后是 avail                         db/log_writer.cc:44, 59
//   放大条 + 引出框     35 字节在按比例的块上只有 0.02 宽，所以把 block_offset_ 附近另画一条，一格 1 字节；
//                     块上原位置套一个小框，两条引线连到放大条外的大框。"假设"里换成块的交界的放大条
//   头的三段           零件红色的深 / 正 / 浅 = 校验和 4 / 长度 2 / 类型 1；第一次出现时后面贴着说明        db/log_writer.cc:88–96
//   深灰托盘 dest_      Writer 手里的文件对象。默认实现先把收到的字节存在自己的缓冲里，Flush 才交给系统    db/log_writer.h:42, util/env_posix.cc:293–303, 354–358
//   墨色算式牌          一次比较 / 计算的结果，下一步就收                                               db/log_writer.cc:46, 60, 63, 94–95
//   7 个格子           char buf[kHeaderSize]：[0..3] 校验和、[4][5] 长度、[6] 类型（例一里才画）           db/log_writer.cc:88–96
//   纸色的一条 + ptr    要写的内容（Slice）和 ptr、left；crc 是 EmitPhysicalRecord 的局部变量             db/log_writer.cc:35–36, 75–76, 94
//   最前面一排名牌      begin / fragment_length / end，以及 type 的四块灯（当前那块亮）                   db/log_writer.cc:42, 60–72
//
// 颜色照规程第十一节：橙 = 这一步读写 / 挪动的；金 = 算定的值（亮着的 type 灯）；墨 = 算式牌；深灰白字 = 变量名牌，
// 这一步刚赋值的名牌外面套一圈橙边；半透明 + 虚线边 = 还没有 / 假设。"假设"两步给整个场景描一圈虚线边，横幅以"假设："开头。
// 头的三段用零件主色（红）的深浅，不用金和墨。按真实比例的块上：红 = 这次写进去的记录，灰 = 之前的记录。
// 没用到的东西先不出现：buf 到造头才出现，dest_ 到第一次 Append 才出现，名牌到第一次赋值才出现；
// fragment_length / end / type 是循环体里的局部量，新一圈算出来之前不画。
//
// 数据：规程里的全局示例数据。合并后的批次 = 12（序号 101、条数 3）+ kiwi 8 + fig 7 + lime 8 = 35 字节
// （db/write_batch.cc:5–14、98–103：一条 Put = 类型 1 + 键长 1 + 键 + 值长 1 + 值）。
// 校验和是真的：crc32c(01 + 那 35 字节) = 0x8a315c91，Mask 后 0x5ba5ff3a。
// 例二（40000 字节、从只剩 2000 的地方写起）和最后的假设（停在 32765）是另举的，横幅和文字里都明说。
// 状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, root = new THREE.Group(), group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK, LGREY = '#e9ecef';
  const TAG = '#495057', OLDC = '#adb5bd', LINE = '#6c757d';   // 名牌；之前的记录；引出框和虚线
  const HC = [K.shade(color, 0.5), color, K.shade(color, 1.45)];   // 头的三段：校验和 / 长度 / 类型
  const FIELD = [HC[0], HC[0], HC[0], HC[0], HC[1], HC[1], HC[2]], TYPES = ['FULL', 'FIRST', 'MIDDLE', 'LAST'];

  // 尺寸。下面的坐标都是 group 自己的（group 比地板中心靠前 OZ，给最后面的横幅让位置）；标注和取景最后统一加上 OZ
  const W = 20.4, D = 12, OZ = 0.4, FT = 0.12, TH = 0.1, PH = 0.14, SG = 0.72;   // 地板；托盘厚；记录厚（矮，不挡后面的字）；牌子的深（字高约 0.37）
  const BLOCK = 32768, XS0 = -8.4, LS = 17.4, xb = (b) => XS0 + (b / BLOCK) * LS;   // 按真实比例的块：字节 → x
  const ZR = [-4.3, -1.9, 0.5], SD = 0.8, HW = 0.22;                   // 三块各自的 z；条的深；头画多宽（夸大了）
  const LA = SD / 2 + 0.04 + SG / 2, LB = LA + SG + 0.04;              // 每一块前面的两条字道：名牌、说明牌
  const UZ = 0.3, XZ0 = -9, ZD = 0.9, ZLA = ZD / 2 + 0.04 + SG / 2, ZBK = -ZLA;   // 放大条：一格多宽、起点、深；它前面、后面各一条字道
  const zxA = (b) => XZ0 + (b - 1192) * UZ;                            // 例一的放大条：字节 → x
  const GAP = 0.4, xT = (b) => XZ0 - GAP / 2 + (b - 32728) * UZ, xN = (b) => XZ0 + GAP / 2 + (40 + b) * UZ;   // 交界的放大条：这一块 / 下一块的字节 → x
  const ZDEST = -0.2, DD = 0.8;                                        // dest_ 的托盘
  const ZSRC = 1.6, SRCD = 1.3, ZLS = ZSRC + SRCD / 2 + 0.04 + SG / 2, ZBRD = ZLS + SG + 0.2, BZ = 1.6;   // 工作台（例一的位置）；例二整体往前挪 BZ
  const XBUF = -9.9, CW = 0.9, XSL = -2.2, UB = 0.3, SLW = 35 * UB, XSC = XSL + SLW / 2;
  const BX = { begin: -8.65, end: -5.8, fl: -1.7 }, lampX = (t) => 3.25 + (t - 1) * 1.76, XZL = -2.4;   // 名牌各自的 x；“放大”说明牌的 x

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ink = (t, w, d, o) => { const m = K.silk(t, w, d, o); m.renderOrder = 2; return m; };   // 字画在半透明的东西之后，不被它盖淡
  const UNIT = new THREE.BoxGeometry(1, 1, 1);
  UNIT.translate(0, 0.5, 0);
  // 一根平放的细条：从 (xa, za) 到 (xc, zc)，底面离地 y
  function line(parent, xa, za, xc, zc, y, col = LINE, t = 0.07, h = 0.04) {
    const len = Math.hypot(xc - xa, zc - za), m = put(parent, K.solid(UNIT, col, { edges: false }), (xa + xc) / 2, y, (za + zc) / 2);
    m.scale.set(len + t, h, t);
    m.rotation.y = -Math.atan2(zc - za, xc - xa);
    m.castShadow = false;
    return m;
  }
  // 虚线边：沿 w × d 的四条边排一圈短划，离地 y
  function dashes(w, d, y, col = LINE, t = 0.05, seg = 0.18, gap = 0.12) {
    const g = new THREE.Group();
    const run = (len, alongX, fixed) => {
      const n = Math.max(1, Math.round((len + gap) / (seg + gap))), s = (len - (n - 1) * gap) / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + s / 2 + i * (s + gap), m = put(g, K.solid(UNIT, col, { edges: false }), alongX ? c : fixed, y, alongX ? fixed : c);
        m.scale.set(alongX ? s : t, 0.03, alongX ? t : s);
      }
    };
    run(w, true, -d / 2); run(w, true, d / 2); run(d, false, -w / 2); run(d, false, w / 2);
    return noShadow(g);
  }
  // 还没有的东西：半透明 + 虚线边
  function ghostBox(w, h, d, col) {
    const g = new THREE.Group();
    put(g, K.box(w, h, d, col, 0.02, { opacity: 0.35, edges: false }), 0, 0, 0);
    put(g, dashes(w, d, h + 0.005), 0, 0, 0);
    return g;
  }
  // 橙边：套在一块牌子外面，表示"这一步刚写了它"
  function rim(w, d) {
    const g = new THREE.Group(), t = 0.07, h = 0.13;
    const mk = (bw, bd, x, z) => put(g, K.box(bw, h, bd, CALL, 0.02, { edges: false }), x, 0, z);
    mk(w + 2 * t, t, 0, -d / 2 - t / 2); mk(w + 2 * t, t, 0, d / 2 + t / 2); mk(t, d, -w / 2 - t / 2, 0); mk(t, d, w / 2 + t / 2, 0);
    return noShadow(g);
  }
  // 一块会换字的字：say(一行或几行, 字色)。每种字只造一次
  function words(w, d) {
    const g = new THREE.Group(), cache = {};
    let shown = null;
    g.say = (text, col = INK) => {
      const lines = text == null || text === '' ? [] : [].concat(text), key = lines.join('\n') + '|' + col, n = lines.length;
      if (key === shown) return;
      if (shown != null) cache[shown].forEach((m) => { m.visible = false; });
      if (!cache[key]) cache[key] = lines.map((t, i) => put(g, ink(t, w, d / n, { ink: col }), 0, 0, (i - (n - 1) / 2) * d / n));
      cache[key].forEach((m) => { m.visible = true; });
      shown = key;
    };
    return g;
  }
  // 一块印着字的牌子，原点在底面中心；say(字, 底色, 套不套橙边) 可以换字换色
  function sign(w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, body = put(g, K.box(w, h, d, col, o.r ?? 0.05), 0, 0, 0);
    const txt = put(g, words(w - 0.12, d - 0.06), 0, h + 0.012, 0), hot = put(g, rim(w, d), 0, 0, 0);
    let now = col;
    hot.visible = false;
    g.say = (text, c = col, on = false) => {
      if (c !== now) { K.paint(body, c); now = c; }
      txt.say(text, K.inkOn(c));
      hot.visible = on;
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
  // 套环：变量此刻指着的位置，环的正中就是那个位置。平时中性灰，这一步挪动时涂橙。做得矮，免得挡住它后面的字
  const belt = (depth, h = 0.28) => K.box(0.14, h, depth, IRON, 0.04);
  // 橙色的框：描在一块东西顶面的四条边上，表示"这一步正在读或写它"。原点在那块东西的底面中心
  function outline(w, d, y) {
    const g = new THREE.Group(), t = 0.09, mk = (bw, bd, x, z) => put(g, K.box(bw, 0.05, bd, CALL, 0.02, { edges: false }), x, y, z);
    mk(w, t, 0, -d / 2 + t / 2); mk(w, t, 0, d / 2 - t / 2); mk(t, d, -w / 2 + t / 2, 0); mk(t, d, w / 2 - t / 2, 0);
    return noShadow(g);
  }
  // 头的三段：校验和 4 + 长度 2 + 类型 1，原点在这 7 个字节的正中
  function header(h, opt) {
    const g = new THREE.Group();
    let x = -3.5 * UZ;
    [4, 2, 1].forEach((nb, i) => { put(g, K.box(nb * UZ - 0.03, h, ZD - 0.1, HC[i], 0.02, opt), x + nb * UZ / 2, 0, 0); x += nb * UZ; });
    return g;
  }
  const ghostHead = (h) => { const g = header(h, { opacity: 0.35, edges: false }); put(g, dashes(7 * UZ - 0.03, ZD - 0.1, h + 0.005), 0, 0, 0); return g; };
  // 放大条的托盘：从 x0 起 n 个字节，后沿每个字节一道刻度
  function tray(g, x0, n, col = STEEL, depth = ZD) {
    put(g, K.box(n * UZ + 0.12, TH, depth, col, 0.04), x0 + n * UZ / 2, 0, 0);
    for (let i = 0; i <= n; i++) put(g, K.box(0.03, 0.03, 0.06, INK, 0.008, { edges: false }), x0 + i * UZ, 0, -depth / 2 - 0.04);
  }
  // 放大的引出框：块上原位置套一个小框，放大条外围一个大框，两条引线连起来，中间铺一片浅色
  function callout(px, x0, x1) {
    const g = new THREE.Group(), zs = ZR[0], hw = 0.3, hs = SD / 2 + 0.16, zt = ZR[1], ht = ZD / 2 + 0.14;
    const ax = x0 - 0.2, bx = x1 + 0.2, zb = zt - ht;
    const frame = (cx, cz, fw, fd, h) => {
      line(g, cx - fw / 2, cz - fd / 2, cx + fw / 2, cz - fd / 2, 0, LINE, 0.08, h); line(g, cx - fw / 2, cz + fd / 2, cx + fw / 2, cz + fd / 2, 0, LINE, 0.08, h);
      line(g, cx - fw / 2, cz - fd / 2, cx - fw / 2, cz + fd / 2, 0, LINE, 0.08, h); line(g, cx + fw / 2, cz - fd / 2, cx + fw / 2, cz + fd / 2, 0, LINE, 0.08, h);
    };
    frame(px, zs, 2 * hw, 2 * hs, 0.24);                 // 小框：比块高一截，套住原位置
    frame((ax + bx) / 2, zt, bx - ax, 2 * ht, 0.06);     // 大框：围着放大条
    line(g, px - hw, zs + hs, ax, zb, 0.004, LINE, 0.08); line(g, px + hw, zs + hs, bx, zb, 0.004, LINE, 0.08);
    const sh = new THREE.Shape();
    sh.moveTo(px - hw, -(zs + hs)); sh.lineTo(px + hw, -(zs + hs)); sh.lineTo(bx, -zb); sh.lineTo(ax, -zb);
    const geo = new THREE.ShapeGeometry(sh);
    geo.rotateX(-Math.PI / 2);
    put(g, K.solid(geo, PAPER, { opacity: 0.6, edges: false }), 0, 0.002, 0);
    return noShadow(g);
  }

  // ── 地板、横幅；"假设"时整个场景描一圈虚线边
  root.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  root.add(K.at(group, 0, 0, OZ));
  const ZBAN = ZR[0] - SD / 2 - 0.82 - 0.45, banner = put(group, sign(13.6, 0.8, PAPER), -3.3, FT, ZBAN);
  const sceneDash = put(group, dashes(W - 0.3, D - 0.3, 0.004, TAG, 0.1, 0.5, 0.3), 0, FT, -OZ);

  // ── 按真实比例的块，三条（后两条只在例二里出现）
  const rows = [['FIRST', 30768, 32768, 1], ['MIDDLE · 头 7 + 数据 32761', 0, 32768, 7], ['LAST', 0, 5253, 2.4]].map(([nm, na, nb, nw], r) => {
    const g = put(group, new THREE.Group(), 0, FT, ZR[r]);
    put(g, K.box(LS + 0.12, TH, SD, STEEL, 0.04), XS0 + LS / 2, 0, 0);
    for (let i = 0; i <= 8; i++) put(g, K.box(0.05, 0.03, i % 2 ? 0.08 : 0.14, INK, 0.01, { edges: false }), xb(i * 4096), 0, -SD / 2 - (i % 2 ? 0.05 : 0.08));
    const cap = put(g, sign(1.5, SD, PAPER), XS0 - 0.95, 0, 0);
    const head = put(g, K.box(HW, PH, SD - 0.08, HC[0], 0.02), 0, TH, 0), data = put(g, bar(PH, SD - 0.08, color), 0, TH, 0);
    const name = put(g, ink(nm, nw, SD - 0.14, { ink: '#ffffff' }), (xb(na) + xb(nb)) / 2, TH + PH + 0.012, 0);
    const note = put(g, sign(8.4, SG, TAG), 0, 0, LB);
    return { g, cap, head, data, name, note };
  });
  [0, 8192, 16384, 24576, 32768].forEach((v) => put(group, ink(String(v), 1.6, 0.62), xb(v) + (v === BLOCK ? 0.3 : 0), FT + 0.012, ZR[0] - SD / 2 - 0.47));
  const old = put(rows[0].g, bar(PH - 0.02, SD - 0.08, OLDC), XS0, TH, 0);
  const oldText = put(rows[0].g, ink('前面已经写进来的记录', 6, SD - 0.2), xb(15384), TH + PH - 0.008, 0);
  // leftover / avail：盖在空着的那一段上；avail 时前端那一小块是留给头的位置
  const free = put(group, bar(0.05, SD - 0.08, CALL, { opacity: 0.45 }), 0, FT + TH, 0);
  const slot = put(group, K.box(HW, 0.07, SD - 0.08, HC[0], 0.02, { opacity: 0.5 }), 0, FT + TH, 0);
  // block_offset_
  const ring = put(group, new THREE.Group(), 0, FT, 0), ringBelt = put(ring, belt(SD + 0.26), 0, 0, 0);
  const tongue = put(ring, sign(4.9, SG, TAG), 0, 0, LA);

  // ── 例一的放大条：文件里 block_offset_ = 1200 附近，一格 1 字节
  const zoomA = put(group, new THREE.Group(), 0, FT, ZR[1]);
  tray(zoomA, XZ0, 60);
  put(zoomA, K.box(8 * UZ - 0.03, PH - 0.02, ZD - 0.1, OLDC, 0.02), zxA(1196), TH, 0);
  put(zoomA, ink('前一条记录', 8 * UZ - 0.2, 0.62), zxA(1196), TH + PH - 0.008, 0);
  const zGhost = put(zoomA, ghostHead(PH - 0.02), zxA(1203.5), TH, 0);
  const zGhostD = put(zoomA, ghostBox(35 * UZ - 0.03, PH - 0.02, ZD - 0.1, PAPER), zxA(1224.5), TH, 0);
  const zHead = put(zoomA, header(PH), zxA(1203.5), TH, 0);
  const zData = put(zoomA, new THREE.Group(), zxA(1224.5), TH, 0);
  put(zData, K.box(35 * UZ - 0.03, PH, ZD - 0.1, PAPER, 0.02), 0, 0, 0);
  put(zData, ink('数据 35 字节：序号 101 · 条数 3 · kiwi · fig · lime', 35 * UZ - 0.4, 0.64), 0, PH + 0.012, 0);
  const zMarks = [1200, 1207, 1242].map((b) => put(zoomA, sign(1.3, SG, PAPER, { text: String(b) }), zxA(b), 0, ZLA));
  const zRing = put(zoomA, belt(ZD + 0.26), 0, 0, 0);
  const zFree = put(zoomA, bar(0.05, ZD - 0.1, CALL, { opacity: 0.45 }), 0, TH, 0);   // leftover / avail 在放大条上的样子
  const flush = put(zoomA, sign(8.4, SG, PAPER), zxA(1224.5), 0, ZLA);
  flush.say('Flush()：缓冲里的 42 字节交给操作系统', PAPER, true);
  // 头三段的说明：头第一次出现起贴在放大条后面，从左到右的次序、颜色都和三段一一对应
  const key = put(zoomA, new THREE.Group(), 0, 0, 0);
  [['校验和 4', 1.75, -6.75], ['长度 2', 1.45, -5.12], ['类型 1', 1.45, -3.62]].forEach(([t, w, x], i) => put(key, sign(w, SG, HC[i], { text: t }), x, 0, ZBK));
  const zoomLabel = put(group, sign(4.6, SG, PAPER, { text: '放大：下面一格 = 1 字节' }), XZL, FT, ZR[0] + LA);
  const lensA = put(group, callout(xb(1200), XZ0, XZ0 + 60 * UZ), 0, FT, 0);

  // ── "假设"的放大条：块的交界。左边是这一块的最后 40 字节，右边是下一块开头的 20 字节，中间断开一道
  const zoomT = put(group, new THREE.Group(), 0, FT, ZR[1]);
  tray(zoomT, xT(32728), 40); tray(zoomT, xN(0), 20);
  put(zoomT, K.box(37 * UZ - 0.03, PH - 0.02, ZD - 0.1, OLDC, 0.02), xT(32746.5), TH, 0);
  put(zoomT, ink('前面的记录，写到 32765 为止', 8, 0.62), xT(32746.5), TH + PH - 0.008, 0);
  const tGhostZ = put(zoomT, new THREE.Group(), xT(32766.5), TH, 0);
  for (let i = -1; i <= 1; i++) put(tGhostZ, ghostBox(UZ - 0.06, PH - 0.02, ZD - 0.1, IRON), i * UZ, 0, 0);
  const tGhostH = put(zoomT, ghostHead(PH - 0.02), xN(3.5), TH, 0);
  put(zoomT, ink('下一块的开头', 3.2, 0.62), xN(14), TH + 0.012, 0);
  put(zoomT, K.box(0.06, 0.2, ZD + 0.5, TAG, 0.02, { edges: false }), XZ0 + 40 * UZ, 0, -0.1);
  put(zoomT, sign(1.9, SG, PAPER, { text: '块边界' }), XZ0 + 40 * UZ, 0, ZBK);
  const zoomLabelT = put(group, sign(9.6, SG, PAPER, { text: '放大：这一块的末尾和下一块的开头，一格 1 字节' }), 2.4, FT, ZR[0] + LA);
  const lensT = put(group, callout(xb(32765), xT(32728), xN(20)), 0, FT, 0);

  // ── dest_：Writer 手里的文件对象。深灰托盘是它的缓冲，和上面放大条同一个比例、上下对齐
  const dest = put(group, new THREE.Group(), 0, FT, ZDEST);
  tray(dest, XZ0, 60, IRON, DD);
  put(dest, ink('dest_', 2.1, 0.66, { ink: '#ffffff' }), XZ0 + 1.15, TH + 0.012, 0);
  put(dest, ink('文件对象的缓冲', 2.8, 0.66, { ink: '#ffffff' }), -XZ0 - 1.45, TH + 0.012, 0);
  const dHead = put(dest, header(PH), zxA(1203.5), TH, 0);
  const dData = put(dest, new THREE.Group(), zxA(1224.5), TH, 0);
  put(dData, K.box(35 * UZ - 0.03, PH, DD - 0.1, PAPER, 0.02), 0, 0, 0);
  put(dData, ink('数据 35 字节（原样）', 6, 0.6), 0, PH + 0.012, 0);
  const dZero = put(dest, new THREE.Group(), xT(32766.5), TH, 0);
  for (let i = -1; i <= 1; i++) {
    put(dZero, K.box(UZ - 0.04, PH, DD - 0.1, PAPER, 0.02), i * UZ, 0, 0);
    put(dZero, ink('0', UZ - 0.02, 0.6), i * UZ, PH + 0.012, 0);
  }

  // ── 算式牌：两行用小的；三行的只在例二里用（那里 buf 不画，工作台左边空着，牌子可以大些）；放在这一步镜头的边上，下一步就收
  const calc2 = put(group, sign(6.6, 1.2, INK), 0, FT, 0), calc3 = put(group, sign(7.4, 2.1, INK), 0, FT, 0);

  // ── 工作台：buf、要写的内容、几个局部变量。例一里紧挨着 dest_，例二里整体往前挪，给后两块让地方
  const bench = put(group, new THREE.Group(), 0, FT, 0);
  // buf[7]：7 个格子，没填的浅灰；刚写 / 正在读的格子套橙边
  const bufG = put(bench, new THREE.Group(), XBUF + CW * 3.5, 0, ZSRC);
  const cells = FIELD.map((c, i) => {
    const g = put(bufG, new THREE.Group(), CW * (i - 3), 0, 0);
    const lit = put(g, outline(CW - 0.04, SRCD + 0.02, 0.2), 0, 0, 0);
    const empty = put(g, K.box(CW - 0.06, 0.1, SRCD, LGREY, 0.04), 0, 0, 0);
    const full = put(g, K.box(CW - 0.06, 0.2, SRCD, c, 0.04), 0, 0, 0);
    const idx = put(g, words(CW - 0.1, 0.56), 0, 0, -SRCD / 4), val = put(g, words(CW - 0.14, 0.68), 0, 0.212, SRCD / 4 - 0.02);
    return { lit, empty, full, idx, val, ink: K.inkOn(c) };
  });
  [['buf[0..3] 校验和', 0, 4], ['长度', 4, 2], ['类型', 6, 1]].forEach(([t, i, nb]) =>
    put(bufG, sign(nb * CW - 0.08, SG, PAPER, { text: t }), CW * (i + nb / 2 - 3.5), 0, ZLS - ZSRC));
  // 要写的内容：35 字节的批次（例一）/ 40000 字节的大记录（例二），ptr 和 left；crc 是 EmitPhysicalRecord 的局部变量
  const hiA = put(bench, outline(SLW + 0.02, SRCD + 0.02, 0.14), XSC, 0, ZSRC);
  const slice = put(bench, new THREE.Group(), XSC, 0, ZSRC);
  [[8, '序号 101', LGREY], [4, '条数 3', LGREY], [8, 'kiwi = 7', PAPER], [7, 'fig = 3', PAPER], [8, 'lime = 9', PAPER]].reduce((x, [nb, t, c]) => {
    put(slice, sign(nb * UB - 0.04, SRCD, c, { h: 0.14, text: [t, nb + ' 字节'] }), x + nb * UB / 2 - SLW / 2, 0, 0);
    return x + nb * UB;
  }, 0);
  const rec = put(bench, new THREE.Group(), XSC, 0, ZSRC);
  put(rec, K.box(SLW, 0.1, SRCD, PAPER, 0.04), 0, 0, 0);
  put(rec, ink('另一条记录 · 40000 字节 · 红色 = 已经写出去的', SLW - 0.3, 0.62), 0, 0.112, SRCD / 4);
  put(rec, K.box(SLW - 0.1, 0.06, 0.5, LGREY, 0.03), 0, 0.1, -SRCD / 4);
  const done = [[0, 1993], [1993, 34754], [34754, 40000]].map(([a, b]) =>
    put(rec, K.box((b - a) / 40000 * (SLW - 0.1) - 0.03, 0.16, 0.5, color, 0.02), ((a + b) / 80000 - 0.5) * (SLW - 0.1), 0.1, -SRCD / 4));
  const ptr = put(bench, new THREE.Group(), 0, 0, ZSRC), ptrBelt = put(ptr, belt(SRCD + 0.24), 0, 0, 0);
  const ptrTag = put(ptr, sign(1.3, SG, TAG, { text: 'ptr' }), 0.75, 0, ZLS - ZSRC);
  const left = put(bench, sign(3.4, SG, TAG), 0, 0, ZLS);
  const crc = put(bench, sign(4.0, SG, TAG), 4.75, 0, ZLS);
  // 最前面一排：begin / end / fragment_length / type
  const bBegin = put(bench, sign(2.9, SG, TAG), BX.begin, 0, ZBRD), bEnd = put(bench, sign(2.5, SG, TAG), BX.end, 0, ZBRD);
  const bLen = put(bench, sign(5.4, SG, TAG), BX.fl, 0, ZBRD);
  const typeG = put(bench, new THREE.Group(), lampX(2.5), 0, ZBRD);
  put(typeG, sign(1.1, SG, TAG, { text: 'type' }), 1.7 - lampX(2.5), 0, 0);
  const lamps = TYPES.map((t, i) => put(typeG, sign(1.7, SG, STEEL), lampX(i + 1) - lampX(2.5), 0, 0));

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   mode 'A' 例一（默认）| 'B' 例二：大记录切段 | 'T' 假设：块尾只剩 3 字节      rows 画出几块（默认 1）
  //   bo [第几块, 字节]   block_offset_ 的套环（'T' 里用 tb: 'a' 停在 32765 | 'b' 新块的 0，套环画在放大条上）
  //   piece [[起, 止] ×3]  每一块上新写进去的那一段      free [第几块, 起点字节, 0|1]  空着的那一段；1 = 前端先让出头，剩下的是 avail
  //   cap { 块号: [字, 放在哪个字节下面, 'v' 变量名牌 | 'V' 这一步刚算的变量名牌 | 'd' 说明] }  那一块前面的牌子
  //   zf 放大条上空着的那一段从哪个字节起      zg / zgd 头 / 数据将来位置的虚影      zh / zd 头 / 数据已经进了文件      zbo 放大条上的套环
  //   dv dest_ 的托盘      dh / dd / dz 缓冲里有头 / 数据 / 3 个 0      flush Flush 的牌子      tz / th 交界处：待补的 3 格、下一段头的虚影
  //   calc [x, z, [两三行字]]  算式牌      buf 7 个格子里的字（不给 = buf 不画；例二里不画）      lit [格号]  套橙边的格子      hi 要写的内容套橙边
  //   crc 名牌上的字      ptr 0..1      left 名牌上的字      done 大记录已经写出去几段
  //   brd 最前面一排出现到哪：1 begin，2 加 fragment_length，3 全部      begin / end 真假      fl      type 1..4（没给 = 这一圈还没算，不画）
  //   hot [名字]  这一步刚写 / 刚挪的：left crc begin end fl type（名牌套橙边、灯亮橙）bo ptr（套环涂橙）
  function pose(s) {
    const mode = s.mode || 'A', A = mode === 'A', B = mode === 'B', T = mode === 'T', n = {};
    const [br, bb] = s.bo || [0, 1200], nrow = s.rows || 1, f = s.free, brd = T ? 0 : s.brd || 1;
    n.rx = T ? (s.tb === 'b' ? xN(0) : xT(32765)) : xb(bb); n.rz = T ? ZR[1] : ZR[br]; n.tz = T ? ZLA : LA;
    n.o0 = xb(B ? 30768 : T ? 32765 : 1200);
    n.r1 = nrow >= 2 ? 1 : 0; n.r2 = nrow >= 3 ? 1 : 0;
    [0, 1, 2].forEach((r) => {
      const p = s.piece && s.piece[r];
      n['pv' + r] = p ? 1 : 0; n['pa' + r] = xb(p ? p[0] : 0); n['pb' + r] = xb(p ? p[1] : 0);
      n['cv' + r] = s.cap && s.cap[r] ? 1 : 0;
    });
    n.fv = f ? 1 : 0; n.fx = f ? xb(f[1]) : 0; n.fz = f ? ZR[f[0]] : 0; n.fh = f && f[2] ? 1 : 0;
    n.zA = A ? 1 : 0; n.zT = T ? 1 : 0;
    n.zg = s.zg ? 1 : 0; n.zgd = s.zgd ? 1 : 0; n.zh = s.zh ? 1 : 0; n.zd = s.zd ? 1 : 0; n.zx = zxA(s.zbo || 1200); n.fl = s.flush ? 1 : 0;
    n.key = A && (s.zg || s.zh) ? 1 : 0;
    n.zfv = s.zf ? 1 : 0; n.zfx = zxA(s.zf || 1200);
    n.dv = s.dv ? 1 : 0; n.dh = s.dh ? 1 : 0; n.dd = s.dd ? 1 : 0; n.dz = s.dz ? 1 : 0; n.tgz = s.tz ? 1 : 0; n.tgh = s.th ? 1 : 0;
    n.c2 = s.calc && s.calc[2].length < 3 ? 1 : 0; n.c3 = s.calc && s.calc[2].length >= 3 ? 1 : 0; n.hi = s.hi ? 1 : 0; n.crv = s.crc ? 1 : 0;
    n.bnv = T ? 0 : 1; n.bz = B ? BZ : 0; n.bv = s.buf && !B ? 1 : 0;
    n.sl = A ? 1 : 0; n.rb = B ? 1 : 0; n.px = XSL + (s.ptr || 0) * SLW;
    for (let i = 0; i < 3; i++) n['k' + i] = (s.done || 0) > i ? 1 : 0;
    n.b1 = brd >= 1 && s.begin != null ? 1 : 0; n.b2 = brd >= 2 && s.fl != null ? 1 : 0;
    n.b3 = brd >= 3 ? 1 : 0; n.b3e = brd >= 3 && s.end != null ? 1 : 0;
    return { n, d: { mode, bo: T ? (s.tb === 'b' ? 0 : 32765) : bb, cap: s.cap || {}, calc: s.calc, left: s.left, crc: s.crc, buf: s.buf || [], lit: new Set(s.lit || []),
      side: (s.ptr || 0) > 0.5 ? -1 : 1, begin: s.begin, end: s.end, fl: s.fl, type: s.type || 0, hot: new Set(s.hot || []) } };
  }
  function apply({ n, d }) {
    const B = d.mode === 'B', T = d.mode === 'T', hot = (k) => d.hot.has(k);
    banner.say({ A: '例一：合并后的批次（kiwi / fig / lime），35 字节', B: '例二（另举的）：一条 40000 字节的大记录', T: '假设：前面的记录写完后，块里只剩 3 个字节' }[d.mode]);
    sceneDash.visible = T;
    ring.position.set(n.rx, FT, n.rz);
    K.paint(ringBelt, hot('bo') ? CALL : IRON);
    tongue.position.set(T ? 2.15 : clamp(n.rx, -W / 2 + 2.6, W / 2 - 2.6) - n.rx, 0, n.tz);
    tongue.say('block_offset_ = ' + d.bo, TAG, hot('bo'));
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
      if (c) { row.note.say(c[0], c[2] === 'd' ? PAPER : TAG, c[2] === 'V'); row.note.position.x = clamp(xb(c[1]), -W / 2 + 4.3, W / 2 - 4.3); }
    });
    free.position.z = slot.position.z = n.fz;
    stretch(free, n.fx + HW * n.fh, xb(BLOCK), n.fv);
    slot.position.x = n.fx + HW / 2; slot.visible = n.fv > 0.5 && n.fh > 0.5;

    vis(zoomA, n.zA); lensA.visible = zoomLabel.visible = n.zA > 0.5;
    vis(zGhost, n.zg); vis(zGhostD, n.zgd); vis(zHead, n.zh); vis(zData, n.zd); vis(key, n.key);
    zRing.position.x = n.zx;
    K.paint(zRing, hot('bo') ? CALL : IRON);
    stretch(zFree, n.zfx, -XZ0, n.zfv);
    vis(zMarks[1], n.zh); vis(zMarks[2], n.zd); vis(flush, n.fl);
    vis(zoomT, n.zT); lensT.visible = zoomLabelT.visible = n.zT > 0.5; vis(tGhostZ, n.tgz); vis(tGhostH, n.tgh);
    vis(dest, n.dv); vis(dHead, n.dh); dHead.scale.z *= (DD - 0.1) / (ZD - 0.1); vis(dData, n.dd); vis(dZero, n.dz);
    vis(calc2, n.c2); vis(calc3, n.c3);
    if (d.calc) { const cs = d.calc[2].length >= 3 ? calc3 : calc2; cs.position.set(d.calc[0], FT, d.calc[1]); cs.say(d.calc[2]); }

    vis(bench, n.bnv); bench.position.z = n.bz;
    vis(bufG, n.bv);
    cells.forEach((c, i) => {
      const v = d.buf[i];
      c.full.visible = !!v; c.empty.visible = !v; c.lit.visible = d.lit.has(i);
      c.idx.position.y = (v ? 0.2 : 0.1) + 0.012;
      c.idx.say('[' + i + ']', v ? c.ink : INK); c.val.say(v || '', c.ink);
    });
    vis(slice, n.sl); vis(rec, n.rb); vis(hiA, n.hi * n.sl);
    done.forEach((m, i) => vis(m, n['k' + i]));
    ptr.position.x = n.px; ptrTag.position.x = d.side * 0.75;
    K.paint(ptrBelt, hot('ptr') ? CALL : IRON);
    left.position.x = n.px + d.side * 3.2; vis(left, d.left ? 1 : 0);
    if (d.left) left.say(d.left, TAG, hot('left'));
    vis(crc, n.crv); if (d.crc) crc.say(d.crc, TAG, hot('crc'));
    const flag = (sg, name, label, v, on) => { vis(sg, on); if (v != null) sg.say(label + ' = ' + v, TAG, hot(name)); };
    flag(bBegin, 'begin', 'begin', d.begin, n.b1); flag(bEnd, 'end', 'end', d.end, n.b3e); flag(bLen, 'fl', 'fragment_length', d.fl, n.b2);
    vis(typeG, n.b3);
    lamps.forEach((l, i) => l.say(TYPES[i], d.type === i + 1 ? (hot('type') ? CALL : GOLD) : STEEL));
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

  // ── 小步骤。标注的锚点落在所说的东西的中心（页面会把编号圆点放到旁边的空地上）
  const Y = FT + 0.2;
  const onRow = (r, b) => [xb(b), FT + 0.26, ZR[r]];
  const tongueAt = (r, b) => [clamp(xb(b), -W / 2 + 2.6, W / 2 - 2.6), Y, ZR[r] + LA];
  const capAt = (r, b) => [clamp(xb(b), -W / 2 + 4.3, W / 2 - 4.3), Y, ZR[r] + LB];
  const zA = (b) => [zxA(b), FT + 0.26, ZR[1]], dA = (b) => [zxA(b), FT + 0.26, ZDEST];
  const cellAt = (i, bz = 0) => [XBUF + CW * (i + 0.5), FT + 0.24, ZSRC + bz];
  const srcAt = (k, bz = 0) => [XSL + k * SLW, FT + 0.2, ZSRC + bz];
  const lsAt = (x, bz = 0) => [x, Y, ZLS + bz], brd = (x, bz = 0) => [x, Y, ZBRD + bz];
  const leftAt = (k, bz = 0) => lsAt(XSL + k * SLW + (k > 0.5 ? -3.2 : 3.2), bz);
  const calcAt = (c) => [c[0], Y, c[1]];
  const VZ = (z0, z1, x0 = -10.2, x1 = 10.2) => [x0, z0, x1, z1, 1];   // 取景：[x0, z0, x1, z1, 高]
  const LEFTOVER = ['leftover = 32768 − 1200 = 31568', 20700], AVAIL = ['avail = 31568 − 7 = 31561', 20700];
  const BUF1 = ['', '', '', '', '23', '00', ''], BUF2 = ['', '', '', '', '23', '00', '01'], BUF3 = ['3a', 'ff', 'a5', '5b', '23', '00', '01'];
  const ZC = -0.05;                                                     // 例一里算式牌的字道：放大条和 buf 之间（dest_ 出现之前那里是空的）
  const C3 = [2.9, ZC, ['leftover 31568 对头的 7：不小于', '→ 放得下头，不换块']];
  const C4 = [2.9, ZC, ['left 35 对 avail 31561：left 小', '→ fragment_length = 35']];
  const C5 = [-6.7, ZBRD + 1.2, ['35 对 35：相等 → end = true', 'begin、end 都为真 → FULL']];
  const C6 = [1.0, ZC, ['长度 35 = 0x0023', '低位 23 进 [4]，高位 00 进 [5]']];
  const C7 = [1.0, ZC, ['type = FULL，编号是 1', '→ buf[6] = 01']];
  const C8 = [3.2, ZC, ['crc32c( 类型 01 + 数据 35 字节 )', '→ 0x8a315c91']];
  const C9 = [3.2, ZC, ['循环右移 15 位，再加 0xa282ead8', '0x8a315c91 → 0x5ba5ff3a']];
  const A0 = { bo: [0, 1200], ptr: 0, left: 'left = 35', begin: true };
  const A4 = { ...A0, zg: 1, zgd: 1, brd: 2, fl: 35 };
  const A5 = { ...A4, brd: 3, end: true, type: 1 };                    // 类型定了以后、写进文件以前
  const A10 = { ...A5, buf: BUF3 };                                    // 头造好以后
  const A13 = { ...A0, brd: 3, fl: 35, end: true, type: 1, buf: BUF3, dv: 1, zh: 1, zd: 1, piece: [[1200, 1242]] };   // Flush 以后
  const FIRST = [30768, 32768], MID = [0, 32768];
  const B0 = { mode: 'B', brd: 3 }, P1 = 1993 / 40000, P2 = 34754 / 40000;
  const VEND = VZ(-5.0, -0.6, -1.0, 10.2), VBENCH = VZ(2.2, 5.65), VLOW = VZ(-2.6, 5.65);   // 例二的三种取景：块尾 / 工作台 / 后两块 + 工作台
  const C17 = [4.6, -1.3, ['2000 对头的 7：不小于', '→ 不换块，接着写在这一块']];
  const C18 = [-6.4, ZSRC + BZ + 0.2, ['avail = 2000 − 7 = 1993', 'left 40000 对 1993：放不完 → 写 1993', 'begin 真、end 假 → FIRST']];
  const C21 = [5.9, ZR[0] + (LA + LB) / 2, ['leftover = 32768 − 32768 = 0', '0 对 7：小于 → 换新块；空隙 0，不用补']];
  const C22 = [-6.4, ZSRC + BZ + 0.2, ['新块：avail = 32768 − 0 − 7 = 32761', 'left 38007 对 32761：放不完 → 写 32761', 'begin 假、end 假 → MIDDLE']];
  const C26 = [-1.2, ZDEST + 1.25, ['leftover = 32768 − 32765 = 3', '3 对 7：小于 → 补 3 个 0，换新块']];
  const steps = [
    { title: '一条 35 字节的记录进来',
      text: 'AddRecord 拿到合并好的批次（打包在一起的几条写入）：12 字节的批次头，记着起始序号 101 和条数 3，后面是 kiwi、fig、lime 三条，一共 35 字节。序号是每条写入领到的先后编号。日志文件按 32768 字节一块来排，记位置，Writer 只用一个数 block_offset_：当前块已经写到哪，这里假设是 1200（块内的位置，不是文件里的位置；演示用的假设）。进门先设三个局部变量：ptr 指着还没写出去的第一个字节，left 是还剩多少没写，begin 记着“接下来这一段是不是第一段”。',
      code: ['db/log_writer.cc', 34, 42],
      view: VZ(-5.3, 4.1, -10.2, 9.6),
      state: { ...A0, hot: ['left', 'begin', 'ptr'] },
      notes: [
        { at: srcAt(0.5), title: '要写的内容', text: '一条 Put 占：类型 1 + 键长 1 + 键 + 值长 1 + 值，所以 kiwi、lime 各 8 字节，fig 7 字节。日志不管里面是什么，只当它是 35 个字节。' },
        { at: onRow(0, 20480), title: '为什么切成块', text: '照 doc/log_format.md 的说法：文件中间坏了一段时，读的一方直接跳到下一个块边界接着读，不用猜下一条记录从哪里开始。坏在一条被切开的记录中间会怎样，例二最后一步讲。' },
        { at: [XZL, Y, ZR[0] + LA], title: '下面是放大', text: '上面那条按真实比例画，35 字节在上面只有头发丝宽。所以块上 1200 那里套了个小框，把它放大成下面这条，一格是 1 个字节。' },
      ] },
    { title: '这一块还剩多少',
      text: '循环的每一圈先算 leftover：块的大小 32768 减去已经写到的位置 1200，还剩 31568 字节。橙色半透明的那一段就是它，从 block_offset_ 一直到块尾；放大条上只画得下 1200 后面的几十个字节。',
      code: ['db/log_writer.cc', 44, 45],
      view: VZ(-5.6, -0.6),
      state: { ...A0, free: [0, 1200, 0], cap: { 0: [...LEFTOVER, 'V'] }, zf: 1200 },
      notes: [
        { at: capAt(0, 20700), title: 'leftover', text: '当前块里还空着的字节数。' },
        { at: zA(1225), title: '放大条上也是', text: '从 1200 往后全空着，右端还远没到块尾。' },
      ] },
    { title: '够放 7 字节的头吗',
      text: '每一段前面都要有 7 字节的头。要是块尾剩下的地方连一个头都放不下，就得换新块——最后那个假设的例子演这个。现在剩 31568，够，if 不成立，整段跳过。放大条上虚线框着的三格就是头将来的位置：深红是校验和 4 字节，正红是长度 2 字节，浅红是类型 1 字节。',
      code: ['db/log_writer.cc', 46, 46],
      view: VZ(-5.6, 0.6, -10.2, 6.6),
      state: { ...A0, free: [0, 1200, 0], cap: { 0: [...LEFTOVER, 'v'] }, zf: 1200, zg: 1, calc: C3 },
      notes: [
        { at: calcAt(C3), title: '比的是这两个数', text: 'kHeaderSize = 4 + 2 + 1 = 7，一个头的大小。' },
        { at: zA(1203.5), title: '头将来放这里', text: '虚线框、半透明：还没写。' },
        { at: [-5.3, Y, ZR[1] + ZBK], title: '头的三段', text: '后面贴的三块牌子和三段同色：校验和 4、长度 2、类型 1。之后凡是头，都是这三种红。' },
      ] },
    { title: '这一段能放多少',
      text: 'avail 是扣掉头以后这一块还能装的数据：31568 − 7 = 31561，橙色那一段让出了头的 7 格。fragment_length 是这一段实际写多少：left 和 avail 里小的那个。35 比 31561 小得多，整条一次写完，fragment_length = 35。放大条上多出来的那条虚线框，就是这 35 字节将来的位置。',
      code: ['db/log_writer.cc', 59, 60],
      view: VZ(-3.3, 4.1, -10.2, 6.6),
      state: { ...A4, free: [0, 1200, 1], cap: { 0: [...AVAIL, 'V'] }, zf: 1207, calc: C4, hot: ['fl'] },
      notes: [
        { at: capAt(0, 20700), title: 'avail', text: '扣掉头以后，这一块还能装 31561 字节数据。' },
        { at: calcAt(C4), title: '取小的那个', text: '比的是 left 和刚算出的 avail。' },
        { at: brd(BX.fl), title: 'fragment_length', text: '这一圈要写出去的数据字节数，新出现的名牌。' },
      ] },
    { title: '定类型：FULL',
      text: 'end 的意思是“写完这一段，这条记录就没有剩的了”：left 等于 fragment_length，为真。begin 也为真——第一段同时就是最后一段，整条记录没被切开，类型是 FULL。另外三种留给被切开的记录：FIRST、MIDDLE、LAST，例二里会用到。',
      code: ['db/log_writer.cc', 62, 65],
      view: VZ(0.6, ZBRD + 2.0),
      state: { ...A5, calc: C5, hot: ['end', 'type'] },
      notes: [
        { at: brd(BX.end), title: 'end', text: '刚算出来：这一段写完就结束。' },
        { at: brd(lampX(1)), title: 'type', text: '四块灯里亮的那块就是 type 现在的值。' },
      ] },
    { title: '造头：先填长度',
      text: 'EmitPhysicalRecord 在栈上开一个 7 字节的数组 buf，就是现在才出现的这 7 个格子。长度占第 4、5 两格，低位在前：35 是 0x0023，所以 buf[4] = 23，buf[5] = 00。两个字节最多表示 65535，而一段最长是 32768 − 7 = 32761，装得下。',
      code: ['db/log_writer.cc', 84, 90],
      view: VZ(-0.8, 3.2, -10.2, 4.6),
      state: { ...A5, buf: BUF1, lit: [4, 5], calc: C6 },
      notes: [
        { at: cellAt(4.5), title: '长度 2 字节', text: '格子里印的是十六进制。读的一方先读这两格，才知道后面的数据有多长。' },
        { at: cellAt(1.5), title: '前 4 格还空着', text: '校验和要等类型和数据都定了才能算，所以最后填。' },
      ] },
    { title: '再填类型',
      text: '第 6 格放类型，一个字节。FULL 的编号是 1（FIRST 是 2，MIDDLE 是 3，LAST 是 4）。编号 0 特意空着不用：预先分配出来的文件里是一片 0，读到类型 0 就知道那里不是真记录。',
      code: ['db/log_writer.cc', 91, 91],
      view: VZ(-0.8, 3.2, -10.2, 4.6),
      state: { ...A5, buf: BUF2, lit: [6], calc: C7 },
      notes: [
        { at: cellAt(6), title: '类型 1 字节', text: '读的一方靠它知道这一段是整条，还是某条记录的头、中、尾。' },
      ] },
    { title: '算校验和：连类型一起',
      text: '校验和用 crc32c，算的范围是“类型那 1 个字节 + 35 字节数据”，就是套着橙边的两处。结果 0x8a315c91 先放在局部变量 crc 里（新出现的那块名牌）。把类型也算进去，读的时候类型坏了同样查得出来；类型又紧挨在数据前面，读的一方对文件里连着的 1 + 35 个字节算一遍就能核对。长度那两格不在范围里。',
      code: ['db/log_writer.cc', 93, 94],
      view: VZ(-0.8, 3.2, -5.0, 8.8),
      state: { ...A5, buf: BUF2, lit: [6], hi: 1, crc: 'crc = 0x8a315c91', calc: C8, hot: ['crc'] },
      notes: [
        { at: cellAt(6), title: '类型也在里面', text: 'type_crc_[t] 是“只有类型这一个字节”的 crc，造 Writer 时对每种类型预先算好。' },
        { at: srcAt(0.55), title: '35 字节数据', text: 'Extend 从类型的 crc 接着往下算这 35 个字节，结果等于对 36 个字节一起算。' },
        { at: lsAt(4.75), title: 'crc', text: '算出来的 32 位数，先放在这个变量里，还没进 buf。' },
      ] },
    { title: 'Mask：变个样再存',
      text: '算出来的值不直接存。Mask 把这 32 位循环右移 15 位，再加上常数 0xa282ead8，crc 从 0x8a315c91 变成 0x5ba5ff3a。源码注释只给了一句理由：对一段本身含有 crc 的数据再算 crc “有问题”，所以凡是要存进文件的 crc 都先变个样；具体是什么问题，注释没有展开。读的时候用 Unmask 变回去再比。',
      code: ['db/log_writer.cc', 95, 95],
      view: VZ(-0.8, 3.2, -5.0, 8.8),
      state: { ...A5, buf: BUF2, crc: 'crc = 0x5ba5ff3a', calc: C9, hot: ['crc'] },
      notes: [
        { at: lsAt(4.75), title: 'crc 变了', text: '同一个变量，值从 0x8a315c91 换成了 0x5ba5ff3a。' },
      ] },
    { title: '把校验和写进头',
      text: 'EncodeFixed32 把 crc 的 4 个字节低位在前写进 buf[0..3]：0x5ba5ff3a 拆成 3a ff a5 5b。到这里头的 7 个字节全填好了：校验和 4、长度 2、类型 1。',
      code: ['db/log_writer.cc', 96, 96],
      view: VZ(0.6, 3.2, -10.2, 7.0),
      state: { ...A10, lit: [0, 1, 2, 3], crc: 'crc = 0x5ba5ff3a' },
      notes: [
        { at: cellAt(1.5), title: '校验和 4 字节', text: '最低的字节 3a 在最前面，最高的 5b 在最后。' },
      ] },
    { title: '先把头交给 dest_',
      text: 'Writer 自己不碰磁盘，字节都交给它手里的文件对象 dest_，就是新出现的深灰托盘。第一次 Append 只交 buf 这 7 个字节。默认的文件对象先把收到的字节存在自己的缓冲里，还没有进文件——所以上面放大条里，头的位置仍是虚线框。',
      code: ['db/log_writer.cc', 98, 99],
      view: VZ(-2.9, 3.1, -10.2, -0.5),
      state: { ...A10, dv: 1, dh: 1 },
      notes: [
        { at: dA(1203.5), title: '头到了 dest_ 手里', text: '三种红和 buf 的格子一一对应：校验和 4、长度 2、类型 1。' },
        { at: zA(1203.5), title: '文件里还没有', text: '虚线框：这 7 个字节还在缓冲里。' },
      ] },
    { title: '再交数据',
      text: '第二次 Append 把 35 字节的数据原样交出去，排在头的后面。头和数据分两次交，数据直接从调用方那块内存拿，没有先和头拼到一起。现在 dest_ 的缓冲里是完整的一条记录：7 + 35 = 42 字节。',
      code: ['db/log_writer.cc', 100, 101],
      view: VZ(-2.9, 2.4, -8.0, 9.4),
      state: { ...A10, dv: 1, dh: 1, dd: 1 },
      notes: [
        { at: dA(1224.5), title: '数据原样进去', text: '日志不改数据的内容，也不压缩。' },
      ] },
    { title: 'Flush：缓冲交给系统',
      text: 'Flush 让 dest_ 把缓冲里的 42 字节交给操作系统，它们这才成了文件 000041.log 的内容：在当前这一块里，头在 1200–1206，数据在 1207–1241。这还不等于落盘：要不要等数据真正写到磁盘上再返回（sync），由调用方 DBImpl 决定，它只看队首 A 自己有没有要求 sync，而 A 没要求，所以这次不等。',
      code: ['db/log_writer.cc', 102, 104],
      view: VZ(-5.6, 0.5),
      state: { ...A13, flush: 1 },
      notes: [
        { at: zA(1215), title: '日志里的一条记录', text: '就是 7 字节的头 + 原样的数据，一共 42 字节，没有别的。' },
        { at: dA(1215), title: '缓冲空了', text: 'dest_ 手里不再留着这条记录的字节。每写出一段，都会这样 Flush 一次。' },
        { at: onRow(0, 1242), title: '按真实比例', text: '同一条记录在上面那条只有头发丝宽，压在小框和套环底下。' },
      ] },
    { title: '记下写到哪了',
      text: 'block_offset_ 加上 7 + 35 = 42，从 1200 变成 1242：下一条记录从这里接着写。放大条上套环挪了 42 格（这一步挪动，所以是橙色）；上面按真实比例的那条上，它几乎没动。',
      code: ['db/log_writer.cc', 106, 106],
      view: VZ(-5.6, 0.5),
      state: { ...A13, bo: [0, 1242], zbo: 1242, hot: ['bo'] },
      notes: [
        { at: zA(1242), title: '套环挪了 42 格', text: '从 1200 挪到 1242，正好停在这条记录后面。' },
        { at: tongueAt(0, 1242), title: 'block_offset_ = 1242', text: '它只在块里计数：每写一段往上加，换块时归零。' },
      ] },
    { title: '回到循环，写完了',
      text: '回到 AddRecord：ptr 往后挪 35，left 减到 0，begin 改成假（要是还有下一段，它就不再是第一段）。循环条件 left > 0 不成立，退出。这条记录写完了。',
      code: ['db/log_writer.cc', 75, 78],
      view: VZ(0.6, 4.1),
      state: { ...A13, bo: [0, 1242], zbo: 1242, ptr: 1, left: 'left = 0', begin: false, hot: ['left', 'begin', 'ptr'] },
      notes: [
        { at: srcAt(1), title: 'ptr 到头了', text: '35 个字节都交出去了。' },
        { at: leftAt(1), title: 'left = 0', text: 'do…while 的条件不成立，退出循环。' },
        { at: brd(BX.begin), title: 'begin = false', text: '每一圈末尾都会把它改成假；这次没有下一圈，用不上了。' },
      ] },
    { title: '换一个例子：大记录',
      text: '换一个场面，和上面那一批无关：另举一条 40000 字节的记录，而当前块已经写到 30768，只剩 2000 字节。记录的内容没有给，所以下面只看长度怎么切。开头和例一一样：ptr 在最前面，left = 40000，begin 为真。',
      code: ['db/log_writer.cc', 34, 42],
      state: { mode: 'B', brd: 1, bo: [0, 30768], ptr: 0, left: 'left = 40000', begin: true, hot: ['left', 'begin', 'ptr'] },
      notes: [
        { at: [-3.3, Y, ZBAN], title: '换了例子', text: '最后面的横幅写着现在演的是哪个例子。这条大记录不在全局示例数据里，是为了演“放不下”另举的。' },
        { at: onRow(0, 31768), title: '块里只剩 2000', text: '这一块已经写到 30768。' },
        { at: srcAt(0.5, BZ), title: '40000 字节', text: '比一整块（32768）还大，一块装不下，要切开。' },
      ] },
    { title: '第一圈：块尾只剩 2000',
      text: '镜头推到块尾。leftover = 32768 − 30768 = 2000，就是橙色那一小截。2000 不小于头的 7 字节，不换块，这一段就从 30768 写起。',
      code: ['db/log_writer.cc', 44, 46],
      view: VEND,
      state: { ...B0, bo: [0, 30768], free: [0, 30768, 0], cap: { 0: ['leftover = 32768 − 30768 = 2000', 31768, 'V'] }, calc: C17, ptr: 0, left: 'left = 40000', begin: true },
      notes: [
        { at: onRow(0, 31768), title: '剩下的这一截', text: '按真实比例画：2000 字节在 32768 的块里只占这么一点。' },
        { at: capAt(0, 31768), title: 'leftover', text: '刚算出来的变量。' },
        { at: calcAt(C17), title: '放得下头', text: '和例一第 3 步是同一个 if，这次也不成立。' },
      ] },
    { title: '这一段写 1993：FIRST',
      text: '扣掉头，avail = 2000 − 7 = 1993，比 left 的 40000 小，所以这一段只能写 1993 字节：fragment_length = 1993。写完还有剩，end 为假；begin 为真 → 类型是 FIRST，一条被切开的记录的第一段。type 的灯在这一步就亮。',
      code: ['db/log_writer.cc', 59, 67],
      view: VBENCH,
      state: { ...B0, bo: [0, 30768], free: [0, 30768, 1], cap: { 0: ['avail = 2000 − 7 = 1993', 31768, 'v'] }, calc: C18, ptr: 0, left: 'left = 40000', begin: true, end: false, fl: 1993, type: 2, hot: ['end', 'fl', 'type'] },
      notes: [
        { at: calcAt(C18), title: '三件事一起算出', text: 'avail、fragment_length、type 是同一段代码里接连算的：先取小的那个，再看写完有没有剩。' },
        { at: brd(BX.fl, BZ), title: 'fragment_length', text: '这一段写 1993 字节。' },
        { at: brd(lampX(2), BZ), title: 'FIRST 亮了', text: 'begin 为真、end 为假。' },
      ] },
    { title: '写出 FIRST，块满了',
      text: '和例一一样造头、交给 dest_、Flush，只是头里的长度是 1993、类型是 2，校验和只管这一段。然后 block_offset_ 加上 7 + 1993，变成 32768，正好到块尾（套环挪动，所以是橙色）。',
      code: ['db/log_writer.cc', 99, 106],
      view: VEND,
      state: { ...B0, bo: [0, 32768], piece: [FIRST], cap: { 0: ['FIRST 段：头里长度 c9 07，类型 02', 31768, 'd'] }, ptr: 0, left: 'left = 40000', begin: true, end: false, fl: 1993, type: 2, hot: ['bo'] },
      notes: [
        { at: onRow(0, 31768), title: '第一段', text: '每一段都是一条完整的物理记录：自己的头（深红那一小块）、自己的校验和。' },
        { at: capAt(0, 31768), title: '头里的字节', text: '1993 = 0x07c9，低位在前 → c9 07；FIRST 的编号是 2。校验和没写：这条记录的内容是另举的，算不出真的值。' },
        { at: tongueAt(0, 32768), title: 'block_offset_ = 32768', text: '30768 + 7 + 1993，块写满了。' },
      ] },
    { title: '回到循环：还剩 38007',
      text: '回到 AddRecord：ptr 往后挪 1993，left 减成 40000 − 1993 = 38007，begin 改成假——后面的段都不再是第一段。left 还大于 0，再来一圈。',
      code: ['db/log_writer.cc', 75, 78],
      view: VBENCH,
      state: { ...B0, bo: [0, 32768], piece: [FIRST], ptr: P1, done: 1, left: 'left = 38007', begin: false, end: false, fl: 1993, type: 2, hot: ['left', 'begin', 'ptr'] },
      notes: [
        { at: srcAt(P1, BZ), title: 'ptr 挪了 1993', text: '红色是已经写出去的部分，后面还有 38007 字节。' },
        { at: leftAt(P1, BZ), title: 'left = 38007', text: '还大于 0，循环接着转。' },
        { at: brd(BX.begin, BZ), title: 'begin = false', text: '下一段起不再是第一段，所以只能是 MIDDLE 或 LAST。' },
      ] },
    { title: '第二圈：换新块',
      text: '又算 leftover：32768 − 32768 = 0，小于 7，进到换块的分支。leftover 是 0，没有空隙要补，直接把 block_offset_ 归零。Writer 并不真的“翻页”：文件照样往后追加，只是它自己的计数从 0 重新数，新的一块就从这里开始。fragment_length、end、type 是每一圈重新算的，这一圈还没算到，所以先不画。',
      code: ['db/log_writer.cc', 44, 54],
      view: VZ(-5.0, -0.6),
      state: { ...B0, rows: 2, bo: [1, 0], piece: [FIRST], calc: C21, ptr: P1, done: 1, left: 'left = 38007', begin: false, hot: ['bo'] },
      notes: [
        { at: tongueAt(1, 0), title: 'block_offset_ = 0', text: '套环跳到下一块的开头。两块在文件里首尾相接，这里折成两行画。' },
        { at: calcAt(C21), title: 'leftover = 0', text: '上一段正好写到块尾，所以这次不用补 0。' },
      ] },
    { title: '整块都装不完：MIDDLE',
      text: '新块是空的，avail = 32768 − 0 − 7 = 32761，可 left 还有 38007，这一段只能写 32761，要占满整块。begin 为假，end 也为假 → MIDDLE：既不是第一段也不是最后一段。',
      code: ['db/log_writer.cc', 59, 72],
      view: VBENCH,
      state: { ...B0, rows: 2, bo: [1, 0], piece: [FIRST], free: [1, 0, 1], cap: { 1: ['avail = 32768 − 0 − 7 = 32761', 16384, 'v'] }, calc: C22, ptr: P1, done: 1, left: 'left = 38007', begin: false, end: false, fl: 32761, type: 3, hot: ['end', 'fl', 'type'] },
      notes: [
        { at: calcAt(C22), title: 'MIDDLE', text: 'begin 和 end 都为假。记录再长，中间也只是更多的 MIDDLE。' },
        { at: brd(BX.fl, BZ), title: 'fragment_length = 32761', text: '整块除了头的 7 字节，全是这一段的数据。' },
        { at: brd(lampX(3), BZ), title: 'type', text: 'MIDDLE 那块灯亮了。' },
      ] },
    { title: '照此类推：写出 MIDDLE',
      text: '照样造头、交出去、Flush：头里的长度是 32761（f9 7f），类型是 3。写完 block_offset_ 又到了 32768；回到循环，ptr 再挪 32761，left 剩 5246，还大于 0，再来一圈。',
      code: ['db/log_writer.cc', 74, 77],
      view: VLOW,
      state: { ...B0, rows: 2, bo: [1, 32768], piece: [FIRST, MID], cap: { 1: ['MIDDLE 段：头里长度 f9 7f，类型 03', 16384, 'd'] }, ptr: P2, done: 2, left: 'left = 5246', begin: false, end: false, fl: 32761, type: 3, hot: ['bo', 'left', 'ptr'] },
      notes: [
        { at: onRow(1, 12000), title: '中间的一段', text: '一段最多 32761 字节，长度用两个字节存，装得下（0x7ff9 → f9 7f）。' },
        { at: leftAt(P2, BZ), title: 'left = 5246', text: '40000 − 1993 − 32761。' },
      ] },
    { title: '第三圈：收尾的 LAST',
      text: '照此类推：leftover 又是 0，再换一块；avail = 32761，left 只剩 5246，放得下，fragment_length = 5246，end 为真 → LAST。写完 block_offset_ = 7 + 5246 = 5253，left = 0，循环结束。一条 40000 字节的记录变成了三段，每段有自己的头和校验和；读的一方按 FIRST → MIDDLE → LAST 拼回去。要是中间那段在文件里坏了，这一整条记录都会被丢掉并报告，见标注 2。',
      code: ['db/log_writer.cc', 68, 78],
      view: VLOW,
      state: { ...B0, rows: 3, bo: [2, 5253], piece: [FIRST, MID, [0, 5253]], cap: { 2: ['LAST 段：头里长度 7e 14，类型 04', 2626, 'd'] }, ptr: 1, done: 3, left: 'left = 0', begin: false, end: true, fl: 5246, type: 4, hot: ['bo', 'ptr', 'left', 'end', 'fl', 'type'] },
      notes: [
        { at: onRow(2, 2626), title: '最后一段', text: '1993 + 32761 + 5246 = 40000，三个头一共多占了 21 字节。下一条记录从 5253 接着写，还在这一块里。' },
        { at: onRow(1, 20000), title: '要是 MIDDLE 坏了', text: '读的一方核对校验和对不上，就把这一块里剩下的字节整个丢掉并报告（db/log_reader.cc:244–256），手里已经拼好的 FIRST 也一起扔掉（:153–158）。接着从下一个块边界读，读到的是这条记录的 LAST，前面没有 FIRST，也丢掉并报告（:132–136）。所以整条 40000 字节都不要了，从它后面的下一条记录接着读。数据库重启恢复时默认只把这件事记进运行日志、继续往下读（db/db_impl.cc:417）。' },
        { at: brd(lampX(4), BZ), title: 'LAST', text: 'begin 为假、end 为真。' },
      ] },
    { title: '假设：块尾只剩 3 字节',
      text: '最后看一个边角，是假设的情形：整个场景描上了虚线边，横幅也换成“假设”。前面的记录写完后，block_offset_ 停在 32765，这一块只剩 3 个字节，而一个头要 7 个字节。放大条这次画的是块的交界：左边是这一块的最后 40 字节，右边是下一块的开头。',
      code: ['db/log_writer.cc', 44, 46],
      view: VZ(-6.4, 1.2),
      state: { mode: 'T', tb: 'a', tz: 1 },
      notes: [
        { at: [-3.3, Y, ZBAN], title: '假设', text: '这不是示例数据里发生的事，只为演这个分支。' },
        { at: [xT(32766.5), FT + 0.16, ZR[1]], title: '只剩 3 格', text: '套环右边到块边界之间，空着 3 个字节（虚线框）。' },
      ] },
    { title: '假设：补 0，换新块',
      text: '下一条记录来的时候，leftover = 3，小于 7，放不下一个头，而头不能被块的边界切开。于是先 Append 3 个 0 把这一块填满（读的时候跳过），再把 block_offset_ 归零，下一段的头从新块的开头写。这 3 个 0 也只是交到 dest_ 的缓冲里，跟着后面那一段一起 Flush。顺带一提：要是正好剩 7 个字节，7 不小于 7，不换块，会写出一个只有头、数据长度为 0 的 FIRST。',
      code: ['db/log_writer.cc', 46, 54],
      view: VZ(-3.4, 2.0, -5.4, 10.2),
      state: { mode: 'T', tb: 'b', dv: 1, dz: 1, tz: 1, th: 1, calc: C26, hot: ['bo'] },
      notes: [
        { at: [xT(32766.5), FT + 0.26, ZDEST], title: '补上的 3 个 0', text: '代码里那个全是 0 的字面量有 6 个字节，按 leftover 取前几个：空隙最多也就 6 字节。' },
        { at: [xN(3.5), FT + 0.2, ZR[1]], title: '头落在新块里', text: '虚线框的三段：下一段的头整个放进新块。' },
        { at: calcAt(C26), title: '放不下头', text: '和例一第 3 步是同一个 if，这次成立了。' },
      ] },
  ];
  // 标注和取景换成场景坐标（加上 OZ）
  steps.forEach((s) => {
    s.notes.forEach((nt) => { nt.at = [nt.at[0], nt.at[1], nt.at[2] + OZ]; });
    if (s.view) s.view = [s.view[0], s.view[1] + OZ, s.view[2], s.view[3] + OZ, s.view[4]];
    set(s.state, false);   // 顺便把每一步用到的字先造出来
  });
  set(steps[0].state, false);

  return {
    group: root, size: [W, D], height: 1.2,
    title: '批次怎么变成日志里的一条记录',
    intro: '这是一次写入中间的一段：前面，队首的线程 A 已经在 DBImpl 里把 kiwi、fig、lime 三个 Put 合成一个 35 字节的批次；现在把它交给 log::Writer，变成日志文件 000041.log 里的一条记录；写完日志再去写内存表（最新的数据先放在内存里的那张有序表）。日志按固定 32768 字节切块，好处之一是文件坏了一段时，读的一方能从下一个块边界接着读。本场景另有一条约定：每段前面 7 字节的头分三段，用这个零件的红色分深浅——深红是校验和（4 字节）、正红是长度（2）、浅红是类型（1）；按真实比例的块上，红色是这次写进去的记录，灰色是之前的记录。',
    steps, set,
  };
}
