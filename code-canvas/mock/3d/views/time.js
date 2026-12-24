// 时间和控制：timeline、gate、version 的 3D 画法。只有画法，没有规矩：状态是构建时算好的。
// 接口和共用的小工具见 ../scene_views.js 开头和 ../references/scene-player.md。
import { VIEWS, C, col, em, mix, pick, text, texts, sync, slide, keyed, retire, slab, put, headIn, headOut, drop, lz, happened, as, later, pace, layer } from '../scene_views.js';

const FLAG = '#e8590c'; // “现在”“当前”：和栈的“顶”同一个颜色
const OK = C.c6, NO = C.c5, DIM = '#adb5bd';

// 类别和标题写在一行：下面多留一行的地方
function headRow(V, kind) {
  const { K, e, W } = V, k = put(V, text(K, e.kind || kind, 0.29, { ink: C.muted, align: 'l' }), -W / 2 + 0.28, V.h + 0.012, lz(V, 15)), x = k.userData.w + 0.4;
  put(V, text(K, e.title, 0.42, { align: 'l', max: W - 0.3 - x }), -W / 2 + x, V.h + 0.012, lz(V, 14));
}

// ───────────── timeline：一张矮桌，道是长槽，块是槽里的砖，消息从一条道拱到另一条道 ─────────────
const HEAD = 0.5, BRICK = 0.4; // 栏名那一行多深；砖多厚
// 栏 → 第几份到第几份（从 0 数，不含尾）
const partsOf = (e, c) => { const s = e.split || 1; return Array.isArray(c) ? [(c[0] - 1) * s + c[1] - 1, (c[0] - 1) * s + c[1]] : [(c - 1) * s, c * s]; };
VIEWS.timeline = {
  make(V) {
    const { K, e, W, D } = V, s = e.split || 1, names = Math.max(...e.lanes.map((l) => em(l.label))) * 0.38 / 0.88 + 0.5;
    headOut(V, 0);
    V.x0 = -W / 2 + names; V.cw = (W - names) / e.cols; V.pw = V.cw / s;
    V.lh = (D - HEAD) / e.lanes.length; V.bd = Math.min(0.95, V.lh * 0.54);
    V.z = Object.fromEntries(e.lanes.map((l, i) => [l.id, -D / 2 + HEAD + V.lh * (i + 0.5)]));
    V.floor = 0.24; V.h = V.floor + BRICK + 0.1;
    put(V, K.box(W, 0.18, D, '#e9ecef', 0.15), 0, 0.06, 0);
    V.lanes = e.lanes.map((l) => {
      put(V, K.box(W - names - 0.04, 0.02, V.bd + 0.14, '#d3d8de', 0.06, { edges: false }), V.x0 + (W - names) / 2, V.floor - 0.01, V.z[l.id]);
      return put(V, text(K, l.label, 0.38, { align: 'l' }), -W / 2 + 0.2, V.floor + 0.02, V.z[l.id]);
    });
    for (let i = 0; i < e.cols * s; i++) if (i) { // 栏与栏之间一道实线，一栏里的几份之间一道浅线
      const main = i % s === 0;
      put(V, K.box(main ? 0.05 : 0.025, 0.012, D - HEAD, main ? '#868e96' : '#b8bfc7', 0.01, { edges: false }), V.x0 + i * V.pw, V.floor + 0.012, HEAD / 2);
    }
  },
  show(V, x, o) {
    const { K, e } = V, T = K.THREE;
    sync(V, Object.fromEntries(Array.from({ length: e.cols }, (_, i) => {
      const on = x.now === i + 1, l = String(e.colLabels ? e.colLabels[i] : i + 1), s = on ? l + ' · 现在' : l;
      return ['col:' + i, [s, () => K.at(text(K, s, 0.36, { ink: on ? mix(FLAG, '#000000', 0.12) : C.muted, max: V.cw - 0.1 }), V.x0 + (i + 0.5) * V.cw, V.floor + 0.03, -V.D / 2 + HEAD / 2)]];
    })), o);
    if (x.now) slide(V, 'now', [V.x0 + (x.now - 1) * V.cw], o, () => { // 整栏一层底色，左边立一面半透明的矮墙（比砖矮一点，不切砖上的字），后沿一根高一点的立柱
      const g = new T.Group();
      g.add(K.at(K.box(V.cw, 0.014, V.D, '#ffc078', 0.02, { edges: false, opacity: 0.5 }), V.cw / 2, V.floor, 0));
      g.add(K.at(K.box(0.08, BRICK - 0.03, V.D, FLAG, 0.02, { edges: false, opacity: 0.7 }), 0, V.floor, 0), K.at(K.cyl(0.07, 0.6, FLAG, { edges: false }), 0, V.floor, -V.D / 2 + 0.07));
      return g;
    }, (g, [px]) => { g.position.x = px; });
    else retire(V, 'now', new Set(), o);

    retire(V, 'blk:', new Set(Object.keys(x.blocks).map((id) => 'blk:' + id)), o);
    for (const [id, b] of Object.entries(x.blocks)) {
      const a = partsOf(e, b.col)[0], z = partsOf(e, b.to ?? b.col)[1], X = V.x0 + a * V.pw + 0.03, len = (z - a) * V.pw - 0.06;
      const c = V.isItem(b.who) ? V.who(b.who) : col(b.color), sig = JSON.stringify([b.label, c, len]);
      slide(V, 'blk:' + id, [X, V.z[b.lane], len], o, () => new T.Group(), (g, [px, pz, l]) => {
        if (g.userData.shown !== sig) { // 换了字、颜色或长短：砖和字重做（长到多长、字就按多长排）
          for (const ch of [...g.children]) drop(K, ch);
          const body = K.solid(new T.BoxGeometry(1, BRICK, V.bd), c);
          g.add(K.at(body, 0, BRICK / 2, 0), brickText(K, b.label, len - 0.12, V.bd));
          g.userData.shown = sig;
        }
        const w = Math.max(0.01, l);
        g.position.set(px + w / 2, V.floor, pz);
        g.children[0].scale.x = w;
        g.children[1].userData.fade = Math.min(1, w / len) ** 3; // 砖还短的时候字先不露出来
      }, [X, V.z[b.lane], 0.01]); // 新的一块从左往右长出来
    }

    retire(V, 'msg:', new Set(Object.keys(x.msgs).map((id) => 'msg:' + id)), o);
    for (const [id, m] of Object.entries(x.msgs)) {
      const mid = ([lane, c]) => { const [a, z] = partsOf(e, c); return [V.x0 + (a + z) / 2 * V.pw, V.z[lane]]; };
      const [ax, az] = mid(m.from), [bx, bz] = mid(m.to), s = Math.sign(bz - az) * (V.bd / 2 - 0.03); // 从砖靠着对方的那条边出入，不压着砖上的字
      const q = [ax, az + s, bx, bz - s];
      slide(V, 'msg:' + id, q, o, () => new T.Group(), (g, p) => drawMsg(V, g, m, p, q), [q[0], q[1], q[0], q[1]]);
    }
  },
  read(V) {
    const { e } = V, s = e.split || 1, part = (x) => (x - V.x0) / V.pw, lane = (z) => pick(e.lanes, z, (l) => V.z[l.id]).id;
    const blocks = {}, msgs = {}, place = (p) => [lane(p.z), +part(p.x).toFixed(1)];
    for (const g of keyed(V, 'blk:')) { const w = g.children[0].scale.x / 2; blocks[g.userData.key.slice(4)] = [lane(g.position.z), Math.round(part(g.position.x - w)), Math.round(part(g.position.x + w)), texts(g).join('')]; }
    for (const g of keyed(V, 'msg:')) {
      const by = (n) => g.children.find((c) => c.name === n), a = by('start').position, lost = !!by('cross'), end = (by('cross') || by('head')).position;
      const b = lost ? { x: 2 * end.x - a.x, z: 2 * end.z - a.z } : end; // 断在半路的：照已经走的一半推出它本来要去哪
      msgs[g.userData.key.slice(4)] = [place(a), place(b), texts(g).join(''), lost];
    }
    const heads = keyed(V, 'col:').sort((a, b) => a.position.x - b.position.x).map((g) => texts(g).join(''));
    return { lanes: V.lanes.flatMap(texts), heads, now: keyed(V, 'now').map((g) => Math.round(part(g.position.x) / s) + 1), blocks, msgs };
  },
};
// 砖上的字：一行放不下就缩，缩到太小就折成两行
function brickText(K, s, w, d) {
  const g = new K.THREE.Group(), fit = (t, tall) => Math.min(tall, w / (em(t) / 0.88)), one = fit(s, Math.min(0.42, d * 0.6)), half = Math.ceil(s.length / 2);
  const two = [s.slice(0, half), s.slice(half)], small = Math.min(...two.map((t) => fit(t, d * 0.4)));
  const lines = one < 0.26 && small > one * 1.2 ? two : [s], size = lines.length > 1 ? small : one;
  lines.forEach((t, i) => g.add(K.at(text(K, t, size, { ink: '#ffffff' }), 0, BRICK + 0.012, (i - (lines.length - 1) / 2) * size * 1.15)));
  return g;
}
function drawMsg(V, g, m, [ax, az, bx, bz], to) {
  const { K } = V, T = K.THREE, y = V.floor + BRICK, v3 = (x, h, z) => new T.Vector3(x, h, z), c = m.lost ? NO : '#495057';
  for (const ch of [...g.children]) drop(K, ch);
  const add = (name, obj, p) => { obj.name = name; obj.position.copy(p); g.add(obj); return obj; };
  const a = v3(ax, y, az), b = v3(bx, y, bz), d = b.clone().sub(a), far = d.length(), lift = 0.06 + 0.22 * Math.abs(to[2] - to[0]); // 直着过去的几乎不拱：拱起来箭头就倒着落了
  add('start', K.solid(new T.SphereGeometry(0.09, 16, 12), c, { edges: false }), a);
  const full = new T.CubicBezierCurve3(a, a.clone().addScaledVector(d, 0.3).setY(y + lift), b.clone().addScaledVector(d, -0.3).setY(y + lift), b);
  if (far > 0.05) {
    const path = m.lost ? new T.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => full.getPoint(i / 24))) : full;
    g.add(K.solid(new T.TubeGeometry(path, 24, 0.055, 8), c, { edges: false }));
    const end = path.getPoint(1);
    if (m.lost) {
      const x = add('cross', new T.Group(), end);
      for (const r of [-1, 1]) { const bar = K.box(0.52, 0.12, 0.12, c, 0.02, { edges: false }); bar.rotation.y = r * Math.PI / 4; x.add(bar); }
    } else {
      const tall = Math.min(0.4, far * 0.6), cone = new T.ConeGeometry(tall * 0.42, tall, 16); cone.translate(0, -tall / 2, 0);
      add('head', K.solid(cone, c, { edges: false }), end).quaternion.setFromUnitVectors(v3(0, 1, 0), full.getTangent(1));
    }
  }
  if (m.label) { // 字写在挨着终点（断掉的：挨着断口）的那道空当里、箭头的右边；右边出界了就写到起点的左边。上面那条道的砖有厚度，所以靠着下面那条道写
    const w = em(m.label) * 0.32 / 0.88, down = to[3] > to[1], x1 = m.lost ? (to[0] + to[2]) / 2 + 0.2 : to[2], side = to[2] - to[0] < 0.1 ? 0.24 : 0.14, right = x1 + side + w < V.W / 2 + 0.15;
    const gap = V.lh - V.bd + 0.06, atTo = right && !m.lost, edge = atTo ? to[3] : to[1], low = atTo === down ? edge : edge + gap; // 这道空当下面那条道的后沿
    const t = text(K, m.label, 0.32, { ink: mix(c, '#000000', 0.15), align: right ? 'l' : 'r' });
    t.position.set(right ? x1 + side : to[0] - side, V.floor + BRICK + 0.03, m.lost && right ? (to[1] + to[3]) / 2 : low - 0.21);
    g.add(t);
  }
}

// ───────────── gate：左边一条条规则（或一排票），右边一根真的会抬起放下的栏杆 ─────────────
const SIGN = { '<=': '≤', '>=': '≥', '!=': '≠', '==': '=' };
const ANGLE = { open: 78, wait: 32, shut: 0 };
VIEWS.gate = {
  make(V) {
    const { K, e, W, D } = V, T = K.THREE;
    V.h = 0.2;
    slab(V, V.h, '#fffdf8');
    if (e.votes) headRow(V, 'gate'); else headIn(V, V.h + 0.012, e.kind || 'gate');
    const len = V.arm = Math.min(1.75, W * 0.27), px = W / 2 - 0.4, pz = V.az = D / 2 - 0.75;
    V.left = -W / 2 + 0.28; V.room = px - len - 0.35 - V.left; // 规则能用的宽
    put(V, K.box(0.36, 0.62, 0.4, '#495057', 0.06), px, V.h, pz);
    put(V, K.box(0.12, 0.42, 0.3, '#868e96', 0.03), px - len + 0.06, V.h, pz); // 栏杆放下时搁在这个架子上
    V.pivot = [px, V.h + 0.52, pz + 0.12];
    if (e.votes) return;
    const top = 1.25, step = (D - top - 0.1) / e.rules.length, side = (k) => Math.max(...e.rules.map((r) => em(r[k] + ' ') + Math.max(...V.ops.filter((q) => q.op === 'check' && (q.rule ?? e.rules[0].id) === r.id).map((q) => em(q[k])), 0.6)));
    const L = side('a'), R = side('b'), lamp = 0.65;
    V.fs = Math.min(0.44, step * 0.62, (V.room - lamp) / ((L + R + 1.7) / 0.88));
    V.cx = V.left + lamp + (L + 0.85) * V.fs / 0.88; // 比较符排成一列
    V.rz = (i) => -D / 2 + top + step * (i + 0.5);
  },
  show(V, x, o) {
    const { K, e } = V, T = K.THREE, top = V.h + 0.012;
    const ball = (state, r) => K.solid(new T.SphereGeometry(r, 24, 16), state === undefined ? DIM : state ? OK : NO, { edges: false, opacity: state === undefined ? 0.45 : 1 });
    const mark = (state, r, y) => K.at(text(K, state ? '✓' : '✕', r * 1.5, { ink: '#ffffff' }), 0, y, r * 0.2);
    const poll = (votes, o, ev) => { // ev：最后这一票是哪条事件
      const n = e.votes.of, pitch = Math.min(0.95, V.room / n), r = Math.min(0.27, pitch * 0.4), z = -V.D / 2 + 1.32, want = {};
      for (let i = 0; i < n; i++) {
        const v = votes[i];
        want['vote:' + i] = [JSON.stringify(v || null), () => {
          const g = new T.Group(), b = K.at(ball(v && v.yes, r), 0, r, 0);
          g.add(b);
          if (v) g.add(mark(v.yes, r, 2 * r + 0.02), K.at(text(K, V.name(v.who), 0.32, { ink: mix(V.who(v.who), '#000000', 0.25), max: pitch }), 0, 0.012, r + 0.32));
          return K.at(g, V.left + pitch * (i + 0.5), V.h, z);
        }, i === votes.length - 1 ? ev : undefined];
      }
      const s = `赞成 ${votes.filter((v) => v.yes).length} · 需要 ${e.votes.need}`;
      want.sum = [s, () => K.at(text(K, s, 0.36, { align: 'l', max: V.room }), V.left, top, V.D / 2 - 0.34)];
      sync(layer(V, 'votes'), want, o);
    };
    const light = (rule, r, o, ev) => { // 一条规则：两边的数和灯
      const f = V.fs, off = 0.85 * f / 0.88, L = layer(V, 'rule:' + rule.id), same = ev && L.dyn.children.find((g) => !g.userData.leaving && g.userData.sig === JSON.stringify(r));
      if (same) { const { lamp } = same.userData; o.play(600, (k) => { const s = Math.sin(Math.PI * k); lamp.scale.setScalar(1 + 0.5 * s); lamp.userData.fade = 1 - 0.6 * Math.sin(2 * Math.PI * k) ** 2; }, 0, ev); } // 又比了一次，还是这个结果：灯闪一下
      sync(L, { ['rule:' + rule.id]: [JSON.stringify(r || null), () => {
        const g = new T.Group(), side = (name, val, dir) => { // 名字淡、数深，都朝着比较符靠
          const a = text(K, name, f, { ink: C.muted, align: dir < 0 ? 'r' : 'l', bold: false }), b = text(K, val, f, { align: dir < 0 ? 'r' : 'l' }), first = dir < 0 ? b : a, next = dir < 0 ? a : b;
          g.add(K.at(a, 0, top, 0), K.at(b, 0, top, 0));
          first.position.x = V.cx + dir * off; next.position.x = first.position.x + dir * (first.userData.w * 0.9 + f * 0.35);
        };
        side(rule.a, r ? r.a : '?', -1);
        g.add(K.at(text(K, SIGN[rule.cmp] || rule.cmp, f * 1.1), V.cx, top, 0));
        side(rule.b, r ? r.b : '?', 1);
        const lamp = new T.Group();
        lamp.add(K.cyl(0.27, 0.1, '#495057', { edges: false }), K.at(ball(r && r.ok, 0.22), 0, 0.2, 0));
        if (r) lamp.add(mark(r.ok, 0.22, 0.44));
        g.add(K.at(lamp, V.left + 0.27, V.h, 0));
        g.userData.lamp = lamp;
        return K.at(g, 0, 0, V.rz(e.rules.indexOf(rule)));
      }, ev] }, o);
    };
    const swing = (v, o) => { // 结论：牌子换字，栏杆换成那个颜色、绕着柱子顶上转
      const c = { open: OK, shut: NO, wait: '#868e96' }[v], s = { open: '通过', shut: '不通过', wait: e.votes ? '还在数' : '还没查完' }[v];
      sync(layer(V, 'sign'), { verdict: [v, () => {
        const t = text(K, s, 0.34, { ink: '#ffffff' }), w = t.userData.w + 0.3, g = new T.Group();
        g.add(K.box(w, 0.14, 0.46, c, 0.12), K.at(t, 0, 0.152, 0));
        return K.at(g, V.W / 2 - 0.2 - w / 2, V.h, V.D / 2 - 0.28);
      }] }, o);
      const arm = slide(V, 'arm', [ANGLE[v]], o, () => K.at(new T.Group(), ...V.pivot), (g, [deg]) => { g.rotation.z = -deg * Math.PI / 180; });
      for (const ch of [...arm.children]) drop(K, ch);
      for (let i = 0, n = 5; i < n; i++) arm.add(K.at(K.solid(new T.BoxGeometry(V.arm / n, 0.19, 0.17), i % 2 ? '#ffffff' : c, { edges: false }), -V.arm * (i + 0.5) / n, 0, 0));
    };
    // 一件一件演：灯一盏盏亮、票一张张来，结论变了栏杆才动
    const E = happened(V, o, 'checked', 'voted', 'verdict'), span = (q) => (q.ev === 'verdict' ? 700 : 350), p = pace(o, E.reduce((a, q) => a + span(q), 0)), votes = E.filter((q) => q.ev === 'voted');
    let t = 0;
    for (const q of E) {
      later(p, t, () => {
        if (q.ev === 'checked') light(e.rules.find((r) => r.id === q.rule), { a: o.beat[q.op].a, b: o.beat[q.op].b, ok: q.ok }, p, q);
        if (q.ev === 'voted') poll(x.votes.slice(0, x.votes.length - (votes.length - 1 - votes.indexOf(q))), p, q);
        if (q.ev === 'verdict') swing(q.to, as(p, q));
      });
      t += span(q);
    }
    later(p, t, () => { if (e.votes) poll(x.votes, p); else for (const r of e.rules) light(r, x.res[r.id], p); if (!E.length || E[E.length - 1].to !== x.verdict) swing(x.verdict, p); });
  },
  read(V) {
    const hue = (m) => '#' + (m.userData.was ? m.userData.was.color : m.color).getHexString(); // 没被调暗时的颜色
    const out = { arm: keyed(V, 'arm').map((g) => { const d = -g.rotation.z * 180 / Math.PI; return [d > 55 ? '抬起' : d > 15 ? '半抬' : '放下', { [OK]: '绿', [NO]: '红' }[hue(g.children[0].material)] || '灰']; }), says: keyed(layer(V, 'sign'), 'verdict').flatMap(texts).join('|') };
    const L = layer(V, 'votes');
    if (V.e.votes) return { ...out, votes: keyed(L, 'vote:').sort((a, b) => a.position.x - b.position.x).map(texts), sum: keyed(L, 'sum').flatMap(texts).join('|') };
    const word = (g) => { const all = []; g.traverse((q) => { if (q.userData.text !== undefined) all.push(q); }); return all; };
    return { ...out, rules: V.e.rules.flatMap((r) => keyed(layer(V, 'rule:' + r.id), 'rule:')).sort((a, b) => a.position.z - b.position.z).map((g) => { // 灯在最左边，其余从左到右念一遍
      const all = word(g), lamp = all.filter((q) => ['✓', '✕'].includes(q.userData.text)), row = all.filter((q) => !lamp.includes(q)).sort((a, b) => a.position.x - b.position.x);
      return [lamp.map((q) => q.userData.text).join(''), ...row.map((q) => q.userData.text)];
    }) };
  },
};

// ───────────── version：一个版本一张卡，“当前”的旗子滑来滑去，谁还看着就把谁的牌子挂在卡前沿 ─────────────
const CARD = 0.92, GAP = 0.3, ROPE = 0.14;
VIEWS.version = {
  make(V) {
    const { e, W } = V, room = W - 0.6;
    V.h = 0.18;
    slab(V, V.h, '#fffdf8');
    headRow(V, 'version');
    V.slots = Math.max(2, Math.floor((room + GAP) / (2.3 + GAP))); // 最多并排几张
    V.vw = Math.min(3, (room - GAP * (V.slots - 1)) / V.slots);
    V.cz = lz(V, 64) + CARD / 2;
  },
  show(V, x, o) {
    const { K } = V, T = K.THREE, many = x.vs.length > V.slots, hide = many ? x.vs.length - (V.slots - 1) : 0, far = x.vs.filter((v) => v.s !== 'cur').slice(0, hide);
    const seen = x.vs.filter((v) => !far.includes(v)), X = (i) => -V.W / 2 + 0.3 + (many ? 1.1 : 0) + (V.vw + GAP) * i + V.vw / 2, was = V.at || {}; // 放不下：最早的缩起来，当前的不缩
    V.at = Object.fromEntries(seen.map((v, i) => [v.id, X(i)]));
    sync(V, hide ? { more: ['' + hide, () => K.at(text(K, '…+' + hide, 0.42, { ink: C.muted, align: 'l' }), -V.W / 2 + 0.3, V.h + 0.02, V.cz)] } : {}, o);
    const tall = { new: 0.14, cur: 0.26, old: 0.08 };
    retire(V, 'ver:', new Set(seen.map((v) => 'ver:' + v.id)), o);
    for (const v of seen) {
      const g = slide(V, 'ver:' + v.id, [V.at[v.id]], o, () => K.at(new T.Group(), 0, V.h, V.cz), (q, [px]) => { q.position.x = px; }, o.play && v.from in was ? [was[v.from]] : null); // 新的从它的来源那里分出来
      const sig = JSON.stringify([v.s, v.label, v.note]);
      if (g.userData.shown === sig) continue;
      const card = new T.Group(), h = tall[v.s], ink = v.s === 'old' ? C.muted : C.ink;
      card.add(v.s === 'new' ? K.box(V.vw, h, CARD, '#ffffff', 0.12, { edges: false, opacity: 0.45 }) : K.box(V.vw, h, CARD, v.s === 'cur' ? '#ffe8cc' : '#f1f3f5', 0.12, { edges: v.s === 'cur' }));
      if (v.s === 'new') dashes(K, card, V.vw, CARD, h);
      const lab = K.at(text(K, v.label, 0.46, { ink, max: V.vw - 0.2 }), 0, h + 0.014, v.note ? -0.2 : 0);
      card.add(lab);
      if (v.note) card.add(K.at(text(K, v.note, 0.32, { ink: C.muted, max: V.vw - 0.2 }), 0, h + 0.014, 0.2));
      if (v.s !== 'cur') card.add(K.at(text(K, v.s === 'new' ? '在建' : '旧', 0.34, { ink: C.muted }), 0, h + 0.014, -CARD / 2 - 0.24));
      if (g.userData.card) drop(K, g.userData.card);
      g.add(card);
      Object.assign(g.userData, { shown: sig, card });
    }
    // 抬一下：换下来的、换上去的、最后一个看它的人走了的（事件说的），改了字的（操作写明的）
    const E = happened(V, o, 'replaced'), up = new Set([...E.flatMap((q) => [q.old, q.new]), ...o.beat.filter((q) => q.op === 'edit' && q.ent === V.e.id).map((q) => q.id)]);
    const lift = (id, o, delay) => { for (const g of keyed(V, 'ver:')) if (g.userData.key === 'ver:' + id && !g.userData.leaving) { const { card } = g.userData; o.play(500, (k) => { card.position.y = 0.4 * Math.sin(Math.PI * k); }, delay); } };
    for (const id of up) lift(id, o, 0);
    // 换版本和放开是一件接一件的：when = 每件从什么时候开始。这一拍里才挂上的牌子，先看得见再放开
    const fresh = (q) => o.beat.slice(0, q.op).some((b) => b.op === 'pin' && b.ent === V.e.id && b.id === q.id && b.who === q.who), when = new Map();
    let t = 0;
    for (const q of happened(V, o, 'replaced', 'unpinned')) { if (q.ev === 'unpinned' && fresh(q)) t = Math.max(t, 600); when.set(q, t); t += q.ev === 'replaced' ? 700 : 300; }
    const p = pace(o, t), flag = (id, o) => slide(V, 'flag', [V.at[id]], o, () => { // 一块带尖的牌子，尖头朝着卡
      const g = K.at(new T.Group(), 0, V.h + 0.24, V.cz - CARD / 2 - 0.02), t = text(K, '当前', 0.34, { ink: '#ffffff' }), tip = new T.Shape([[-0.18, 0.2], [0.18, 0.2], [0, 0]].map(([a, b]) => new T.Vector2(a, b)));
      const geo = new T.ExtrudeGeometry(tip, { depth: 0.16, bevelEnabled: false }); geo.rotateX(-Math.PI / 2);
      g.add(K.solid(geo, FLAG, { edges: false }), K.at(K.box(t.userData.w + 0.3, 0.16, 0.44, FLAG, 0.14), 0, 0, -0.38), K.at(t, 0, 0.172, -0.38));
      return g;
    }, (g, [px]) => { g.position.x = px; });
    E.slice(0, -1).forEach((q, i) => { if (q.new in V.at) later(p, when.get(q), () => flag(q.new, as(p, q))); }); // 换了几次就滑几次
    later(p, when.get(E[E.length - 1]) || 0, () => flag(seen.find((v) => v.s === 'cur').id, as(p, E[E.length - 1])));

    const hold = (list, o, ev) => { // 牌子：一张卡前面一行排不下就折行，再放不下就一起缩小
      const pins = {};
      for (const v of seen) {
        const who = list.filter((p) => p.id === v.id).map((p) => ({ who: p.who, w: em(V.name(p.who)) * 0.32 / 0.88 + 0.24 })), room = V.D / 2 - 0.03 - ROPE - (V.cz + CARD / 2);
        for (let k = 1.25; who.length; k *= 0.93) {
          const row = 0.44 * k;
          let px = 0, line = 0, wide = 0;
          for (const p of who) {
            if (px && px + p.w * k > V.vw) { line++; px = 0; }
            p.q = [V.at[v.id] - V.vw / 2 + px + p.w * k / 2, V.cz + CARD / 2 + ROPE + row * (line + 0.5), k];
            px += p.w * k + 0.08; wide = Math.max(wide, px - 0.08);
          }
          if ((row * (line + 1) <= room && wide <= V.vw) || k < 0.2) break;
        }
        for (const p of who) pins[`pin:${v.id}@${p.who}`] = p;
      }
      retire(V, 'pin:', new Set(Object.keys(pins)), o, ev ? { [`pin:${ev.id}@${ev.who}`]: ev } : {});
      for (const [key, p] of Object.entries(pins)) slide(V, key, p.q, o, () => {
        const g = new T.Group(), c = V.who(p.who);
        g.userData.pin = { id: key.slice(4, key.lastIndexOf('@')), who: p.who };
        g.add(K.box(p.w, 0.16, 0.4, c, 0.08), K.at(text(K, V.name(p.who), 0.32, { ink: '#ffffff' }), 0, 0.172, 0), K.at(K.box(0.07, 0.05, 0.16, '#495057', 0.01, { edges: false }), 0, 0.03, -0.27)); // 后面一小截是挂绳
        return g;
      }, (g, [px, pz, k]) => { g.position.set(px, V.h, pz); g.scale.setScalar(k); });
    };
    const off = [...when.keys()].filter((q) => q.ev === 'unpinned');
    let list = keyed(V, 'pin:').filter((g) => !g.userData.leaving).map((g) => g.userData.pin); // 从现在挂着的往后推
    if (!off.length) hold(x.pins, o);
    o.beat.forEach((b, op) => {
      if (b.ent !== V.e.id) return;
      if (b.op === 'pin') list = [...list, { id: b.id, who: b.who }];
      if (b.op !== 'unpin') return;
      const q = off.find((v) => v.op === op), t = when.get(q);
      if (q === off[0] && t) hold(list, p);
      list = list.filter((m) => m.id !== b.id || m.who !== b.who);
      const now = q === off[off.length - 1] ? x.pins : list;
      later(p, t, () => { if (!q.left) lift(q.id, p, 0); hold(now, p, q); }); // 最后一个看它的人走了：卡抬一下
    });
  },
  read(V) {
    const cards = keyed(V, 'ver:').sort((a, b) => a.position.x - b.position.x), under = (px) => cards.find((g) => Math.abs(px - g.position.x) <= V.vw / 2 + 0.01)?.userData.key.slice(4);
    return {
      cards: cards.map((g) => [g.userData.key.slice(4), ...texts(g)]), current: keyed(V, 'flag').map((g) => under(g.position.x)),
      pins: keyed(V, 'pin:').sort((a, b) => a.position.z - b.position.z || a.position.x - b.position.x).map((g) => [under(g.position.x), texts(g).join('')]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
      more: keyed(V, 'more').flatMap(texts).join('|'),
    };
  },
};
function dashes(K, g, w, d, h) { // 在建的：一圈虚线
  const run = (len, f) => { const n = Math.round(len / 0.34); for (let i = 0; i < n; i++) f(-len / 2 + len * (i + 0.5) / n); };
  for (const s of [-1, 1]) {
    run(w, (t) => g.add(K.at(K.box(0.2, 0.05, 0.05, C.muted, 0.01, { edges: false }), t, h, s * d / 2)));
    run(d, (t) => g.add(K.at(K.box(0.05, 0.05, 0.2, C.muted, 0.01, { edges: false }), s * w / 2, h, t)));
  }
}
