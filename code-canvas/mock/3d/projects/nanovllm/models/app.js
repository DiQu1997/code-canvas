// models/app.js —— "你的代码 · example.py"：调用 nano-vllm 的那段用户脚本，在库外、同一进程里（rank 0）。
//
// 比喻：桌上一页脚本，只有两行代码各牵出一根线，接到右边（库那一侧）的两个插口上——
//       你的代码碰引擎只经过这两个口；脚本里的 prompts 是三张纸条，generate 时挪到调用那一行上、对着插口；
//       generate 返回的结果落进前面的托盘（就是脚本 24 行之后用结果的地方），按 A、B、C 的顺序叠成一摞。
//
// 部件 → 源码
//   一页脚本 + 灰条          example.py 第 1–24 行（导入 / def main / path / tokenizer / … / 套聊天模板）       example.py:1-24
//   第 2 行（深灰）          from nanovllm import LLM, SamplingParams：只从库里拿这两样                          example.py:2
//   第 9 行 + 线 + 后插口    llm = LLM(path, ...)；LLM 就是 LLMEngine 的空子类                                  example.py:9，nanovllm/llm.py:4-5，nanovllm/engine/llm_engine.py:17
//                            （演示传 tensor_parallel_size=2、max_num_batched_tokens=512，story.md 7.1）
//   第 24 行 + 线 + 前插口   outputs = llm.generate(prompts, sampling_params)                                   example.py:24，nanovllm/engine/llm_engine.py:60-70
//   三张纸条 A B C           prompts 列表（演示数据 A、B、C，story.md 7.4），叠在脚本里 prompts 那几行上           example.py:12-23
//   纸条角上的金色小签       每条一份 SamplingParams（温度 0.6，max_tokens 256 / 3 / 8）                          nanovllm/sampling_params.py:4-11
//   插口侧面的墨色口         接到库里去的那一侧（朝 +x，LLMEngine 在右上方）
//   托盘 + 三张结果卡        generate 的返回值 outputs：按 seq_id 排序后的列表，每项 {"text", "token_ids"}     nanovllm/engine/llm_engine.py:88-90，example.py:24-29
//                            卡上一条灰（text）+ 一条墨（token_ids）；A 压在最上，B、C 依次往右垫在下面
//
// 状态 { call: null | 'LLM' | 'generate' | 'return', prompts?: ['A','B','C'] | ['D'] }，call 默认 null
//   null        两个插口中性灰，纸条躺在脚本里，托盘空
//   'LLM'       第 9 行、它的线、后插口顶面变橙（调用方线程卡在这次调用里）
//   'generate'  第 24 行、它的线、前插口顶面变橙；纸条从 prompts 那几行挪到第 24 行上，对着插口
//               （可选字段 prompts，默认 A、B、C；第二次 generate 传 ['D'] 时只送一张 D）
//   'return'    托盘后沿挡边变橙，托盘里出现三张结果卡，A、B、C 一摞；纸条回到脚本里
export const demo = [{ call: null }, { call: 'LLM' }, { call: 'generate' }, { call: 'return' }, { call: 'generate', prompts: ['D'] }];

const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', DARK = '#868e96';

export default function app(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const CALL = threads.caller;
  const group = new K.THREE.Group();
  const put = (obj, x, y, z) => { group.add(K.at(obj, x, y, z)); return obj; };
  const H = 0.18;                       // 底板厚
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;

  put(K.box(w, H, d, color, 0.16), 0, 0, 0);

  // 后排：左角空地给小人站，右边印名字
  const nameX0 = x0 + 1.05, nameX1 = x1 - 0.08, nameZ = z0 + 0.5;
  put(K.silk(label, nameX1 - nameX0, 0.86, { sub, ink: K.inkOn(color) }), (nameX0 + nameX1) / 2, H + 0.012, nameZ);

  // ── 一页脚本（example.py 第 1–24 行；24 行之后用结果的那几行，就是前面的托盘） ──
  const PX0 = x0 + 0.12, PX1 = -0.15, PZ0 = z0 + 1.02, PT = 0.05, PY = H + PT;
  const IND = 0.16, LW = PX1 - PX0 - 0.22;      // 一级缩进；整行最长
  const bar = (indent, frac, z, col, dep = 0.07) => {
    const len = (LW - indent * IND) * frac;
    return put(K.box(len, 0.025, dep, col, 0.02, { edges: false }), PX0 + 0.12 + indent * IND + len / 2, PY, z);
  };
  // [缩进, 长度比例, z]（example.py 的行，自上而下）
  const L = (i) => PZ0 + 0.13 + i * 0.14;
  const zLLM = L(6), zGEN = L(16), PZ1 = zGEN + 0.24;
  put(K.box(PX1 - PX0, PT, PZ1 - PZ0, PAPER, 0.05), (PX0 + PX1) / 2, H, (PZ0 + PZ1) / 2);
  [[0, 0.32, L(0)], [0, 0.82, L(2)], [0, 0.42, L(3)], [1, 0.75, L(4)], [1, 0.9, L(5)], [1, 0.95, L(7)],  // 1 / 3 / 6 / 7 / 8 / 11 行
   [1, 0.4, L(8)], [2, 0.7, L(9)], [2, 0.7, L(10)], [1, 0.12, L(11)],                                      // 12-15 行（纸条盖在上面）
   [1, 0.55, L(12)], [2, 0.9, L(13)], [2, 0.6, L(14)], [1, 0.45, L(15)]]                                   // 16-23 行
    .forEach(([ind, f, z]) => bar(ind, f, z, GREY));
  const zImport = L(1);
  bar(0, 1, zImport, DARK);                                       // 第 2 行：from nanovllm import LLM, SamplingParams

  // ── 两个插口（朝 +x，库那一侧），各由脚本里的一行牵一根线 ──
  const SX0 = 0.32, SX1 = x1 - 0.08, SW = SX1 - SX0, SD = 0.78, SH = 0.24, SX = (SX0 + SX1) / 2;
  function port(z, name) {
    put(K.box(SW, SH, SD, DARK, 0.07), SX, H, z);
    put(K.box(0.03, 0.14, SD * 0.55, K.INK, 0.01, { edges: false }), SX1 + 0.004, H + 0.09, z);   // 接库那一侧的口
    const plate = put(K.box(SW - 0.12, 0.05, SD - 0.12, GREY, 0.05), SX, H + SH, z);
    const dark = put(K.silk(name, SW - 0.16, 0.52, { ink: K.INK }), SX, H + SH + 0.062, z);
    const lit = put(K.silk(name, SW - 0.16, 0.52, { ink: '#ffffff' }), SX, H + SH + 0.062, z);
    const line = bar(1, 0.92, z, DARK, 0.09);                     // 脚本里调它的那一行
    const lineEnd = PX0 + 0.12 + IND + (LW - IND) * 0.92;
    const CL = SX0 - lineEnd;
    const cable = put(K.box(CL + 0.02, 0.04, 0.09, DARK, 0.02, { edges: false }), lineEnd + CL / 2, H + 0.01, z);
    return { plate, dark, lit, line, cable };
  }
  const pLLM = port(zLLM, 'LLM()');
  const pGEN = port(zGEN, 'generate()');

  // ── 结果托盘：前面一整条，后沿挡边在结果落进来时变橙 ──
  const TX0 = x0 + 0.1, TX1 = x1 - 0.1, TZ0 = Math.max(PZ1, zGEN + SD / 2) + 0.1, TZ1 = z1 - 0.1, TT = 0.05;
  const TX = (TX0 + TX1) / 2, TZ = (TZ0 + TZ1) / 2;
  put(K.box(TX1 - TX0, TT, TZ1 - TZ0, GREY, 0.08), TX, H, TZ);
  const lip = put(K.box(TX1 - TX0, 0.1, 0.07, DARK, 0.02), TX, H, TZ0 + 0.035);
  // 三张结果卡：A 压在最上、最左，B、C 依次往右下垫着；字和两条在每张的右半边，叠着也看得见
  const CW = 1.2, CD = 0.62, CT = 0.04, STEP = 0.72;
  const cards = ['A', 'B', 'C'].map((n, i) => {
    const g = new K.THREE.Group();
    g.add(K.box(CW, CT, CD, PAPER, 0.05));
    g.add(K.at(K.silk(n, 0.34, 0.34, { ink: K.INK }), CW / 2 - 0.5, CT + 0.012, 0));
    g.add(K.at(K.box(0.28, 0.02, 0.07, GREY, 0.02, { edges: false }), CW / 2 - 0.2, CT, -0.1));   // text
    g.add(K.at(K.box(0.28, 0.02, 0.07, K.INK, 0.02, { edges: false }), CW / 2 - 0.2, CT, 0.08));  // token_ids
    const y = H + TT + (2 - i) * (CT + 0.015);
    return put(g, TX0 + 0.08 + CW / 2 + i * STEP, y, TZ - 0.04 + i * 0.04);
  });
  const cardY = cards.map((c) => c.position.y);

  // ── 三张 prompt 纸条（+ 一张只在第二次 generate 出现的 D），各带一枚 SamplingParams 金签 ──
  const SLW = 0.34, SLD = 0.4, SLT = 0.03;
  const restZ = (L(8) + L(11)) / 2;
  const slipRest = (i) => [PX0 + 0.27 + i * 0.39, PY + 0.03, restZ];
  const slipSent = (i) => [-0.9 + i * 0.4, PY + 0.03, zGEN - 0.1];      // 排在 generate 那一行和线上，指向插口
  const slips = {};
  ['A', 'B', 'C', 'D'].forEach((n) => {
    const g = new K.THREE.Group();
    g.add(K.box(SLW, SLT, SLD, PAPER, 0.04));
    g.add(K.at(K.silk(n, 0.26, 0.26, { ink: K.INK }), -0.03, SLT + 0.012, 0.05));
    g.add(K.at(K.box(0.1, 0.02, 0.1, GOLD, 0.02), SLW / 2 - 0.08, SLT, -SLD / 2 + 0.08));
    slips[n] = put(g, 0, 0, 0);
  });

  let gen = 0;
  function set(state, animate) {
    const call = (state && state.call) || null, my = ++gen;
    const sent = call === 'generate' ? ((state && state.prompts) || ['A', 'B', 'C']) : [];
    for (const [p, on] of [[pLLM, call === 'LLM'], [pGEN, call === 'generate']]) {
      for (const m of [p.plate, p.line, p.cable]) K.paint(m, on ? CALL : (m === p.plate ? GREY : DARK));
      p.dark.visible = !on; p.lit.visible = on;
    }
    K.paint(lip, call === 'return' ? CALL : DARK);
    // 纸条：A、B、C 平时躺在脚本里；送出时排到线上（第二次 generate 只送 D，排在贴着插口那一格）
    const plan = Object.entries(slips).map(([n, g]) => {
      const i = 'ABCD'.indexOf(n), k = sent.indexOf(n);
      const show = n !== 'D' || k >= 0;
      const to = k >= 0 ? slipSent(3 - sent.length + k) : slipRest(i);
      return { g, show, from: g.position.toArray(), to, s0: g.scale.x, s1: show ? 1 : 0.001 };
    });
    const ret = call === 'return';
    const cplan = cards.map((c) => ({ c, s0: c.scale.x, s1: ret ? 1 : 0.001 }));
    const apply = (k) => {
      if (my !== gen) return;
      for (const p of plan) {
        const lift = Math.sin(Math.PI * k) * 0.25 * (p.from[0] !== p.to[0] ? 1 : 0);
        p.g.position.set(p.from[0] + (p.to[0] - p.from[0]) * k, p.from[1] + (p.to[1] - p.from[1]) * k + lift, p.from[2] + (p.to[2] - p.from[2]) * k);
        const s = p.s0 + (p.s1 - p.s0) * k;
        p.g.scale.setScalar(Math.max(s, 0.001)); p.g.visible = s > 0.01;
      }
      cplan.forEach(({ c, s0, s1 }, i) => {
        const s = s0 + (s1 - s0) * k;
        c.scale.setScalar(Math.max(s, 0.001)); c.visible = s > 0.01;
        c.position.y = cardY[i] + (1 - s) * 0.4;
      });
    };
    if (animate) K.tween(450, apply); else apply(1);
  }
  set({}, false);

  const legend = [
    { at: [PX0 + 0.12 + LW / 2, PY + 0.03, zImport], title: '库外的脚本',
      text: '只从库里拿 LLM 和 SamplingParams；它所在的进程就是 rank 0。', ref: ['example.py', 2, 2] },
    { at: [SX, H + SH + 0.05, zLLM], title: 'LLM 即引擎',
      text: 'LLM 就是 LLMEngine，建它就建起整个引擎；演示用 2 张卡。', ref: ['nanovllm/llm.py', 4, 5] },
    { at: [SX, H + SH + 0.05, zGEN], title: '交进三条',
      text: '三条 prompt 各配一份采样参数：温度 0.6，最多生成 256、3、8 个。', ref: ['nanovllm/engine/llm_engine.py', 60, 70] },
    { at: [TX + 0.2, H + TT + 0.1, TZ + 0.1], title: '按序号交回',
      text: '做完是 B、C、A，但按序号排回 A、B、C；每项含文字和 token。', ref: ['nanovllm/engine/llm_engine.py', 88, 90] },
  ];

  return { group, top: H, stand: [x0 + 0.5, z0 + 0.5], set, legend };
}
