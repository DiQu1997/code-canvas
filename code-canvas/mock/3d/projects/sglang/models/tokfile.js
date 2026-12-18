// models/tokfile.js —— 分词器文件（磁盘上模型目录里的 tokenizer 文件）
//
// 比喻：一本摊开的小词典。左页是文字，右页是编号，同一行左右对上。
//
// 部件 → 源码（SGLang @ adda3cac78）
//   摊开的词典        模型目录里的分词器文件。每个进程各载一份自己的分词器对象：
//                       主进程 TokenizerManager：managers/tokenizer_manager.py:935-942（get_text_tokenizer）
//                       Detokenizer 进程：managers/detokenizer_manager.py:113-124（get_tokenizer）
//                       Scheduler 进程也载一份（managers/scheduler.py:1053-1059），挂到每条请求上（:3932），Req 用它认结束符、查停止串（managers/req.py:1336-1339, 1375）——scene.json 没给这一下点亮
//   左页文字 / 右页编号  编码：TokenizerManager 把文字切成 token 编号（tokenizer_manager.py:2631-2644）；
//                      解码：Detokenizer 把编号变回文字（detokenizer_manager.py:331-334）
//   印出来的三行      " France ↔ 9625"、" is ↔ 374"（A 的提示末两个）、" Paris ↔ 12095"（A 的第一个输出）
//                      【story 7.2 / 7.3：用 Qwen3-VL-2B 的 tokenizer.json 算的，假设与 Qwen3-0.6B 的文本词表一致】
//   一行灰线          词表里别的词（不印字）
//   底板四周的边      平时金属灰；被读时变橙（橙 = 这一步正在读；读它的进程不止一个，状态里没有"谁在读"，所以不按线程分色）
//
// 状态：{ read: false|true }（默认 false）。read = 正在被读：底板的边变橙，词典每一行底下亮一条橙色高亮。
export const demo = [{ read: false }, { read: true }];

const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96';
// 每行 [左页文字, 右页编号]；null = 只画一道灰线
const ROWS = [['France', '9625'], ['is', '374'], null, ['Paris', '12095']];

export default function tokfile(K, { w, d, color, label, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, p = group) => { p.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, baseH = 0.1, HOT = threads.caller;

  add(K.box(w, baseH, d, color, 0.12), 0, 0, 0);
  const rimT = 0.09, rimH = 0.035;
  const rims = [
    add(K.box(w - 0.04, rimH, rimT, METAL, 0.03), 0, baseH, -hd + 0.02 + rimT / 2),
    add(K.box(w - 0.04, rimH, rimT, METAL, 0.03), 0, baseH, hd - 0.02 - rimT / 2),
    add(K.box(rimT, rimH, d - 0.04 - 2 * rimT, METAL, 0.03), -hw + 0.02 + rimT / 2, baseH, 0),
    add(K.box(rimT, rimH, d - 0.04 - 2 * rimT, METAL, 0.03), hw - 0.02 - rimT / 2, baseH, 0),
  ];

  // 词典：一张封皮，上面两叠书页，中缝低、外沿高
  const bz0 = -hd + 0.14, bz1 = hd - 0.72, bd = bz1 - bz0, bzc = (bz0 + bz1) / 2;
  const coverW = w - 0.3, coverH = 0.06, cover = K.shade(color, 0.55);
  add(K.box(coverW, coverH, bd, cover, 0.06), 0, baseH, bzc);
  const pgW = coverW / 2 - 0.08, pgH = 0.16, pgD = bd - 0.1, tiltA = 0.1, yP = baseH + coverH;
  const pages = [-1, 1].map((side) => {
    const g = new T.Group();
    g.position.set(0, yP, bzc);
    g.rotation.z = side * tiltA;        // 左页绕中缝往左上翘，右页往右上翘
    add(K.box(pgW, pgH, pgD, PAPER, 0.04), side * (0.05 + pgW / 2), 0, 0, g);
    group.add(g);
    return g;
  });
  add(K.box(0.1, 0.1, bd + 0.02, cover, 0.04), 0, baseH, bzc); // 中缝

  // 行：左页文字，右页编号。页内坐标：x 从中缝量，z 从书页中心量
  const N = ROWS.length, pitch = (pgD - 0.14) / N, rowZ = (i) => -pgD / 2 + 0.07 + (i + 0.5) * pitch;
  const yS = pgH + 0.012, cellW = pgW - 0.16, cellX = (side) => side * (0.05 + 0.08 + cellW / 2);
  const hls = [];
  ROWS.forEach((r, i) => {
    const z = rowZ(i);
    [-1, 1].forEach((side, s) => {
      const pg = pages[s];
      if (r) add(K.silk(r[s], cellW - 0.06, pitch - 0.04, { ink: K.INK }), cellX(side), yS, z, pg);
      else add(K.box(s ? cellW * 0.45 : cellW * 0.7, 0.01, 0.06, STEEL, 0.02, { edges: false }), cellX(side), pgH, z, pg);
      // 读的时候每行底下一条橙色高亮，从中缝往外长
      const g = new T.Group();
      g.position.set(side * 0.08, pgH, z);
      add(K.box(cellW + 0.05, 0.008, pitch - 0.07, HOT, 0.03, { edges: false, opacity: 0.55 }), side * (cellW + 0.05) / 2, 0, 0, g);
      pg.add(g);
      hls.push(g);
    });
  });

  // 前沿：名字在右，小人站左
  const nameD = 0.56, nameZ = hd - 0.05 - nameD / 2, nameW = 1.8;
  if (label) add(K.silk(label, nameW, nameD, { ink: K.inkOn(color) }), hw - 0.2 - nameW / 2, baseH + 0.012, nameZ);

  // 页内坐标 → 零件坐标（给图例用）
  const onPage = (s, x, y, z) => {
    const v = new T.Vector3(x, y, z);
    pages[s].updateMatrix();
    return v.applyMatrix4(pages[s].matrix).toArray();
  };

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
    stand: [-hw + 0.48, nameZ],
    set(state, animate) {
      const to = state && state.read ? 1 : 0, from = cur, mine = ++gen;
      if (!animate) { apply(to); return; }
      K.tween(400, (k) => { if (mine === gen) apply(from + (to - from) * k); });
    },
    legend: [
      { at: onPage(0, cellX(-1), yS, rowZ(0)),
        title: '主进程读一份',
        text: '主进程的 TokenizerManager 载一份，把 A 切成 10 个 token。',
        ref: ['python/sglang/srt/managers/tokenizer_manager.py', 935, 942] },
      { at: onPage(1, cellX(1), yS, rowZ(3)),
        title: 'Detokenizer 一份',
        text: 'Detokenizer 进程自己再载一份，把 token 编号变回文字。',
        ref: ['python/sglang/srt/managers/detokenizer_manager.py', 113, 124] },
      { at: onPage(1, cellX(1), pgH, rowZ(2)),
        title: 'Scheduler 也载',
        text: 'Scheduler 开机也载一份，挂到每条请求上，用来认结束符、查停止串。',
        ref: ['python/sglang/srt/managers/scheduler.py', 1053, 1059] },
    ],
  };
}
