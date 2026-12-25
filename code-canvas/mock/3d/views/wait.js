// 等待和同步：lock、bell、channel、timer，以及 Item 的种类 future 的 3D 画法。只有画法，没有规矩：状态是构建时算好的。
// 接口和共用的小工具见 ../scene_views.js 开头和 ../references/scene-player.md。
import { VIEWS, ITEMS, ORDER, OVERLAYS, CAPS, C, em, col, mix, lerp, text, texts, sync, slide, keyed, slab, put, tally, headOut, drop, leave, arrive, lz, item, itemSize, happened, as, later, pace, layer } from '../scene_views.js';

const live = (V, prefix) => keyed(V, prefix).filter((g) => !g.userData.leaving);
const word = (V, prefix) => keyed(V, prefix).flatMap(texts).join('|');
// 斜立着的一块面：前沿在 z0，抬起 tilt。u = 从前沿往上走多远，up = 离面多高
const onFace = (z0, tilt, u, up) => [V_TOP + u * Math.sin(tilt) + up * Math.cos(tilt), z0 - u * Math.cos(tilt) + up * Math.sin(tilt)];
const V_TOP = 0.18; // 底板多高
// 地上扩开、淡掉的一圈
function ripple(K, parent, at, color, play, delay = 0, far = 3) {
  const geo = new K.THREE.TorusGeometry(0.5, 0.045, 8, 48); geo.rotateX(Math.PI / 2);
  const g = K.at(K.solid(geo, color, { edges: false, opacity: 0.99 }), ...at);
  g.visible = false; g.userData.set = 'fx:wait';
  parent.add(g);
  play(800, (k) => { g.visible = true; g.userData.fade = 1 - k; g.scale.set(1 + (far - 1) * k, 1, 1 + (far - 1) * k); if (k === 1) drop(K, g); }, delay);
  return g;
}

// ───────────── 牌子：谁拿着、谁在等 ─────────────
// p = { who, n 排第几, mode 'r' / 'w', spin 转着等 }；印着的字依次是 序号、名字、↻、R / W
const PLATE = 0.5;
function plate(V, p) {
  const { K } = V, T = K.THREE, g = new T.Group(), c = V.who(p.who), body = c === C.faint ? '#ffffff' : mix(c, '#ffffff', 0.66), parts = [];
  if (p.n) parts.push(text(K, p.n, 0.32, { ink: C.muted }));
  parts.push(text(K, V.name(p.who), 0.38));
  if (p.spin) {
    const s = new T.Group(), arc = new T.TorusGeometry(0.12, 0.03, 8, 24, Math.PI * 1.5), tip = new T.ConeGeometry(0.075, 0.15, 12);
    arc.rotateX(-Math.PI / 2); tip.rotateX(-Math.PI / 2); tip.translate(0.12, 0, -0.03);
    s.add(K.solid(arc, C.c5, { edges: false }), K.solid(tip, C.c5, { edges: false }));
    Object.assign(s.userData, { w: 0.36, text: '↻' });
    parts.push(s); g.userData.spin = s;
  }
  if (p.mode) {
    const t = text(K, p.mode.toUpperCase(), 0.34, { ink: '#ffffff' }), b = new T.Group();
    b.add(K.box(0.36, 0.04, 0.38, p.mode === 'w' ? C.c5 : C.c2, 0.06, { edges: false }), K.at(t, 0, 0.052, 0));
    b.userData.w = 0.4; parts.push(b);
  }
  const w = parts.reduce((a, q) => a + q.userData.w + 0.05, 0.13);
  let x = -w / 2 + 0.09;
  g.add(K.box(w, 0.12, PLATE - 0.06, body, 0.1));
  for (const q of parts) { g.add(K.at(q, x + q.userData.w / 2, 0.133, 0)); x += q.userData.w + 0.05; }
  g.userData.w = w;
  return g;
}
const plateW = (V, p) => { const g = plate(V, p), w = g.userData.w; drop(V.K, g); return w; };
const green = (V, g) => g.add(V.K.at(V.K.box(g.userData.w + 0.14, 0.08, PLATE + 0.08, C.c6, 0.12, { edges: false }), 0, -0.02, 0)); // 四周露出一圈绿：放行
const readList = (V, role) => live(V, 'pl:').filter((g) => g.userData.role === role).sort((a, b) => a.userData.i - b.userData.i).map((g) => ({ who: g.userData.who, mode: g.userData.mode })); // 现在画着的几块，按先后
// list 的每一项另有 q = [x, y, z, 斜多少, 缩放]。free：这一下被放行的人（事件说的）：还在名单上的跳到新的地方，不在的亮绿、一个接一个升起来走掉；别的走掉的只是淡掉。evs：谁的牌子进场是在演哪条事件（按 who 对）
function plates(V, list, o, free = [], evs = []) {
  const { K } = V, keep = new Set(list.map((p) => 'pl:' + p.who)), pose = (g, q) => { g.position.set(q[0], q[1], q[2]); g.rotation.x = q[3]; g.scale.setScalar(q[4]); };
  const gone = live(V, 'pl:').filter((g) => !keep.has(g.userData.key));
  for (const g of gone) {
    g.userData.leaving = true;
    if (!o.play) { drop(K, g); continue; }
    const y = g.position.y, k = free.indexOf(g.userData.who);
    if (k >= 0) green(V, g);
    o.play(k >= 0 ? 750 : 400, (t) => { g.position.y = y + 0.9 * t * t; g.userData.fade = Math.min(1, 2 - 2 * t); if (t === 1) drop(K, g); }, k > 0 ? 180 * k : 0);
  }
  list.forEach((p, i) => {
    const key = 'pl:' + p.who, sig = JSON.stringify([p.n, p.mode, p.spin]);
    let g = live(V, key).find((h) => h.userData.key === key);
    const old = g;
    if (!g || g.userData.sig !== sig) {
      g = plate(V, p);
      Object.assign(g.userData, { key, sig, who: p.who, mode: p.mode });
      if (old) { g.position.copy(old.position); g.rotation.copy(old.rotation); g.scale.copy(old.scale); drop(K, old); }
      V.dyn.add(g);
    }
    const run = {}, from = [...g.position.toArray(), g.rotation.x, g.scale.x], hop = free.includes(p.who);
    Object.assign(g.userData, { role: p.role, i, run }); // run：后一段接手，前一段没走完的就不再动它
    if (!o.play || (old && from.every((v, j) => Math.abs(v - p.q[j]) < 1e-6))) pose(g, p.q);
    else if (!old) { pose(g, p.q); g.userData.fade = 0; arrive.fall(g, as(o, evs.find((q) => q.who === p.who)).play, 0); }
    else o.play(650, (k) => { if (g.userData.run !== run) return; pose(g, k === 1 ? p.q : from.map((v, j) => lerp(v, p.q[j], k))); if (hop) g.position.y += 0.7 * Math.sin(Math.PI * k); }, gone.length ? 250 : 0);
    if (g.userData.spin && o.play) o.play(900, (k) => { g.userData.spin.rotation.y = -4 * Math.PI * k; });
  });
}
// 一列牌子：左边对齐（align 0）或居中，放不下就一起缩小。at(第几块的中心离列头多远) → [y, z, 斜多少]
function column(V, q, role, x, room, len, at, more = {}) {
  const pitch = Math.min(PLATE + 0.05, len / Math.max(1, q.length));
  return q.map((m, i) => {
    const p = { who: m.who, mode: m.mode, role, n: role === 'wait' ? i + 1 : 0, ...more }, w = plateW(V, p), s = Math.min(1, pitch / PLATE, room / w), [y, z, tilt] = at(pitch * (i + 0.5), pitch * q.length);
    return { ...p, q: [more.center ? x : x + w * s / 2, y, z, tilt, s] };
  });
}
const readPlates = (V, role, by = (p) => p.z) => live(V, 'pl:').filter((g) => g.userData.role === role).sort((a, b) => by(a.position) - by(b.position)).map((g) => [g.userData.who, ...texts(g)]);

// ───────────── lock：斜立着的一把挂锁 ─────────────
VIEWS.lock = {
  make(V) {
    const { K, e, W, D } = V;
    V.h = 1.5; V.tilt = 0.6; V.z0 = D / 2 - 0.2; V.bw = Math.min(2.4, W * 0.46); V.bh = Math.min(1.75, D - 0.75); V.cx = -W / 2 + 0.22 + V.bw / 2; V.rx = V.cx + V.bw / 2 + 0.25;
    slab(V, V_TOP - 0.02, '#fffdf8');
    put(V, text(K, e.title, 0.42, { align: 'l', max: W / 2 - V.rx - 0.1 }), V.rx, V_TOP, lz(V, 33));
  },
  show(V, x, o) { // 一拍里几次拿锁放锁：从现在画着的名单往后，一次一次摆
    const acts = o.beat.flatMap((q, op) => (q.ent === V.e.id && (q.op === 'acquire' || q.op === 'release') ? [[q, happened(V, o, 'granted', 'queued', 'handed').find((v) => v.op === op)]] : []));
    if (acts.length < 2) return this.pose(V, x, o, acts.length ? acts[0][1] : undefined);
    const span = (q) => (q.op === 'release' ? 1000 : 450), p = pace(o, acts.reduce((a, [q]) => a + span(q), 0));
    let held = readList(V, 'hold'), waitq = readList(V, 'wait'), t = 0;
    acts.forEach(([q, ev], i) => {
      if (q.op === 'acquire') (ev.ev === 'granted' ? held : waitq).push({ who: q.who, mode: q.mode });
      else { const to = ev ? ev.to : []; held = [...held.filter((m) => m.who !== q.who), ...waitq.filter((m) => to.includes(m.who))]; waitq = waitq.filter((m) => !to.includes(m.who)); }
      const now = i === acts.length - 1 ? x : { held: [...held], waitq: [...waitq] };
      later(p, t, () => this.pose(V, now, p, ev));
      t += span(q);
    });
  },
  pose(V, x, o, ev) { // ev：这一下规矩决定了什么；to：锁交给了谁
    const to = ev && ev.ev === 'handed' ? ev.to : [], { K, e, D, tilt, bw, bh, cx, rx } = V, T = K.THREE, n = x.held.length, face = (u, up) => onFace(V.z0, tilt, u, up);
    const kind = e.permits ? `已用 ${n} / ${e.permits}` : { rw: 'rw lock', spin: 'spin lock' }[e.kind] || 'mutex';
    const tilted = (obj, u, up) => { const [y, z] = face(u, up); obj.rotation.x = tilt; return K.at(obj, cx, y, z); };
    sync(V, {
      kind: [kind, () => K.at(text(K, kind, 0.32, { ink: C.muted, align: 'l', max: V.W / 2 - rx - 0.1 }), rx, V_TOP, lz(V, 14))],
      body: [String(!!n), () => { const g = new T.Group(); g.add(K.at(K.box(bw, 0.34, bh, n ? '#e9a516' : '#cfd4da', 0.28), 0, 0, -bh / 2)); return tilted(g, 0, 0); }],
      ...(n ? {} : { free: ['', () => { const g = new T.Group(); g.add(text(K, '空着', 0.4, { ink: C.muted })); return tilted(g, bh / 2, 0.36); }] }),
    }, o);
    const R = Math.min(0.5, bw * 0.24), draw = (g, [k]) => { g.children[0].position.z = -0.24 * k; g.children[0].rotation.y = -0.5 * k; }; // 开着：一条腿拔出来、歪到一边
    const sh = slide(V, 'shackle', [n ? 0 : 1], o, () => {
      const g = new T.Group(), arm = new T.Group(), bow = new T.TorusGeometry(R, 0.1, 10, 28, Math.PI), leg = () => { const c = new T.CylinderGeometry(0.1, 0.1, 0.36, 14); c.rotateX(Math.PI / 2); return c; };
      bow.rotateX(-Math.PI / 2);
      arm.position.x = R;
      arm.add(K.at(K.solid(bow, '#868e96', { edges: false }), -R, 0, -0.14), K.at(K.solid(leg(), '#868e96', { edges: false }), 0, 0, 0.04), K.at(K.solid(leg(), '#868e96', { edges: false }), -2 * R, 0, 0.04));
      g.add(arm);
      return tilted(g, bh, 0.17);
    }, draw);
    if (o.play && to.length) o.play(700, (k) => draw(sh, [Math.sin(Math.PI * k) * (k < 1)]), 0, ev); // 换手：弹开一下又扣上
    plates(V, [
      ...column(V, x.held, 'hold', cx, bw - 0.2, bh - 0.2, (d, all) => [...face(bh / 2 + all / 2 - d, 0.35), tilt], { center: true }),
      ...column(V, x.waitq, 'wait', rx, V.W / 2 - rx - 0.1, D / 2 - lz(V, 49), (d) => [V_TOP, lz(V, 49) + d, 0], { spin: e.kind === 'spin' }),
    ], o, to, ev ? [ev] : []);
  },
  read: (V) => ({ kind: word(V, 'kind'), open: live(V, 'shackle').map((g) => g.children[0].rotation.y < -0.1).join('|'), free: word(V, 'free'), held: readPlates(V, 'hold'), waiting: readPlates(V, 'wait') }),
};

// ───────────── bell：挂在架子上的铃，等着的人排在前面 ─────────────
VIEWS.bell = {
  make(V) {
    const { K, e, W, D } = V, T = K.THREE, bx = V.bx = -W / 2 + 0.72, bz = V.bz = -D / 2 + 0.3;
    V.h = 1.3; V.tx = bx + 0.72; V.by = V_TOP + 0.86; // 铃朝人斜着挂：从上往下看也认得出是铃
    slab(V, V_TOP - 0.02, '#fffdf8');
    put(V, K.cyl(0.06, V.by - V_TOP, '#868e96', { edges: false }), bx, V_TOP - 0.02, bz - 0.06);
    put(V, K.solid(new T.TorusGeometry(0.1, 0.035, 8, 24), '#868e96', { edges: false }), bx, V.by + 0.06, bz);
    put(V, text(K, e.title, 0.42, { align: 'l', max: W / 2 - V.tx - (e.kind === 'latch' ? 0.85 : 0.15) }), V.tx, V_TOP, lz(V, 33));
  },
  show(V, x, o) { // 一拍里几次等铃、摇铃：一次一次演
    const E = happened(V, o, 'passed', 'queued', 'rang');
    if (!E.length) return this.pose(V, x, o);
    const span = (q) => (q.ev === 'queued' ? 450 : 1000), p = pace(o, E.reduce((a, q) => a + span(q), 0)), rung = E.findIndex((q) => q.ev === 'rang'), was = live(V, 'bell')[0].userData.rung;
    let waitq = readList(V, 'wait'), left = live(V, 'left').map((g) => +texts(g)[0])[0], t = 0;
    E.forEach((q, i) => {
      if (q.ev === 'queued') waitq.push({ who: q.who });
      if (q.ev === 'rang') { waitq = waitq.filter((m) => !q.woken.includes(m.who)); left = q.left; }
      const now = i === E.length - 1 ? x : { waitq: [...waitq], left, rung: rung >= 0 && i >= rung ? x.rung : was };
      later(p, t, () => this.pose(V, now, p, q));
      t += span(q);
    });
  },
  pose(V, x, o, q) { // q：这一下发生的事
    const { K, e, W, D } = V, T = K.THREE, latch = e.kind === 'latch', on = x.rung || x.left === 0;
    const kind = (e.kind || 'cond') + (x.rung ? ' · 响着' : latch ? (on ? ' · 放行' : ' · 还差') : '');
    sync(V, {
      kind: [kind, () => K.at(text(K, kind, 0.32, { ink: C.muted, align: 'l', max: W / 2 - V.tx - 0.1 }), V.tx, V_TOP, lz(V, 14))],
      ...(latch ? { left: [String(x.left), () => K.at(text(K, x.left, 0.7, { ink: C.c1 }), W / 2 - 0.45, V_TOP, lz(V, 32))] } : {}),
      bell: [String(on), () => {
        const g = new T.Group(), cup = new T.LatheGeometry([[0.001, 0], [0.14, -0.02], [0.25, -0.14], [0.29, -0.42], [0.35, -0.6], [0.47, -0.74], [0.47, -0.8], [0.4, -0.8]].map(([a, b]) => new T.Vector2(a, b)).reverse(), 32), c = on ? '#ffb000' : '#c3c9d0'; // 从下往上转出来，面才朝外
        g.add(K.solid(cup, c, { edges: false, glow: on ? 0.45 : 0 }), K.at(K.solid(new T.SphereGeometry(0.11, 16, 12), on ? '#e8590c' : '#868e96', { edges: false }), 0, -0.84, 0));
        g.rotation.x = -0.85; g.userData.rung = x.rung;
        return K.at(g, V.bx, V.by, V.bz);
      }, q && happened(V, o, 'opened').find((v) => v.op === q.op)],
      ...(x.waitq.length ? {} : { none: ['', () => K.at(text(K, '没人在等', 0.32, { ink: C.muted, align: 'l' }), -W / 2 + 0.25, V_TOP, lz(V, 52) + 0.3)] }),
    }, o);
    // 从左到右排，排满一行换行；还放不下就一起缩小
    const left = -W / 2 + 0.22, top = lz(V, 50), list = x.waitq.map((m, i) => ({ who: m.who, role: 'wait', n: i + 1 })), ws = list.map((p) => plateW(V, p));
    for (let s = 1; ; s *= 0.9) {
      let px = left, row = 0;
      list.forEach((p, i) => { const w = Math.min(ws[i] * s, W - 0.4), k = w / ws[i]; if (px > left && px + w > W / 2 - 0.15) { px = left; row++; } p.q = [px + w / 2, V_TOP, top + (row + 0.5) * (PLATE + 0.04) * s, 0, k]; px += w + 0.1; });
      if (top + (row + 1) * (PLATE + 0.04) * s <= D / 2 || s < 0.3) break;
    }
    plates(V, list, o, q && q.woken, q ? [q] : []);
    if (!q) return;
    if (q.ev === 'rang') { // 没叫到人：波纹是灰的
      const b = live(V, 'bell')[0], hit = q.woken.length || q.left === 0;
      o.play(1000, (k) => { b.rotation.z = 0.5 * Math.sin(6 * Math.PI * k) * (1 - k); }, 0, q);
      for (const d of [0, 200]) ripple(K, V.dyn, [V.bx, V.by - 0.3, V.bz + 0.4], hit ? C.c1 : C.faint, o.play, d);
    }
    if (q.ev === 'passed') { // 来的时候已经响着：牌子亮着绿从前面走过去，不停
      const g = plate(V, { who: q.who }), z = top + 0.5 * PLATE, w = g.userData.w;
      green(V, g); g.userData.set = 'fx:wait'; g.visible = false; V.dyn.add(g);
      o.play(1000, (k) => { g.visible = true; g.position.set(lerp(-W / 2 + w / 2, W / 2 - w / 2, k), V_TOP + 0.1, z); g.userData.fade = Math.min(1, 5 * k, 4 - 4 * k); if (k === 1) drop(K, g); }, 0, q);
    }
  },
  read: (V) => ({ kind: word(V, 'kind'), left: word(V, 'left'), on: live(V, 'bell').map((g) => g.children[0].userData.glow).join('|'), none: word(V, 'none'), waiting: readPlates(V, 'wait', (p) => Math.round(p.z * 10) * 100 + p.x) }),
};

// ───────────── channel：一根横着的玻璃管，左进右出 ─────────────
const FLOOR = 0.42; // 管子里和入口的地面一样高
VIEWS.channel = {
  make(V) {
    const { K, e, W } = V, T = K.THREE, cap = e.cap || 0, r = 0.6, tint = { pipe: C.c6, net: C.c2 }[e.kind] || '#8fb8d8';
    headOut(V, 3.6);
    V.h = 0.1 + 2 * r;
    const inW = V.inW = Math.max(1.5, ...V.ops.filter((q) => q.op === 'send').map((q) => itemSize({ label: V.name(q.item) }).w + 0.3)), x0 = V.x0 = -W / 2 + inW, x1 = V.x1 = W / 2 - 1.35, mid = (x0 + x1) / 2;
    put(V, K.box(inW - 0.12, FLOOR - 0.06, 1, '#e3ddcd', 0.12), -W / 2 + inW / 2 - 0.04, 0.06, 0); // 入口的台子
    put(V, K.box(1.2, 0.06, V.D, '#eceae2', 0.12, { edges: false }), W / 2 - 0.62, 0.06, 0);        // 出口外面等人的地方
    const hoop = (x, c = '#868e96', fat = 0.05) => { const g = new T.TorusGeometry(r, fat, 10, 40); g.rotateY(Math.PI / 2); put(V, K.solid(g, c, { edges: false }), x, 0.1 + r, 0); };
    const glass = (a, b) => {
      const g = new T.CylinderGeometry(r, r, b - a, 36, 1, true); g.rotateZ(Math.PI / 2);
      const m = put(V, K.solid(g, tint, { edges: false, opacity: 0.2 }), (a + b) / 2, 0.1 + r, 0);
      m.material.depthWrite = false; // 不然管子里的字会被挡掉
      hoop(a); hoop(b);
    };
    V.slots = [];
    if (cap) {
      glass(x0, x1);
      const cw = (x1 - x0) / cap;
      for (let i = 0; i < cap; i++) {
        V.slots.push(put(V, K.box(Math.max(0.05, cw - 0.12), 0.04, 0.8, '#ffffff', 0.06), x1 - cw * (i + 0.5), FLOOR - 0.04, 0));
        if (i) hoop(x0 + cw * i, '#a9b3bd', 0.025);
      }
    } else { // 没有缓冲：两截管子隔着一道缝，两头的人都到了才对得上
      glass(x0, mid - 0.16); glass(mid + 0.16, x1);
      for (const s of [-1, 1]) hoop(mid + s * 0.16, C.c1, 0.09);
    }
  },
  show(V, x, o) {
    const { K, e, W, D } = V, n = o.ids.length - x.sendq.length, k = x.sendq.length;
    sync(V, tally(V, (e.cap ? `${n} / ${e.cap}` : '无缓冲') + (k ? ` · ${k} 个等着发` : '') + (x.closed ? ' · 已关闭' : '')), o);
    sync(V, x.closed ? { shut: ['', () => { // 入口盖上一块红色的闸板
      const g = new K.THREE.Group(), lid = new K.THREE.CylinderGeometry(0.66, 0.66, 0.16, 36); lid.rotateZ(Math.PI / 2);
      g.add(K.solid(lid, C.c5));
      return K.at(g, V.x0, 0.7, 0);
    }, happened(V, o, 'closed')[0]] } : {}, o, 'fall');
    plates(V, [
      ...x.sendq.map((m, i) => { const p = { who: m.who, role: 'send' }, w = plateW(V, p); /* 靠后一点，让开进来的连线 */ return { ...p, q: [-W / 2 + 0.06 - w / 2, FLOOR, inZ(i, k) - 0.5, 0, 1] }; }),
      ...column(V, x.recvq, 'recv', W / 2 - 0.62, 1.3, D, (d, all) => [0.14, d - all / 2, 0], { center: true }),
    ], o, happened(V, o, 'delivered', 'received', 'refilled', 'closed').flatMap((q) => ({ delivered: [q.to], closed: q.woken }[q.ev] || [q.from])), happened(V, o, 'waiting')); // 等到了的：交到手里的接收者、Item 进去了的发送者、关闭时放走的
  },
  seat(V, slot, i, sizes) {
    if (slot === 'in') return [-W2(V) + V.inW / 2 - 0.04, FLOOR, inZ(i, sizes.length)];
    const cw = (V.x1 - V.x0) / V.e.cap;
    return [V.x1 - cw * (i + 0.5), FLOOR + (cw < sizes[i].w ? 0.02 * i : 0), 0];
  },
  read: (V) => ({ cap: V.slots.filter((s) => s.parent === V.group).length, tally: word(V, 'tally'), closed: live(V, 'shut').length > 0, send: readPlates(V, 'send'), recv: readPlates(V, 'recv') }),
};
const W2 = (V) => V.W / 2;
const inZ = (i, n) => (n < 2 ? 0 : -0.35 + i * Math.min(0.74, 1.4 / (n - 1))); // 几个人都进不去：从里往外排，最先来的在最里面
ORDER.channel = (g) => -g.position.x * 10 + g.position.z; // 出口那头的在前；入口的几个，最先来的在前

// ───────────── timer：一只秒表，亮着的一圈是剩余时间 ─────────────
VIEWS.timer = {
  make(V) {
    const { K, e, W, D } = V, T = K.THREE, R = V.R = Math.min(0.68, (D - 1.2) / 2), tilt = V.tilt = 0.15;
    V.h = 0.6; V.z0 = D / 2 - 0.12;
    slab(V, V_TOP - 0.02, '#fffdf8');
    put(V, text(K, 'timer' + (e.kind === 'every' ? ' · 周期' : ''), 0.3, { ink: C.muted, align: 'l', max: W - 0.4 }), -W / 2 + 0.25, V_TOP, lz(V, 11));
    put(V, text(K, e.title, 0.4, { align: 'l', max: W - 0.4 }), -W / 2 + 0.25, V_TOP, lz(V, 29));
    V.pose = (obj, up) => { const [y, z] = onFace(V.z0, tilt, R + 0.06, up); obj.rotation.x = tilt; return K.at(obj, 0, y, z); };
    const crown = K.box(0.2, 0.16, 0.18, '#868e96', 0.03), g = new T.Group();
    crown.rotation.y = -0.7;
    g.add(K.at(crown, (R + 0.08) * Math.sin(0.7), 0, -(R + 0.08) * Math.cos(0.7)));
    V.group.add(V.pose(g, 0));
  },
  show(V, x, o) {
    const { K, e, R } = V, T = K.THREE, E = happened(V, o, 'fired'), p = pace(o, 1400 * E.length), late = E.length ? 1400 * (E.length - 1) + 550 : 0, s = x.armed ? String(x.for) : '空闲';
    sync(V, {
      dial: [String(x.armed), () => { const g = new T.Group(); g.add(K.cyl(R, 0.14, x.armed ? '#ffffff' : '#dcdfe3', { seg: 48 })); g.userData.armed = x.armed; return V.pose(g, 0); }],
      face: [s, () => { const g = new T.Group(); g.add(text(K, s, 0.44, { ink: x.armed ? C.ink : C.muted, max: 2 * R - 0.3 })); return V.pose(g, 0.16); }],
    }, p, 'fade', late);
    const times = (n, wait) => sync(layer(V, 'times'), { fired: [String(n), () => K.at(text(K, '×' + n, 0.42, { ink: C.muted, align: 'l', max: V.W / 2 - R - 0.2 }), R + 0.16, V_TOP, V.z0 - R)] }, p, 'fade', wait);
    if (e.kind === 'every' && !E.length) times(x.fired, 0);
    const draw = (g, v) => { // 从十二点起顺时针，剩多少就亮多少
      for (const ch of [...g.children]) drop(K, ch);
      const ring = (part, r, c) => { const t = new T.TorusGeometry(R - 0.05, r, 10, Math.max(3, Math.ceil(56 * part)), 2 * Math.PI * part); t.rotateZ(Math.PI / 2 - 2 * Math.PI * part); t.rotateX(-Math.PI / 2); g.add(K.solid(t, c, { edges: false })); };
      ring(1, 0.06, '#b9bfc7');
      if (v > 0) ring(v, 0.1, C.c1);
      g.userData.v = v;
    };
    let g = live(V, 'arc')[0];
    if (!g) { g = V.pose(new T.Group(), 0.14); g.userData = { key: 'arc', v: x.left }; V.dyn.add(g); draw(g, x.left); }
    const was = g.userData.v, run = (a, b, ms, delay, ev) => p.play(ms, (k) => draw(g, k === 1 ? b : lerp(a, b, k)), delay, ev);
    E.forEach((q, i) => { // 走到头，响一下；又重新开始计时的再上满
      const t = 1400 * i, [y, z] = onFace(V.z0, V.tilt, R, 0.3), full = i < E.length - 1 ? +q.rearmed : x.left;
      run(i ? +E[i - 1].rearmed : was, 0, 500, t, q);
      for (const d of [0, 180]) ripple(K, V.dyn, [0, y, z], C.c5, p.play, t + 500 + d, 3.6);
      if (full) run(0, full, 500, t + 900);
      if (e.kind === 'every') later(p, t + 550, () => times(q.count, 0));
    });
    if (!E.length && was !== x.left) { if (o.play) run(was, x.left, 650, 0); else draw(g, x.left); }
  },
  read(V) {
    const arcs = live(V, 'arc'), left = arcs.map((g) => (g.children[1] ? +(g.children[1].children.length ? 0 : g.children[1].geometry.parameters.arc / 2 / Math.PI).toFixed(3) : 0));
    return { armed: live(V, 'dial').map((g) => g.userData.armed).join('|'), left: left.length === 1 ? left[0] : left, face: word(V, 'face'), fired: word(layer(V, 'times'), 'fired') };
  },
};

// ───────────── Future：先空着、以后才有值的 Item ─────────────
CAPS.future = true;
const futText = (d) => (d.fut.s === 'wait' ? `${d.label} …` : `${d.label} ${d.fut.s === 'ok' ? '=' : '✕'} ${d.fut.v}`);
const futColor = (d) => (d.fut.s === 'err' ? 'c5' : d.color);
function thenChip(K, label, dead) { // 挂着的回调；dead：不会再被调用了
  const g = new K.THREE.Group(), t = text(K, 'λ ' + label, 0.32, { ink: '#ffffff' }), w = t.userData.w + 0.14;
  g.add(K.box(w, 0.14, 0.4, dead ? C.faint : C.c3, 0.12), K.at(t, 0, 0.152, 0));
  g.userData.w = w;
  return g;
}
// 几个标签从右上角往右排；label → 中心离 Item 中心多远
const chipAt = (K, chips, s) => { let x = s.w / 2 - 0.3; return chips.map((g) => { x += g.userData.w + 0.06; return K.at(g, x - g.userData.w / 2 - 0.06, s.h, -s.d / 2 - 0.02); }); };
ITEMS.future = {
  size: (d) => itemSize({ label: futText(d) }),
  make(K, d) {
    const s = ITEMS.future.size(d);
    if (d.fut.s !== 'wait') return item(K, { label: futText(d), color: futColor(d), tag: d.tag });
    const g = new K.THREE.Group(), c = col(d.color), ghost = K.box(s.w - 0.04, s.h, s.d - 0.04, '#ffffff', 0.05, { edges: false, opacity: 0.45 });
    ghost.material.depthWrite = false;
    g.add(ghost);
    const dash = (len, put3, along) => { const n = Math.max(2, Math.round(len / 0.24)), p = len / n; for (let i = 0; i < n; i++) g.add(K.at(K.box(along ? p * 0.62 : 0.055, 0.055, along ? 0.055 : p * 0.62, c, 0.01, { edges: false }), ...put3(-len / 2 + p * (i + 0.5)))); };
    for (const y of [0, s.h - 0.05]) for (const q of [-1, 1]) { dash(s.w, (t) => [t, y, q * s.d / 2], true); dash(s.d, (t) => [q * s.w / 2, y, t], false); }
    g.add(K.at(text(K, futText(d), 0.4, { ink: mix(c, '#000000', 0.3) }), 0, s.h + 0.012, 0));
    for (const chip of chipAt(K, d.fut.then.map((l) => thenChip(K, l)), s)) g.add(chip);
    if (d.tag) { const t = text(K, d.tag, 0.3, { ink: '#ffffff' }); g.add(K.at(K.box(t.userData.w + 0.16, 0.16, 0.4, C.c5, 0.08), -s.w / 2, s.h, -s.d / 2), K.at(t, -s.w / 2, s.h + 0.172, -s.d / 2)); }
    return g;
  },
};

// ───────────── 跨实体的：等待线（通道两头的连线是普通连线，播放器自己带出来） ─────────────
// 每样东西在 userData.ends 里写它两头各在哪个实体：播放器按这个调暗；淡入淡出照常用 userData.fade
const piece = (T, c, a, b) => { const p = new T.Curve(); p.getPoint = (t, v = new T.Vector3()) => c.getPointAt(a + (b - a) * t, v); return p; }; // 一条曲线从 a 到 b 的一段
function line(X, g, curve, color, r, dash, gap, tip) { // 重画 g 里的线
  const { K } = X, T = K.THREE, len = curve.getLength(), tube = (c, n) => K.solid(new T.TubeGeometry(c, n, r, 8), color, { edges: false });
  for (const ch of [...g.children]) drop(K, ch);
  if (!dash) g.add(tube(curve, 40));
  else for (let t = 0; t < len; t += dash + gap) g.add(tube(piece(T, curve, t / len, Math.min(1, (t + dash) / len)), 5));
  const cone = new T.ConeGeometry(tip, tip * 2.4, 16); cone.translate(0, -tip * 1.2, 0);
  const head = K.solid(cone, color, { edges: false });
  head.position.copy(curve.getPoint(1)); head.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), curve.getTangent(1));
  g.add(head);
  g.userData.curve = curve;
}
export const homeOf = (X, st, id) => (X.ENT[id] ? id : (Object.keys(st.loc).find((k) => st.loc[k].includes(id)) || '').split('/')[0]);
// 占地：一个实体，或一个 Item（按它此刻的样子）
export function rect(X, st, id) {
  if (X.ENT[id]) { const v = X.V[id], p = v.group.position; return { x: p.x, z: p.z, y: 0, w: v.W / 2, d: v.D / 2, h: v.h, thread: X.ENT[id].type === 'thread' }; }
  const p = X.itemAt(id), d = { label: id, ...st.item[id] }, s = itemSize(d);
  return p && { x: p.x, z: p.z, y: p.y, w: s.w / 2, d: s.d / 2, h: s.h };
}
export function awaitCurve(X, st, who, fut) {
  const T = X.K.THREE, A = rect(X, st, who), B = rect(X, st, fut);
  if (!A || !B) return null;
  const y = B.y + B.h / 2, v = (a, b, c) => new T.Vector3(a, b, c), bez = (...p) => new T.CubicBezierCurve3(...p);
  if (Math.abs(B.x - A.x) < A.w && Math.abs(B.z - A.z) < A.d) { const a = v(A.x + A.w - 0.42, 1.1, A.z - A.d + 0.5), b = v(B.x + B.w + 0.05, y, B.z); return bez(a, v(a.x + 0.8, 1.2, a.z), v(b.x + 0.8, y, b.z), b); } // Future 在他自己手里：从小人身上连过去
  if (!X.ENT[who]) { const a = v(A.x, A.y + A.h, A.z - A.d), b = v(B.x, B.y + B.h, B.z - B.d), up = 0.8 + 0.25 * a.distanceTo(b); return bez(a, v(a.x, a.y + up, a.z), v(b.x, b.y + up, b.z), b); } // Item 等 Future：从顶面的后沿跨过去（不压着字），不穿过同一排的别人
  const gx = Math.abs(B.x - A.x) - A.w - B.w, gz = Math.abs(B.z - A.z) - A.d - B.d;
  if (gx > gz) { const s = Math.sign(B.x - A.x), a = v(A.x + s * A.w, y, Math.max(A.z - A.d + 0.4, Math.min(A.z + A.d - 0.4, B.z))), b = v(B.x - s * (B.w + 0.05), y, B.z), m = Math.max(0.6, gx / 2); return bez(a, v(a.x + s * m, y, a.z), v(b.x - s * m, y, b.z), b); }
  const s = Math.sign(B.z - A.z), a = v(A.w > 1.5 ? A.x + A.w - 0.3 : A.x, y, A.z + s * (A.d + 0.05)), b = v(B.x + B.w + 0.05, y, B.z + 0.12); // 从右边进：不压行名，也躲开线程前沿的状态牌
  const chips = st.item[fut].fut.then.reduce((n, l) => n + em('λ ' + l) * 0.37 + 0.2, 0); // 挂着回调就再往右绕，不从标签底下钻
  return bez(a, v(chips ? Math.max(a.x, b.x + chips + 0.3) : a.x, y, a.z + s * gz * 0.7), v(b.x + 1.3 + chips * 0.7, y, b.z - (chips ? 0 : s * 0.5)), b);
}
OVERLAYS.push({
  show(X, st, o) {
    const { K } = X, T = K.THREE, G = X.group, find = (key) => G.children.find((g) => g.userData.key === key && !g.userData.leaving);
    const want = {};
    for (const id in st.item) for (const who of (st.item[id].fut || {}).waiters || []) want[`await:${id}<${who}`] = [who, id];
    for (const g of [...G.children]) if (String(g.userData.key).startsWith('await:') && !want[g.userData.key] && !g.userData.leaving) { g.userData.leaving = true; leave(K, g, o.play); }
    for (const key in want) {
      const [who, id] = want[key], had = find(key), g = had || new T.Group();
      if (!had) { g.userData = { key }; G.add(g); if (o.play) { g.userData.fade = 0; arrive.fade(g, as(o, o.events.find((q) => q.ev === 'awaited' && !q.ready && q.item === id && q.who === who)).play, 0); } }
      g.userData.ends = [homeOf(X, st, who), homeOf(X, st, id)];
      const draw = () => { // 两头的东西挪了才重画
        const c = awaitCurve(X, st, who, id), at = c && [c.v0, c.v3].flatMap((p) => p.toArray()).map((n) => n.toFixed(3)).join();
        if (c && at !== g.userData.at) { g.userData.at = at; line(X, g, c, C.c5, 0.045, 0.2, 0.14, 0.13); }
      };
      draw();
      if (o.play) o.play(1200, draw);
    }
    // Future 这一拍的事，一件接一件：有了结果，结果沿等待线传给等的人；挂着的回调成功了亮着飞起来，失败了变灰掉下去
    // 刚来等、同一拍就有了结果的：等待线先挂上，轮到出结果时再撤
    const brief = (q) => q.ev === 'awaited' && !q.ready && !want[`await:${q.item}<${q.who}`];
    const E = o.events.filter((q) => ['settled', 'called', 'dropped', 'awaited'].includes(q.ev) && (q.ev !== 'awaited' || q.ready || brief(q))), turns = [...new Set(E.map((q) => q.op))], p = pace(o, 600 * turns.length + 900);
    for (const q of E) {
      const r = rect(X, st, q.item), home = [homeOf(X, st, q.item)], t = 600 * turns.indexOf(q.op);
      if (!r) continue;
      const ok = q.ev === 'settled' ? q.ok : st.item[q.item].fut.s === 'ok', fx = (g) => { g.visible = false; g.userData.set = 'fx:wait'; g.userData.ends = home; G.add(g); return g; };
      if (brief(q)) {
        const c = awaitCurve(X, st, q.who, q.item), g = fx(new T.Group()), end = 600 * turns.indexOf(E.find((v) => v.ev === 'settled' && v.item === q.item && v.op > q.op).op);
        g.userData.ends = [homeOf(X, st, q.who), ...home];
        if (c) line(X, g, c, C.c5, 0.045, 0.2, 0.14, 0.13);
        p.play(360, (k) => { g.visible = true; g.userData.fade = k; }, t, q);
        p.play(320, (k) => { g.userData.fade = 1 - k; if (k === 1) drop(K, g); }, end);
        continue;
      }
      if (q.ev === 'settled') ripple(K, G, [r.x, r.y + 0.1, r.z], ok ? C.c6 : C.c5, as(p, q).play, t).userData.ends = home;
      for (const who of q.ev === 'settled' ? q.woken : q.ev === 'awaited' ? [q.who] : []) {
        const c = awaitCurve(X, st, who, q.item);
        if (!c) continue;
        const m = fx(K.solid(new T.SphereGeometry(0.16, 20, 14), ok ? C.c6 : C.c5, { edges: false, glow: 0.4 }));
        p.play(800, (k) => { m.visible = true; m.position.copy(c.getPoint(1 - k)); if (k === 1) drop(K, m); }, t + 200, q);
      }
      if (q.labels) for (const chip of chipAt(K, q.labels.map((l) => thenChip(K, l, q.ev === 'dropped')), itemSize({ ...st.item[q.item] }))) {
        const y = chip.position.y + r.y, called = q.ev === 'called';
        chip.position.add(new T.Vector3(r.x, r.y, r.z)); const x = chip.position.x, z = chip.position.z;
        fx(chip);
        p.play(1200, (k) => {
          chip.visible = true; chip.userData.fade = Math.min(1, 2.5 - 2.5 * k);
          if (called) { chip.position.y = y + 1.1 * k; chip.scale.setScalar(1 + 0.25 * Math.sin(Math.PI * k)); } else { chip.position.set(x + 0.5 * k, y + 0.3 * k - 0.9 * k * k, z + 0.9 * k); chip.rotation.x = 0.9 * k; }
          if (k === 1) drop(K, chip);
        }, t, q);
      }
    }
  },
  // 线的两头落在谁身上：从曲线的端点反推
  read(X) {
    const out = { await: [], chanItems: {}, left: 0 }, gap = (p, q, w, d) => Math.hypot(Math.max(0, Math.abs(p.x - q.x) - w), Math.max(0, Math.abs(p.z - q.z) - d));
    const spots = Object.keys(X.S.items || {}).map((id) => [id, X.itemAt(id)]).filter(([, p]) => p), best = (list) => list.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
    const ents = (p) => X.S.entities.filter((e) => e.type !== 'group').map((e) => { const v = X.V[e.id], c = v.group.position; return [e.id, gap(p, { x: c.x + (v.pad.r - v.pad.l) / 2, z: c.z + (v.pad.front - v.pad.back) / 2 }, (v.W + v.pad.l + v.pad.r) / 2, (v.D + v.pad.back + v.pad.front) / 2)]; });
    const items = (p) => spots.map(([id, q]) => [id, Math.hypot(p.x - q.x, p.z - q.z + 0.37) < 0.15 ? -1 : gap(p, q, 0.55, 0.37) + 0.01]);
    for (const g of X.group.children) {
      const key = String(g.userData.key), c = g.userData.curve;
      if (key.startsWith('await:')) out.await.push([best([...ents(c.getPoint(0)), ...items(c.getPoint(0))]), best(items(c.getPoint(1)))]);
      else if (g.userData.set === 'fx:wait') out.left++; // 动画放完该拿走的
    }
    for (const e of X.S.entities) if (e.type === 'channel') { // 管子里的和停在入口的
      const v = X.V[e.id], o = v.group.position, near = spots.filter(([, p]) => Math.abs(p.x - o.x) <= v.W / 2 && Math.abs(p.z - o.z) <= 1.1).sort((a, b) => ORDER.channel({ position: a[1] }) - ORDER.channel({ position: b[1] }));
      out.chanItems[e.id] = { tube: near.filter(([, p]) => p.x - o.x > v.x0).map(([id]) => id), door: near.filter(([, p]) => p.x - o.x <= v.x0).map(([id]) => id) };
    }
    out.await.sort();
    return out;
  },
});
