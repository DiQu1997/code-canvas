// models/app.js —— "你的代码"：库外、调用 SGLang 的那几行用户脚本（和 Engine 在同一个进程里，板 M）。
//
// 比喻：桌上一页脚本。只有三行要紧：建引擎一行、调两次 generate 两行；每行尾巴上一个箭头指向 +x（库那一侧）。
//       调用时那一行变橙，箭头上立一个沙漏 = 你的线程卡在这次调用里等着；
//       调用返回后，前面的托盘里落下返回值：一张结果单（A），或一个列表 [ B, C ] 里两张单。
//
// 部件 → 源码（python/sglang/srt/ 下）
//   一页脚本 + 一条灰（import）   用户脚本：import sglang as sgl 之后的三次调用（story.md 7.1、第 1/2/4 课 intro）
//   "sgl.Engine(…)" 一行          Engine(model_path="Qwen/Qwen3-0.6B")：关键字参数 → ServerArgs → 起子进程   entrypoints/engine.py:319-324
//   "generate(…'A')" 一行         engine.generate(prompt=…, rid="A")：同步函数，run_until_complete 到拿到结果    entrypoints/engine.py:539-552
//   "generate(…[B,C])" 一行       engine.generate(input_ids=[B_ids, C_ids], rid=["B","C"])：一次交两条             managers/tokenizer_manager.py:3613-3616
//   行尾箭头                       调用进到库里（Engine 在板 M 的库区域，+x 一侧）
//   沙漏                           调用还没返回：你的线程停在这一行（generate 外循环不转，story.md 3.3）
//   托盘 + 结果单                  返回值：每条一个 {"text", "output_ids", "meta_info"} 字典                   managers/tokenizer_manager.py:4164-4169
//     单上的色块 + 字母            哪条请求（A 玫红、B 紫、C 棕）；两条灰 = text、output_ids
//     列表括号 [ ]                 一次交两条时 gather 返回列表 [outB, outC]                                   managers/tokenizer_manager.py:3613-3616
//
// 状态 { call: 'idle'|'engine'|'genA'|'genBC', ret: ''|'A'|'BC' }，默认 { call:'idle', ret:'' }
//   idle     三行都是中性灰，没有沙漏
//   engine   Engine 那一行和它的箭头变橙，箭头上立沙漏
//   genA     generate(A) 那一行变橙 + 沙漏
//   genBC    generate([B,C]) 那一行变橙 + 沙漏
//   ret 'A'  托盘里一张 A 的结果单；'BC' 托盘里括号括着 B、C 两张；'' 托盘空
export const demo = [
  { call: 'idle', ret: '' },
  { call: 'engine' },
  { call: 'genA' },
  { call: 'genBC' },
  { call: 'idle', ret: 'A' },
  { call: 'idle', ret: 'BC' },
];

const PAPER = '#fffaf0', GREY = '#ced4da', STEEL = '#868e96';
const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };

export default function app(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, CALL = threads.caller;
  const group = new T.Group();
  const put = (obj, x, y, z, parent = group) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const H = 0.18;
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
  put(K.box(w, H, d, color, 0.16), 0, 0, 0);

  // ── 后排：左角给小人站，右边印名字 ──
  const NX0 = x0 + 1.0, NX1 = x1 - 0.08, NZ = z0 + 0.5;
  put(K.silk(label, NX1 - NX0, 0.86, { sub, ink: K.inkOn(color) }), (NX0 + NX1) / 2, H + 0.012, NZ);

  // ── 一页脚本 ──
  const PX0 = x0 + 0.1, PX1 = x1 - 0.1, PZ0 = z0 + 1.0, PT = 0.05, PY = H + PT;
  const LZ = [PZ0 + 0.5, PZ0 + 1.16, PZ0 + 1.82];           // 三行调用的 z
  const PZ1 = LZ[2] + 0.36;
  put(K.box(PX1 - PX0, PT, PZ1 - PZ0, PAPER, 0.05), (PX0 + PX1) / 2, H, (PZ0 + PZ1) / 2);
  put(K.box(1.1, 0.025, 0.09, GREY, 0.02, { edges: false }), PX0 + 0.15 + 0.55, PY, PZ0 + 0.13);     // import sglang as sgl
  put(K.box(0.6, 0.025, 0.09, GREY, 0.02, { edges: false }), PX0 + 0.15 + 0.3, PY, (LZ[1] + LZ[0]) / 2 + 0.03); // 两次调用之间的一行

  const LX0 = PX0 + 0.12, LX1 = PX1 - 0.62, LW = LX1 - LX0, LD = 0.56, LH = 0.06, LX = (LX0 + LX1) / 2;
  // 箭头：一枚指向 +x 的楔形
  const chev = new T.Shape();
  chev.moveTo(-0.16, -0.2); chev.lineTo(0.18, 0); chev.lineTo(-0.16, 0.2); chev.lineTo(-0.06, 0); chev.closePath();
  const cg = new T.ExtrudeGeometry(chev, { depth: 0.06, bevelEnabled: false });
  cg.rotateX(-Math.PI / 2);
  const AX = PX1 - 0.3;
  const lines = ['sgl.Engine(…)', "generate(…'A')", 'generate(…[B,C])'].map((txt, i) => {
    const z = LZ[i];
    const plate = put(K.box(LW, LH, LD, GREY, 0.05), LX, PY, z);
    const dark = put(K.silk(txt, LW - 0.1, LD - 0.04, { ink: K.INK }), LX, PY + LH + 0.012, z);
    const lit = put(K.silk(txt, LW - 0.1, LD - 0.04, { ink: '#ffffff' }), LX, PY + LH + 0.012, z);
    const arrow = put(K.solid(cg, STEEL), AX, PY, z);
    // 沙漏：上下两个圆锥 + 两片盖
    const glass = new T.Group();
    glass.add(K.cyl(0.2, 0.04, CALL, { seg: 16 }));
    glass.add(K.at(K.cyl(0.17, 0.24, CALL, { rTop: 0.03, seg: 16 }), 0, 0.04, 0));
    glass.add(K.at(K.cyl(0.03, 0.24, CALL, { rTop: 0.17, seg: 16 }), 0, 0.28, 0));
    glass.add(K.at(K.cyl(0.2, 0.04, CALL, { seg: 16 }), 0, 0.52, 0));
    put(glass, AX - 0.02, PY + 0.06, z);
    return { plate, dark, lit, arrow, glass };
  });
  const CALLS = ['engine', 'genA', 'genBC'];

  // ── 前面的托盘：返回值落在这里 ──
  const TX0 = x0 + 0.1, TX1 = x1 - 0.1, TZ0 = PZ1 + 0.12, TZ1 = z1 - 0.1, TT = 0.05;
  const TX = (TX0 + TX1) / 2, TZ = (TZ0 + TZ1) / 2;
  put(K.box(TX1 - TX0, TT, TZ1 - TZ0, K.shade(color, 0.86), 0.08), TX, H, TZ);
  put(K.box(TX1 - TX0, 0.1, 0.07, STEEL, 0.02), TX, H, TZ0 + 0.035);
  const TY = H + TT;
  const CW = 1.22, CD = 1.1, CT = 0.05;
  function card(n) {
    const g = new T.Group();
    g.add(K.box(CW, CT, CD, PAPER, 0.05));
    g.add(K.at(K.box(0.42, 0.04, 0.42, RID[n], 0.04), -CW / 2 + 0.3, CT, -0.12));
    g.add(K.at(K.silk(n, 0.36, 0.36, { ink: '#ffffff' }), -CW / 2 + 0.3, CT + 0.052, -0.12));
    g.add(K.at(K.box(0.44, 0.02, 0.09, GREY, 0.02, { edges: false }), 0.22, CT, -0.22));   // text
    g.add(K.at(K.box(0.44, 0.02, 0.09, STEEL, 0.02, { edges: false }), 0.22, CT, -0.02));  // output_ids
    g.add(K.at(K.box(0.3, 0.02, 0.09, GREY, 0.02, { edges: false }), 0.15, CT, 0.18));     // meta_info
    return g;
  }
  const cA = put(card('A'), TX, TY, TZ + 0.04);
  const listG = put(new T.Group(), TX, TY, TZ + 0.04);
  put(card('B'), -0.66, 0, 0, listG);
  put(card('C'), 0.66, 0, 0, listG);
  for (const s of [-1, 1]) {   // 列表括号 [ ]
    put(K.box(0.06, 0.12, CD + 0.12, STEEL, 0.02), s * 1.33, 0, 0, listG);
    put(K.box(0.14, 0.12, 0.06, STEEL, 0.02), s * 1.27, 0, -(CD + 0.06) / 2, listG);
    put(K.box(0.14, 0.12, 0.06, STEEL, 0.02), s * 1.27, 0, (CD + 0.06) / 2, listG);
  }
  const drops = [cA, listG];

  const cur = { col: lines.map(() => new T.Color(GREY)), arr: lines.map(() => new T.Color(STEEL)), gs: lines.map(() => 0), ds: [0, 0] };
  const apply = () => {
    lines.forEach((l, i) => {
      K.paint(l.plate, '#' + cur.col[i].getHexString());
      K.paint(l.arrow, '#' + cur.arr[i].getHexString());
      const s = cur.gs[i];
      l.glass.visible = s > 0.01; l.glass.scale.setScalar(Math.max(s, 0.001));
    });
    drops.forEach((g, i) => {
      const s = cur.ds[i];
      g.visible = s > 0.01; g.scale.setScalar(Math.max(s, 0.001));
      g.position.y = TY + (1 - s) * 0.4;
    });
  };

  let gen = 0;
  function set(state, animate) {
    const st = { call: 'idle', ret: '', ...(state || {}) };
    const k = CALLS.indexOf(st.call);
    const to = {
      col: lines.map((_, i) => new T.Color(i === k ? CALL : GREY)),
      arr: lines.map((_, i) => new T.Color(i === k ? CALL : STEEL)),
      gs: lines.map((_, i) => (i === k ? 1 : 0)),
      ds: [st.ret === 'A' ? 1 : 0, st.ret === 'BC' ? 1 : 0],
    };
    lines.forEach((l, i) => { l.dark.visible = i !== k; l.lit.visible = i === k; });
    const from = { col: cur.col.map((c) => c.clone()), arr: cur.arr.map((c) => c.clone()), gs: cur.gs.slice(), ds: cur.ds.slice() };
    const my = ++gen;
    const step = (t) => {
      if (my !== gen) return;
      lines.forEach((_, i) => {
        cur.col[i].copy(from.col[i]).lerp(to.col[i], t);
        cur.arr[i].copy(from.arr[i]).lerp(to.arr[i], t);
        cur.gs[i] = from.gs[i] + (to.gs[i] - from.gs[i]) * t;
      });
      cur.ds = from.ds.map((v, i) => v + (to.ds[i] - v) * t);
      apply();
    };
    if (animate) K.tween(450, step); else step(1);
  }
  set({}, false);

  const legend = [
    { at: [LX - LW * 0.25, PY + LH, LZ[0]], title: '建引擎',
      text: '你传的关键字参数先整理成一份全部配置，再起子进程（默认两个）。',
      ref: ['python/sglang/srt/entrypoints/engine.py', 319, 324] },
    { at: [AX, PY + 0.3, LZ[1]], title: '调用期间在等',
      text: 'generate 是同步函数：非流式时，结果回来前线程停在这句调用上。',
      ref: ['python/sglang/srt/entrypoints/engine.py', 550, 552] },
    { at: [LX - LW * 0.25, PY + LH, LZ[2]], title: '一次交两条',
      text: '一次交 B、C 两条时，两条各等各的，全到齐后一起作为列表返回。',
      ref: ['python/sglang/srt/managers/tokenizer_manager.py', 3613, 3616] },
    { at: [TX + 0.3, TY + CT, TZ + 0.3], title: '返回值',
      text: '每条请求返回一个字典：生成的文字、输出 token、附加信息。',
      ref: ['python/sglang/srt/managers/tokenizer_manager.py', 4164, 4169] },
  ];

  return { group, top: H, stand: [x0 + 0.5, z0 + 0.5], set, legend };
}
