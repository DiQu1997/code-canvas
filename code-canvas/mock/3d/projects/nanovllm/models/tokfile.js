// models/tokfile.js —— 分词器文件（模型目录里的 tokenizer 文件）
//
// 比喻：一本摊开的小词典。左页是文字，右页是编号，同一行左右对上。
//
// 部件 → 源码
//   摊开的词典        AutoTokenizer.from_pretrained(config.model) 读的分词器文件（nanovllm/engine/llm_engine.py:32），
//                     只在 rank 0 读（这一行在 LLMEngine 里，第二个进程只建 ModelRunner，llm_engine.py:27）
//   左页文字 / 右页编号  编码：字符串 → token 编号（llm_engine.py:44-45）；解码：编号 → 字符串（llm_engine.py:89）
//   印出来的两行      "user ↔ 872"、"<|im_end|> ↔ 151645"【外部：Qwen3 分词器的真实编号，story 7.4，需核对】
//   其余几行灰线      词表里别的词（不印字）
//   金色书签          eos：开机时记下分词器的结束符编号（llm_engine.py:33），采到它的序列就结束（scheduler.py:89）
//   底板四周的边      平时金属灰；被读时变橙
//
// 状态：{ read: false|true }（默认 false）。read = 被 rank 0 主线程读：底板的边变橙，词典每一行底下亮一条橙色高亮。
export const demo = [{ read: false }, { read: true }];

const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96', GOLD = '#e0b34a';
// 每行 [左页文字, 右页编号]；null = 只画一道灰线
const ROWS = [['user', '872'], null, ['<|im_end|>', '151645'], null];
const EOS_ROW = 2;

export default function tokfile(K, { w, d, color, label, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, p = group) => { p.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, baseH = 0.1, ORANGE = threads.caller;

  add(K.box(w, baseH, d, color, 0.12), 0, 0, 0);
  const rimT = 0.09, rimH = 0.035;
  const rims = [
    add(K.box(w - 0.04, rimH, rimT, METAL, 0.03), 0, baseH, -hd + 0.02 + rimT / 2),
    add(K.box(w - 0.04, rimH, rimT, METAL, 0.03), 0, baseH, hd - 0.02 - rimT / 2),
    add(K.box(rimT, rimH, d - 0.04 - 2 * rimT, METAL, 0.03), -hw + 0.02 + rimT / 2, baseH, 0),
    add(K.box(rimT, rimH, d - 0.04 - 2 * rimT, METAL, 0.03), hw - 0.02 - rimT / 2, baseH, 0),
  ];

  // 词典：一张封皮，上面两叠书页，中缝低、外沿高
  const bz0 = -hd + 0.14, bz1 = hd - 0.74, bd = bz1 - bz0, bzc = (bz0 + bz1) / 2;
  const coverW = w - 0.34, coverH = 0.06, cover = K.shade(color, 0.55);
  add(K.box(coverW, coverH, bd, cover, 0.06), 0, baseH, bzc);
  const pgW = coverW / 2 - 0.1, pgH = 0.16, pgD = bd - 0.1, tiltA = 0.1, yP = baseH + coverH;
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
  const N = ROWS.length, pitch = (pgD - 0.16) / N, rowZ = (i) => -pgD / 2 + 0.08 + (i + 0.5) * pitch;
  const yS = pgH + 0.012, cellW = pgW - 0.2, cellX = (side) => side * (0.05 + 0.1 + cellW / 2);
  const hls = [];
  ROWS.forEach((r, i) => {
    const z = rowZ(i);
    [-1, 1].forEach((side, s) => {
      const pg = pages[s];
      if (r) add(K.silk(r[s], cellW - 0.1, 0.3, { ink: K.INK }), cellX(side), yS, z, pg);
      else add(K.box(s ? cellW * 0.45 : cellW * 0.7, 0.01, 0.06, STEEL, 0.02, { edges: false }), cellX(side), pgH, z, pg);
      // 读的时候每行底下一条橙色高亮，从中缝往外长
      const g = new T.Group();
      g.position.set(side * 0.1, pgH, z);
      add(K.box(cellW + 0.05, 0.008, pitch - 0.08, ORANGE, 0.03, { edges: false }), side * (cellW + 0.05) / 2, 0, 0, g);
      pg.add(g);
      hls.push(g);
    });
  });
  // eos：右页外沿那一行伸出一张金色书签
  const tab = add(K.box(0.24, 0.05, pitch - 0.1, GOLD, 0.03), 0.05 + pgW + 0.08, pgH * 0.4, rowZ(EOS_ROW), pages[1]);

  // 前沿：名字在右，小人站左
  const nameD = 0.56, nameZ = hd - 0.06 - nameD / 2, nameW = 1.8;
  if (label) add(K.silk(label, nameW, nameD, { ink: K.inkOn(color) }), hw - 0.2 - nameW / 2, baseH + 0.012, nameZ);

  // 页内坐标 → 零件坐标（给图例用）
  const onPage = (s, x, y, z) => {
    const v = new T.Vector3(x, y, z);
    pages[s].updateMatrix();
    return v.applyMatrix4(pages[s].matrix).toArray();
  };

  const neutral = new T.Color(METAL), hot = new T.Color(ORANGE);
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
        title: '文字 ↔ 编号',
        text: '进来的文字先编成编号（A 编成 767 个）；生成的编号最后再解回文字。',
        ref: ['nanovllm/engine/llm_engine.py', 44, 45] },
      { at: onPage(1, tab.position.x, tab.position.y + 0.05, tab.position.z),
        title: '结束符 eos',
        text: '开机时记下结束符的编号；哪条请求采到它，哪条就结束。',
        ref: ['nanovllm/engine/llm_engine.py', 33, 33] },
      { at: [0, baseH + 0.1, bz1 - 0.02],
        title: '只有 rank 0 读',
        text: '分词器只在你的进程里读；第二个进程只跑模型，不碰文字。',
        ref: ['nanovllm/engine/llm_engine.py', 31, 32] },
    ],
  };
}
