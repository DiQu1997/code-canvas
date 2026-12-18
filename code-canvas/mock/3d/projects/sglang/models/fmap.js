// models/fmap.js —— FutureMap 的 output_tokens_buf：GPU 上一排 5 个格子，下一步 decode 的输入 token 在这里中转
//
// 比喻：一只托盘里竖排 5 个小格（格 0 在最里面，格 4 在最前面），每格放一块印着 token 编号的牌子。
// 左边一条"写入"导轨：采样结果按行号插进格子；右边一条"读出"导轨：下一步 decode 按行号把牌子取走当输入。
//
// 部件 → 源码（路径相对 python/sglang/srt/）
//   5 个格子          output_tokens_buf，int64，长度 = req_to_token 的总行数（4 行【假设】+ 占位行 = 5）：managers/overlap_utils.py:346, 359-361
//   格号牌            格号就是 req_to_token 的行号（req_pool_idx），不是批里的位置：overlap_utils.py:338
//   格 0（灰、占位）  对应占位行，CUDA graph 补齐出来的条读写它无害：overlap_utils.py:338-339
//   空格 + "未初始化" 建的时候用 torch.empty，没写过的格子里不是 0，是随便什么：overlap_utils.py:359-361
//   左导轨 · 写入     前向采样后 stash：output_tokens_buf[行号] = 新 token：overlap_utils.py:874-876；调用处 managers/scheduler.py:6314
//   右导轨 · 读出     下一步 decode 前向入口：input_ids = output_tokens_buf[req_pool_indices]：overlap_utils.py:176-177
//
// 状态 { buf: [5 个 null | token 编号], hot: [格号…] }
//   null = 空格（虚线、半透明，印"未初始化"）；有值 = 格里一块纸白牌子印着编号
//   hot  = 这一步被写或被读的格子：牌子涂成 Scheduler 线程的蓝色、白字
export const demo = [
  { buf: [null, null, null, null, null], hot: [] },
  { buf: [null, null, null, null, 12095], hot: [4] },
  { buf: [null, null, null, 26194, 21718], hot: [3, 4] },
  { buf: [null, null, null, 6323, 15344], hot: [] },
];

const PAPER = '#fffaf0', METAL = '#ced4da', N = 5;

export default function fmap(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, trayH = 0.08, top = trayH;
  const HOT = threads.sched, trayCol = K.shade(color, 0.82), railCol = K.shade(color, 0.42);

  add(K.box(w, trayH, d, trayCol, 0.12), 0, 0, 0);

  // 格子区：z ∈ [cz0, cz1]，格 0 在最里面
  const cz0 = -hd + 0.12, cz1 = 1.22, pitch = (cz1 - cz0) / N, cellD = pitch - 0.1;
  const cellZ = (i) => cz0 + pitch * (i + 0.5);
  const tabX0 = -0.9, tabX1 = -0.47, wellX0 = -0.41, wellX1 = 0.9;
  const tabW = tabX1 - tabX0, wellW = wellX1 - wellX0, wellCx = (wellX0 + wellX1) / 2;

  const dashed = (gw, gh, gd, c) => {
    const geo = K.rbox(gw, gh, gd, 0.05), m = K.solid(geo, c, { opacity: 0.4, edges: false });
    const ln = new T.LineSegments(new T.EdgesGeometry(geo, 40),
      new T.LineDashedMaterial({ color: K.shade(c, 0.45), dashSize: 0.08, gapSize: 0.06 }));
    ln.computeLineDistances();
    m.add(ln);
    return m;
  };

  const cells = [];
  for (let i = 0; i < N; i++) {
    const z = cellZ(i), pad = i === 0;
    const tab = add(K.box(tabW, 0.12, cellD, pad ? METAL : K.shade(color, 0.7), 0.04), (tabX0 + tabX1) / 2, trayH, z);
    add(K.silk(String(i), tabW - 0.04, cellD - 0.04, { ink: pad ? K.INK : K.inkOn(K.shade(color, 0.7)), sub: pad ? '占位' : undefined }),
      (tabX0 + tabX1) / 2, trayH + 0.132, z);
    add(K.box(wellW, 0.04, cellD, pad ? METAL : K.shade(color, 1.45), 0.05), wellCx, trayH, z);
    const empty = add(dashed(wellW - 0.12, 0.1, cellD - 0.12, pad ? METAL : color), wellCx, trayH + 0.04, z);
    const emptyTxt = add(K.silk('未初始化', wellW - 0.4, cellD - 0.24, { ink: '#868e96', bold: false }), wellCx, trayH + 0.152, z);
    const chip = add(K.box(wellW - 0.12, 0.14, cellD - 0.1, PAPER, 0.05), wellCx, trayH + 0.04, z);
    cells.push({ tab, empty, emptyTxt, chip, z, txt: null, val: undefined });
  }

  // 牌子上的编号：按 (值, 是否亮) 缓存，状态切换时只换可见性
  const txtCache = new Map();
  const txtFor = (i, v, hot) => {
    const key = i + ':' + v + ':' + (hot ? 1 : 0);
    if (!txtCache.has(key)) {
      const m = K.silk(String(v), wellW - 0.3, cellD - 0.18, { ink: hot ? '#ffffff' : K.INK });
      m.visible = false;
      add(m, wellCx, trayH + 0.04 + 0.14 + 0.012, cells[i].z);
      txtCache.set(key, m);
    }
    return txtCache.get(key);
  };

  // 两条导轨：左边写入、右边读出，每个格子的那一行各有一个朝 +x 的箭头
  const arrow = (len, wid) => {
    const s = new T.Shape(), hl = Math.min(0.16, len * 0.5);
    s.moveTo(-len / 2, -wid / 4); s.lineTo(len / 2 - hl, -wid / 4); s.lineTo(len / 2 - hl, -wid / 2);
    s.lineTo(len / 2, 0); s.lineTo(len / 2 - hl, wid / 2); s.lineTo(len / 2 - hl, wid / 4); s.lineTo(-len / 2, wid / 4);
    const g = new T.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return K.solid(g, railCol);
  };
  const railW = 0.42, inX = -hw + 0.08 + railW / 2, outX = hw - 0.08 - railW / 2;
  for (const [x, txt] of [[inX, '采样结果写入'], [outX, '下一步读出']]) {
    add(K.box(railW, 0.04, cz1 - cz0, K.shade(color, 1.3), 0.06), x, trayH, (cz0 + cz1) / 2);
    add(K.silk(txt, railW - 0.06, 1.5, { ink: K.INK, rot: true }), x, trayH + 0.052, cz0 + 0.86);
  }
  // 箭头：写入那边从导轨指进格子，读出那边从格子指出去（只画格 1–4，格 0 只有补齐的条会碰）
  const arrows = [];
  for (let i = 1; i < N; i++) {
    const z = cellZ(i) + 0.05;
    arrows.push(add(arrow(0.3, 0.26), (inX + railW / 2 + tabX0) / 2, trayH + 0.04, z));
    arrows.push(add(arrow(0.3, 0.26), (wellX1 + outX - railW / 2) / 2, trayH + 0.04, z));
  }

  // 名字：前沿右边；左前角留给小人（它挡住的只有托盘外面）
  const nz0 = cz1 + 0.08, nameW = 2.45;
  add(K.silk(label, nameW, hd - 0.06 - nz0, { ink: K.inkOn(trayCol), sub }), hw - 0.1 - nameW / 2, trayH + 0.012, (nz0 + hd - 0.06) / 2);

  const legend = [
    { at: [(tabX0 + tabX1) / 2, trayH + 0.12, cellZ(3)], title: '格号 = 行号',
      text: '按 req_to_token 的行号存，不按批里的位置：一条请求一生都用同一格。',
      ref: ['python/sglang/srt/managers/overlap_utils.py', 338, 339] },
    { at: [inX, trayH + 0.04, cellZ(2)], title: '采样完写入',
      text: '前向在 GPU 上采样出新 token，就写进这条请求行号那一格。',
      ref: ['python/sglang/srt/managers/overlap_utils.py', 874, 876] },
    { at: [outX, trayH + 0.04, cellZ(4)], title: '下一步直接读',
      text: '下一步 decode 按行号从格子里取输入，这个数不用先回 CPU。',
      ref: ['python/sglang/srt/managers/overlap_utils.py', 176, 177] },
    { at: [wellCx, trayH + 0.14, cellZ(1)], title: '没写过的格子',
      text: '建的时候没清零（torch.empty），格 0 对应占位行，补齐的条读写它无害。',
      ref: ['python/sglang/srt/managers/overlap_utils.py', 359, 361] },
  ];

  function set(st = {}, animate) {
    const buf = st.buf ?? [null, null, null, null, null], hot = new Set(st.hot ?? []);
    const changed = [];
    cells.forEach((c, i) => {
      const v = buf[i] ?? null, on = hot.has(i);
      if (c.txt) c.txt.visible = false;
      c.txt = v === null ? null : txtFor(i, v, on);
      if (c.txt) c.txt.visible = true;
      K.paint(c.chip, on ? HOT : PAPER);
      c.chip.visible = v !== null;
      c.empty.visible = c.emptyTxt.visible = v === null;
      if (v !== null && v !== c.val) changed.push(i);
      c.val = v;
    });
    if (!animate || !changed.length) {
      cells.forEach((c) => { c.chip.position.y = trayH + 0.04; if (c.txt) c.txt.position.y = trayH + 0.192; });
      return;
    }
    // 新写进来的牌子从格子上方落进去
    K.tween(450, (k) => {
      for (const i of changed) {
        const c = cells[i];
        c.chip.position.y = trayH + 0.04 + 0.5 * (1 - k);
        if (c.txt) c.txt.position.y = trayH + 0.04 + 0.14 + 0.012 + 0.5 * (1 - k);
      }
    });
  }
  set({}, false);

  return { group, top, stand: [-hw + 0.42, (nz0 + hd) / 2], set, legend };
}
