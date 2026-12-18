// models/tok_mgr.js —— TokenizerManager（主进程）。比喻：一张"等待单架子"的收发台。
//   中间一个架子 rid_to_state，每条在等的请求一张等待单（ReqState）插在格里；单上一个铃（event），
//   后沿是回文本管 ③ 的收件口，口前守着一个小装置 handle_loop；右沿是请求管 ① 的发件口，口前一台分词器。
//
// 部件 → 源码（python/sglang/srt/managers/tokenizer_manager.py，下同）
//   架子（两格）        rid_to_state: Dict[str, ReqState]，开机时为空                          :1085
//   等待单              ReqState(out_list=[], finished=False, event=asyncio.Event())，按 rid 放进表 :350-356, 5570, 5581
//     色条 + 字母        rid（A / B / C，请求身份色）
//     单上的浅槽 / 纸条   out_list：handle_loop 把结果字典追加进来                               :4283
//     小旗              finished：收到结束原因后为真（旗竖起）                                   :4118
//     铃                event：等待的协程停在 event.wait() 上；填好单后 event.set() 摇铃          :3315, 4288, 4304
//   后沿收件口 ③        recv_from_detokenizer：ZMQ PULL，bind                                   :1020-1022
//   handle_loop 装置    常驻任务，第一次 generate 时才建（auto_create_handle_loop），挂在 recv 上  :3930-3940, 3955-3959
//   右沿发件口 ①        send_to_scheduler：ZMQ PUSH，bind                                       :1024-1026
//   分词器              HF 分词器把文字切成 token id                                              :935, 1575-1580
//
// 状态 { on, sock: 0|2, loop: bool, tickets: [rid…], rung: [rid…] }
//   on=false   整体半透明 + 虚线轮廓（还没建），名字照常
//   sock       0 = 两个管口半透明（没接）；2 = 实心，口沿亮起
//   loop       false = handle_loop 装置不存在；true = 装置立在收件口前，手臂伸进口里
//   tickets    插在架子格里的等待单：铃是灰的、out_list 空、小旗放倒
//   rung       刚摇铃的单：已从表里删掉（del rid_to_state[rid]，:4278），所以单子离开格子、抬起；
//              铃变橙、歪着、旁边两道声波；out_list 里多一张结果纸条，小旗竖起
export const demo = [
  { on: false, sock: 0, loop: false, tickets: [], rung: [] },
  { sock: 2, loop: false },
  { sock: 2, loop: true, tickets: ['A'] },
  { sock: 2, loop: true, tickets: [], rung: ['A'] },
  { sock: 2, loop: true, tickets: ['B', 'C'], rung: [] },
  { sock: 2, loop: true, tickets: [], rung: ['B', 'C'] },
  { on: false },
];

const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96';
const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const SRC = 'python/sglang/srt/managers/tokenizer_manager.py';

export default function tokMgr(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group(), g = new T.Group();
  g.scale.set(w / 7.0, 1, d / 5.8); // 按 7.0 × 5.8 设计
  group.add(g);
  const HOT = threads.caller;
  const add = (o, x, y, z, parent = g) => { parent.add(K.at(o, x, y, z)); return o; };
  const dark = K.shade(color, 0.6), pale = K.shade(color, 1.72), light = K.shade(color, 1.45);
  const swapper = (parent, make) => {
    const cache = new Map();
    return (text) => {
      for (const [t, m] of cache) m.visible = t === text;
      if (text != null && !cache.has(text)) { const m = make(text); parent.add(m); cache.set(text, m); }
    };
  };

  // ── 底板
  const BH = 0.12;
  add(K.box(7.0, BH, 5.8, color, 0.16), 0, 0, 0);

  // ── 架子 rid_to_state：两格
  const RK = { x0: -3.3, x1: 0.9, z0: -1.15, z1: 0.95 }, RKH = 0.1;
  const RKX = (RK.x0 + RK.x1) / 2, RKZ = (RK.z0 + RK.z1) / 2, RKW = RK.x1 - RK.x0, RKD = RK.z1 - RK.z0;
  add(K.box(RKW, RKH, RKD, pale, 0.1), RKX, BH, RKZ);
  const slotX = [RK.x0 + RKW * 0.25, RK.x0 + RKW * 0.75];
  const CW = 1.82, CD = 1.5;               // 等待单的宽、深
  const SLOT_Y = BH + RKH;
  for (const x of slotX) add(K.box(CW + 0.14, 0.02, CD + 0.14, light, 0.06, { edges: false }), x, SLOT_Y, RKZ);
  // 架子前沿的名牌
  add(K.box(2.3, 0.04, 0.42, '#495057', 0.05), RKX, BH, RK.z1 + 0.27);
  add(K.silk('rid_to_state', 2.2, 0.36, { ink: '#ffffff' }), RKX, BH + 0.052, RK.z1 + 0.27);

  // ── 等待单（两份，按格摆）
  const CH = 0.08;
  const cards = slotX.map((sx) => {
    const c = {};
    c.g = add(new T.Group(), sx, SLOT_Y + 0.02, RKZ);
    c.body = add(K.box(CW, CH, CD, PAPER, 0.06), 0, 0, 0, c.g);
    c.strip = add(K.box(0.56, 0.03, CD - 0.12, RID.A, 0.04), -CW / 2 + 0.34, CH, 0, c.g);
    c.letter = swapper(c.g, (t) => K.at(K.silk(t, 0.5, 0.6, { ink: '#ffffff' }), -CW / 2 + 0.34, CH + 0.045, 0));
    // out_list：浅槽 + 结果纸条
    add(K.box(0.62, 0.015, 0.78, METAL, 0.04, { edges: false }), 0.02, CH, 0.22, c.g);
    c.slip = add(new T.Group(), 0.02, CH + 0.015, 0.22, c.g);
    c.slip.add(K.box(0.48, 0.03, 0.62, PAPER, 0.03));
    for (let i = 0; i < 3; i++) c.slip.add(K.at(K.box(0.34, 0.012, 0.05, STEEL, 0.01, { edges: false }), 0, 0.03, -0.18 + i * 0.18));
    // finished：小旗（放倒 / 竖起）
    c.flagPivot = add(new T.Group(), 0.56, CH, 0.5, c.g);
    add(K.cyl(0.025, 0.42, STEEL, { seg: 8 }), 0, 0, 0, c.flagPivot);
    c.flag = add(K.box(0.24, 0.16, 0.025, dark, 0.02), 0.13, 0.25, 0, c.flagPivot);
    // event：铃
    c.bell = add(new T.Group(), 0.5, CH, -0.36, c.g);
    c.bellBody = add(K.cyl(0.2, 0.28, METAL, { rTop: 0.08, seg: 20 }), 0, 0, 0, c.bell);
    c.knob = add(K.solid(new T.SphereGeometry(0.06, 12, 8), METAL), 0, 0.31, 0, c.bell);
    c.lip = add(K.cyl(0.23, 0.04, METAL, { seg: 20 }), 0, 0, 0, c.bell);
    // 声波：两道弧
    c.waves = [0.36, 0.5].map((r) => {
      const geo = new T.TorusGeometry(r, 0.025, 6, 16, Math.PI * 0.55);
      geo.rotateZ(-Math.PI * 0.275 + Math.PI / 2);
      const m = K.solid(geo, HOT, { edges: false });
      return add(m, 0.5, CH + 0.18, -0.36, c.g);
    });
    c.cur = { show: 0, lift: 0, ring: 0 };
    return c;
  });

  // ── 后沿：回文本管 ③ 的收件口（PULL）
  const RP = { x: -0.2, z: -2.55 };
  const recvHouse = add(K.box(1.3, 0.78, 0.6, STEEL, 0.08), RP.x, BH, RP.z);
  const recvMouth = add(K.cyl(0.26, 0.2, dark, { seg: 20 }), RP.x, BH + 0.42, -2.8);
  recvMouth.rotation.x = Math.PI / 2;
  const recvRing = add(K.cyl(0.32, 0.06, METAL, { seg: 20 }), RP.x, BH + 0.42, -2.83);
  recvRing.rotation.x = Math.PI / 2;
  const recvTag = add(new T.Group(), -1.95, BH, RP.z);
  recvTag.add(K.box(1.7, 0.04, 0.56, '#495057', 0.05));
  recvTag.add(K.at(K.silk('③ 回文本 · 收', 1.6, 0.48, { ink: '#ffffff' }), 0, 0.052, 0));
  // 方向：包从管里进来（朝 +z）
  const chev = (pts, col) => {
    const s = new T.Shape();
    pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
    const geo = new T.ExtrudeGeometry(s, { depth: 0.015, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    return K.solid(geo, col, { edges: false });
  };
  // 箭头：沿 +x、长 len 的扁平箭头，原点在中点；dirZ 为真时转成沿 +z
  const arrow = (len, col, dirZ) => {
    const a = -len / 2, b = len / 2, hw = 0.06, hh = 0.2, hl = 0.26;
    const m = chev([[a, -hw], [b - hl, -hw], [b - hl, -hh], [b, 0], [b - hl, hh], [b - hl, hw], [a, hw]], col);
    if (dirZ) m.rotation.y = -Math.PI / 2;
    return m;
  };
  const arrowIn = add(arrow(0.5, K.INK, true), RP.x, BH + 0.781, RP.z);

  // ── handle_loop 装置：守在收件口前，手臂伸进口里
  const LP = { x: -0.2, z: -1.68 };
  const loopG = add(new T.Group(), LP.x, BH, LP.z);
  add(K.cyl(0.36, 0.08, K.shade(color, 0.8), { seg: 20 }), 0, 0, 0, loopG);
  add(K.cyl(0.08, 1.0, METAL, { seg: 12 }), 0, 0.08, 0, loopG);
  add(K.box(0.36, 0.3, 0.36, dark, 0.06), 0, 1.02, 0, loopG);
  add(K.box(0.12, 0.1, 0.6, METAL, 0.03), 0, 0.82, -0.34, loopG);     // 手臂：伸向收件口
  add(K.box(0.3, 0.16, 0.08, STEEL, 0.02), 0, 0.77, -0.6, loopG);   // 爪
  const loopPad = add(new T.Group(), 1.3, BH, -1.75);
  loopPad.add(K.box(1.5, 0.04, 0.46, '#495057', 0.05));
  loopPad.add(K.at(K.silk('handle_loop', 1.4, 0.4, { ink: '#ffffff' }), 0, 0.052, 0));

  // ── 右沿：请求管 ① 的发件口（PUSH）
  const SP = { x: 3.12, z: -0.4 };
  const sendHouse = add(K.box(0.6, 0.72, 1.3, STEEL, 0.08), SP.x, BH, SP.z);
  const sendMouth = add(K.cyl(0.26, 0.2, dark, { seg: 20 }), 3.4, BH + 0.38, SP.z);
  sendMouth.rotation.z = Math.PI / 2;
  const sendRing = add(K.cyl(0.32, 0.06, METAL, { seg: 20 }), 3.43, BH + 0.38, SP.z);
  sendRing.rotation.z = Math.PI / 2;
  const sendTag = add(new T.Group(), 3.0, BH, 0.72);
  sendTag.add(K.box(0.95, 0.04, 0.5, '#495057', 0.05));
  sendTag.add(K.at(K.silk('① 请求 · 发', 0.88, 0.42, { ink: '#ffffff' }), 0, 0.052, 0));
  const arrowTop = add(arrow(0.5, K.INK, false), SP.x, BH + 0.721, SP.z);

  // ── 分词器：一台带刀缝的切块机，切出的 token 牌朝发件口走
  const TK = { x: 1.65, z: -0.4 };
  add(K.box(1.1, 0.5, 1.2, K.shade(color, 0.78), 0.08), TK.x, BH, TK.z);
  for (let i = 0; i < 3; i++) add(K.box(0.05, 0.03, 0.95, K.INK, 0.01, { edges: false }), TK.x - 0.3 + i * 0.3, BH + 0.5, TK.z);

  // ── 名字、小人站的垫子
  const nameSilk = add(K.silk(label, 4.5, 1.25, { sub, ink: K.inkOn(color) }), -1.1, BH + 0.012, 2.15);
  const STAND = [2.4, 1.85];
  add(K.box(0.8, 0.04, 0.8, light, 0.1), STAND[0], BH, STAND[1]);
  const top = BH + 0.04;

  // ── 没建好时的虚线轮廓（整块零件外沿）
  const dashPts = [[-3.45, -2.85], [3.45, -2.85], [3.45, 2.85], [-3.45, 2.85], [-3.45, -2.85]].map(([x, z]) => new T.Vector3(x, BH + 0.03, z));
  const dash = new T.Line(new T.BufferGeometry().setFromPoints(dashPts), new T.LineDashedMaterial({ color: K.INK, dashSize: 0.3, gapSize: 0.2 }));
  dash.computeLineDistances();
  g.add(dash);

  // ── 透明度：on=false 整体淡；sock=0 两个管口淡。每个材质记下自己属于哪一组
  const fadeSet = (root, tag) => root.traverse((o) => { if (o.material && o !== nameSilk && o !== dash) o.userData.fade = tag; });
  fadeSet(g, 'all');
  for (const m of [recvHouse, recvMouth, recvRing, sendHouse, sendMouth, sendRing, arrowIn, arrowTop]) fadeSet(m, 'sock');
  const mats = [];
  g.traverse((o) => { if (o.userData.fade) mats.push(o); });
  const applyFade = (onA, sockA) => {
    for (const o of mats) {
      const a = o.userData.fade === 'sock' ? Math.min(onA, sockA) : onA;
      const mat = o.material;
      mat.transparent = a < 0.999 || !!mat.map;
      mat.opacity = a;
      if (o.isMesh && !mat.map) o.castShadow = a >= 0.999;
    }
  };

  // ── 图例
  const c0 = slotX[0];
  const legend = [
    { at: [c0, SLOT_Y + 0.1, RKZ + 0.3].map((v, i) => v * [w / 7.0, 1, d / 5.8][i]), title: '等待单',
      text: '每条在等的请求一张 ReqState，按 rid 放进 rid_to_state 表。',
      ref: ['python/sglang/srt/managers/tokenizer_manager.py', 5570, 5581] },
    { at: [slotX[1] + 0.5, SLOT_Y + 0.35, RKZ - 0.36].map((v, i) => v * [w / 7.0, 1, d / 5.8][i]), title: '铃 = event',
      text: '协程停在 event.wait() 上等；填好单后 event.set() 叫醒它。',
      ref: ['python/sglang/srt/managers/tokenizer_manager.py', 4303, 4304] },
    { at: [LP.x, BH + 1.1, LP.z].map((v, i) => v * [w / 7.0, 1, d / 5.8][i]), title: 'handle_loop',
      text: '常驻任务，第一次 generate 时才建，一直等在回文本管口收包。',
      ref: ['python/sglang/srt/managers/tokenizer_manager.py', 3955, 3959] },
    { at: [TK.x, BH + 0.5, TK.z].map((v, i) => v * [w / 7.0, 1, d / 5.8][i]), title: '分词器',
      text: '把提示文字切成 token id（A 是 10 个），装好后推进请求管 ①。',
      ref: ['python/sglang/srt/managers/tokenizer_manager.py', 1575, 1580] },
  ];

  // ── 状态
  const cur = { on: 1, sock: 1, loop: 1 };
  const ringPose = (c, r) => {
    c.bell.rotation.z = -0.38 * r;
    for (const m of [c.bellBody, c.knob, c.lip]) K.paint(m, new T.Color(METAL).lerp(new T.Color(HOT), r));
    c.waves.forEach((wv) => { wv.visible = r > 0.02; wv.scale.setScalar(Math.max(0.001, r)); });
    c.slip.visible = r > 0.02; c.slip.scale.setScalar(Math.max(0.001, r));
    c.flagPivot.rotation.z = (1 - r) * -Math.PI / 2 * 0.98;
  };
  const applyAll = () => {
    cards.forEach((c) => {
      const k = c.cur;
      c.g.visible = k.show > 0.01;
      c.g.scale.setScalar(Math.max(0.001, k.show));
      c.g.position.y = SLOT_Y + 0.02 + k.lift * 0.8;
      c.g.position.z = RKZ + k.lift * 0.3;
      c.g.rotation.x = k.lift * 0.22;
      ringPose(c, k.ring);
    });
    loopG.visible = loopPad.visible = cur.loop > 0.01;
    loopG.scale.set(1, Math.max(0.001, cur.loop), 1);
    loopPad.scale.setScalar(Math.max(0.001, cur.loop));
    for (const m of [recvRing, sendRing]) K.paint(m, new T.Color(METAL).lerp(new T.Color(light), cur.sock));
    dash.visible = cur.on < 0.999;
    applyFade(0.35 + 0.65 * cur.on, 0.35 + 0.65 * cur.sock);
  };

  let gen = 0;
  function set(st = {}, animate) {
    const rung = st.rung || [], tickets = (st.tickets || []).filter((r) => !rung.includes(r));
    const all = [...tickets, ...rung];
    const to = {
      on: st.on === false ? 0 : 1,
      sock: (st.sock ?? 2) >= 2 ? 1 : 0,
      loop: st.loop ? 1 : 0,
      cards: cards.map((c, i) => {
        const rid = all[i];
        if (rid) { c.letter(rid); K.paint(c.strip, RID[rid] || STEEL); }
        const isRung = rid && rung.includes(rid);
        return rid ? { show: 1, lift: isRung ? 1 : 0, ring: isRung ? 1 : 0 } : { show: 0, lift: c.cur.lift, ring: c.cur.ring };
      }),
    };
    const me = ++gen;
    if (!animate) {
      cur.on = to.on; cur.sock = to.sock; cur.loop = to.loop;
      cards.forEach((c, i) => Object.assign(c.cur, to.cards[i]));
      applyAll();
      return;
    }
    const from = { ...cur, cards: cards.map((c) => ({ ...c.cur })) };
    K.tween(500, (t) => {
      if (me !== gen) return;
      const L = (a, b) => a + (b - a) * t;
      cur.on = L(from.on, to.on); cur.sock = L(from.sock, to.sock); cur.loop = L(from.loop, to.loop);
      cards.forEach((c, i) => { for (const k of ['show', 'lift', 'ring']) c.cur[k] = L(from.cards[i][k], to.cards[i][k]); });
      applyAll();
    });
  }
  set({}, false);

  return { group, top, stand: [STAND[0] * w / 7.0, STAND[1] * d / 5.8], set, legend };
}
