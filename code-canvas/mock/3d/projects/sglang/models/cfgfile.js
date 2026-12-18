// models/cfgfile.js —— config.json（磁盘上模型目录里的配置文件）
//
// 比喻：一张立在卡座上的 JSON 卡片，花括号里印着四行"键 值"。
//
// 部件 → 源码（SGLang @ adda3cac78）
//   卡片 + 卡座        模型目录里的 config.json。Scheduler 开机时建 ModelConfig 读它（python/sglang/srt/managers/scheduler.py:953-954，
//                      ModelConfig 里经 get_config 读文件：configs/model_config.py:867-875）；主进程的 TokenizerManager 也建一份 ModelConfig
//                      （managers/tokenizer_manager.py:869-876），用来认模型类型、上下文长度等，不建模型
//   折角               "这是一个文件"
//   "{ … }" + 四行键值 演示用到的字段【外部：Qwen3-0.6B 的 config.json，story 7.1 末"模型尺寸"】：
//                      层 28（num_hidden_layers：models/qwen2.py:397-398 按它建层）
//                      hidden 1024、词表 151936（词嵌入表的列数与行数：models/qwen2.py:375-377）
//                      精度 bf16（dtype=auto 时照文件里写的：configs/model_config.py:2873-2891）
//   底板四周的边       平时金属灰；被读时变蓝（读它建模型的是 Scheduler 主线程）
//
// 状态：{ read: false|true }（默认 false）。read = 正在被读：底板的边变蓝，四行键值底下各亮一条蓝色高亮。
export const demo = [{ read: false }, { read: true }];

const PAPER = '#fffaf0', METAL = '#ced4da', SUB = '#343a40';
const ROWS = [['层', '28'], ['hidden', '1024'], ['词表', '151936'], ['精度', 'bf16']];

export default function cfgfile(K, { w, d, color, label, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, p = group) => { p.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, baseH = 0.1, HOT = threads.sched;

  add(K.box(w, baseH, d, color, 0.12), 0, 0, 0);

  // 底板四周一圈细边：读的时候变蓝（远看就是一个蓝框）
  const rimT = 0.09, rimH = 0.035;
  const rims = [
    add(K.box(w - 0.04, rimH, rimT, METAL, 0.03), 0, baseH, -hd + 0.02 + rimT / 2),
    add(K.box(w - 0.04, rimH, rimT, METAL, 0.03), 0, baseH, hd - 0.02 - rimT / 2),
    add(K.box(rimT, rimH, d - 0.04 - 2 * rimT, METAL, 0.03), -hw + 0.02 + rimT / 2, baseH, 0),
    add(K.box(rimT, rimH, d - 0.04 - 2 * rimT, METAL, 0.03), hw - 0.02 - rimT / 2, baseH, 0),
  ];

  // 卡片：后沿高、前沿低的一张斜放的纸
  const zb = -hd + 0.1, zf = hd - 0.66, y0 = 0.1, y1 = 0.66;
  const run = zf - zb, rise = y1 - y0, S = Math.hypot(run, rise), tilt = Math.atan2(rise, run);
  const pw = w - 0.3, pl = S, ph = 0.03, fold = 0.38;
  // 卡座：后面一道撑板，前面一道托边
  const propZ = zb + 0.16, propH = y0 + rise * (zf - propZ) / run - 0.05; // 撑板顶在纸面下面一点，别戳穿
  add(K.box(pw - 1.4, propH, 0.12, K.shade(color, 0.7), 0.04), 0, baseH, propZ);
  add(K.box(pw + 0.06, 0.16, 0.12, K.shade(color, 0.7), 0.05), 0, baseH, zf + 0.02);

  const page = new T.Group();
  page.position.set(0, baseH + (y0 + y1) / 2, (zf + zb) / 2);
  page.rotation.x = tilt;
  group.add(page);
  // 纸面：右后角折起来的一张卡（形状在 xy 平面画，转平后 y → -z）
  const s = new T.Shape();
  s.moveTo(-pw / 2, -pl / 2); s.lineTo(pw / 2, -pl / 2); s.lineTo(pw / 2, pl / 2 - fold);
  s.lineTo(pw / 2 - fold, pl / 2); s.lineTo(-pw / 2, pl / 2); s.closePath();
  const pg = new T.ExtrudeGeometry(s, { depth: ph, bevelEnabled: false });
  pg.rotateX(-Math.PI / 2);
  add(K.solid(pg, PAPER), 0, 0, 0, page);
  const f = new T.Shape();
  f.moveTo(pw / 2 - fold, pl / 2 - fold); f.lineTo(pw / 2, pl / 2 - fold); f.lineTo(pw / 2 - fold, pl / 2); f.closePath();
  const fg = new T.ExtrudeGeometry(f, { depth: 0.02, bevelEnabled: false });
  fg.rotateX(-Math.PI / 2);
  add(K.solid(fg, METAL), 0, ph, 0, page);

  // 六行：{、四行键值、}。行 0 在后（高处），往前排；花括号行窄一点
  const NR = ROWS.length, braceP = 0.24, pitch = (pl - 0.1 - 2 * braceP) / NR;
  const rowZ = (i) => -pl / 2 + 0.05 + braceP + (i + 0.5) * pitch;
  const lx = -pw / 2 + 0.12, yS = ph + 0.014;
  add(K.silk('{', 0.3, braceP, { ink: K.INK }), lx + 0.12, yS, -pl / 2 + 0.05 + braceP / 2, page);
  add(K.silk('}', 0.3, braceP, { ink: K.INK }), lx + 0.12, yS, pl / 2 - 0.05 - braceP / 2, page);
  const keyW = 1.0, valW = 1.1, hlW = pw - 0.42, hlX = lx + 0.24;
  const hls = ROWS.map(([k, v], j) => {
    const z = rowZ(j);
    add(K.silk(k, keyW, pitch - 0.02, { ink: SUB, bold: false }), lx + 0.28 + keyW / 2, yS, z, page);
    add(K.silk(v, valW, pitch, { ink: K.INK }), pw / 2 - 0.16 - valW / 2, yS, z, page);
    // 读的时候在这一行底下亮一条蓝色高亮，从左往右长出来
    const g = new T.Group();
    g.position.set(hlX, ph, z);
    add(K.box(hlW, 0.008, pitch - 0.06, HOT, 0.03, { edges: false, opacity: 0.55 }), hlW / 2, 0, 0, g);
    page.add(g);
    return g;
  });

  // 前沿：名字
  const nameD = 0.56, nameZ = hd - 0.05 - nameD / 2, nameW = 2.1;
  if (label) add(K.silk(label, nameW, nameD, { ink: K.inkOn(color) }), hw - 0.12 - nameW / 2, baseH + 0.012, nameZ);

  // 卡片坐标（行内 x、离纸面高、页内 z）→ 零件坐标，给图例用
  const cs = Math.cos(tilt), sn = Math.sin(tilt);
  const onPage = (x, h, z) => [x, page.position.y + h * cs - z * sn, page.position.z + h * sn + z * cs];
  const valX = pw / 2 - 0.16 - valW / 2, keyX = lx + 0.28 + keyW / 2;

  const neutral = new T.Color(METAL), hot = new T.Color(HOT);
  let cur = 0, gen = 0;
  const apply = (k) => {
    cur = k;
    const c = '#' + neutral.clone().lerp(hot, k).getHexString();
    for (const r of rims) K.paint(r, c);
    for (const g of hls) { g.visible = k > 0.001; g.scale.x = Math.max(k, 0.001); }
  };
  apply(0);

  return {
    group,
    top: baseH,
    stand: [-hw + 0.46, nameZ],
    set(state, animate) {
      const to = state && state.read ? 1 : 0, from = cur, mine = ++gen;
      if (!animate) { apply(to); return; }
      K.tween(400, (k) => { if (mine === gen) apply(from + (to - from) * k); });
    },
    legend: [
      { at: onPage(valX, yS, rowZ(0)),
        title: '28 层',
        text: '模型按这里的层数一层层建：28 个解码层【外部：模型配置】。',
        ref: ['python/sglang/srt/models/qwen2.py', 397, 398] },
      { at: onPage(keyX, yS, rowZ(1)),
        title: 'Scheduler 读它',
        text: 'Scheduler 开机先读它建 ModelConfig，模型的结构都从这里来。',
        ref: ['python/sglang/srt/managers/scheduler.py', 953, 954] },
      { at: onPage(valX, yS, rowZ(2)),
        title: '词表 151936',
        text: '词嵌入表 151936 行 × 1024 数，一个 token 编号取一行【外部】。',
        ref: ['python/sglang/srt/models/qwen2.py', 375, 377] },
      { at: onPage(keyX, yS, rowZ(3)),
        title: '主进程也读',
        text: '主进程的 TokenizerManager 也读一份，认模型类型和上下文长度。',
        ref: ['python/sglang/srt/managers/tokenizer_manager.py', 869, 876] },
    ],
  };
}
