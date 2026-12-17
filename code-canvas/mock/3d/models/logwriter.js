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
      text: '当前块剩的地方放不下一整条时，记录被切成首、中、尾几段，各带自己的头。', ref: ['db/log_writer.cc', 59, 60] },
  ];

  return { group, top: HH, stand: [xBody, -0.62], set, legend };
}
