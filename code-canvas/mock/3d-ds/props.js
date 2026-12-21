// 数据结构的"道具"：形状自己说明规则，动作是物理的。
// 每个道具是一个函数 (K, opts) => { group, …操作 }；操作都返回 Promise（动画放完才算完），所以可以排着队一个个做。
// 只用工具箱（../3d/kit.js）里的东西造型，和零件模型同一套画风。
//
//   queue   传送带：两头开口，一头进、另一头出，中间插不了队 —— 先进先出
//   stack   弹簧托盘筒：只有顶上开口，后放的压在上面，只能先拿最上面那个 —— 后进先出
//   hashmap 抽屉柜 + 投递口：投递口按名字算出抽屉号，直接拉开那一个抽屉 —— 不用挨个找

export const PALETTE = ['#ff8787', '#74c0fc', '#8ce99a', '#ffd43b', '#b197fc', '#ffa94d', '#63e6be', '#f783ac'];

// 动画：ms 毫秒里 k 从 0 走到 1（已做缓动），放完 resolve
const play = (K, ms, fn) => new Promise((res) => K.tween(ms, (k) => { fn(k); if (k >= 1) res(); }));
const lerp = (a, b, k) => a + (b - a) * k;
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

// 竖着的一块字（柜门上的编号）：朝 +z
function sign(K, text, w, h, ink = K.INK) {
  const cv = document.createElement('canvas'), PX = 160;
  cv.width = Math.round(w * PX); cv.height = Math.round(h * PX);
  const g = cv.getContext('2d');
  g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${Math.round(cv.height * 0.7)}px -apple-system, "PingFang SC", sans-serif`;
  g.fillText(String(text), cv.width / 2, cv.height / 2);
  const tex = new K.THREE.CanvasTexture(cv);
  tex.colorSpace = K.THREE.SRGBColorSpace;
  return new K.THREE.Mesh(new K.THREE.PlaneGeometry(w, h), new K.THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
}

// 一样东西淡出再拿掉
async function vanish(K, obj, ms = 260) {
  const mats = [];
  obj.traverse((o) => { if (o.material) { o.material.transparent = true; mats.push(o.material); } });
  await play(K, ms, (k) => { mats.forEach((m) => { m.opacity = 1 - k; }); obj.scale.setScalar(1 - 0.35 * k); });
  obj.parent && obj.parent.remove(obj);
}

// 一只货箱：顶上印着名字
export function crate(K, label, color) {
  const g = new K.THREE.Group();
  g.add(K.box(0.78, 0.6, 0.78, color, 0.1));
  g.add(K.at(K.silk(label, 0.62, 0.62, { ink: K.inkOn(color) }), 0, 0.612, 0));
  return g;
}

// ───────────────────────── 队列：传送带 ─────────────────────────
// 滚筒往出口那头略微倾斜：东西自己往前滚，到挡板前停下排成一排。入口在高的那头，出口在低的那头。
export function queue(K, { slots = 6 } = {}) {
  const T = K.THREE, group = new T.Group(), belt = new T.Group();
  const GAP = 0.96, L = slots * GAP + 1.5, TOP = 1.0, TILT = 0.06;
  belt.rotation.z = -TILT; belt.position.y = TOP;
  group.add(belt);
  // 两条侧梁 + 一排滚筒
  for (const z of [-0.52, 0.52]) belt.add(K.at(K.box(L, 0.26, 0.1, '#868e96', 0.03), 0, -0.2, z));
  const rollG = new T.CylinderGeometry(0.1, 0.1, 0.94, 14); rollG.rotateX(Math.PI / 2);
  for (let x = -L / 2 + 0.2; x < L / 2 - 0.1; x += 0.36) belt.add(K.at(K.solid(rollG, '#ced4da', { edges: false }), x, -0.1, 0));
  // 四条腿（竖直的，所以挂在 group 上而不是斜着的 belt 上）
  for (const x of [-L / 2 + 0.3, L / 2 - 0.3]) for (const z of [-0.52, 0.52]) {
    const h = TOP - 0.3 - x * Math.sin(TILT);
    group.add(K.at(K.box(0.12, h, 0.12, '#868e96', 0.03), x, 0, z));
  }
  // 出口的挡板：出队时抬起来放走最前面那一个
  const gate = K.at(K.box(0.1, 0.62, 1.0, '#e8590c', 0.03), L / 2 - 0.42, 0, 0);
  belt.add(gate);
  // 出口下面的接料筐
  const bin = new T.Group();
  bin.add(K.box(1.2, 0.1, 1.2, '#adb5bd', 0.06));
  for (const [x, z, w, d] of [[0, -0.55, 1.2, 0.1], [0, 0.55, 1.2, 0.1], [0.55, 0, 0.1, 1.2]]) bin.add(K.at(K.box(w, 0.5, d, '#adb5bd', 0.03), x, 0.1, z));
  group.add(K.at(bin, L / 2 + 0.75, 0, 0));
  // 地上的字：哪头进、哪头出
  group.add(K.at(K.silk('进', 0.9, 0.7, { ink: '#868e96' }), -L / 2 - 0.2, 0.012, 1.25));
  group.add(K.at(K.silk('出', 0.9, 0.7, { ink: '#e8590c' }), L / 2 + 0.75, 0.012, 1.25));

  const items = []; // items[0] 在最前面（挨着挡板）
  const slotX = (i) => L / 2 - 0.95 - i * GAP;
  const api = {
    group, footprint: [L + 2.6, 2.4], items,
    get full() { return items.length >= slots; },
    // 入队：从入口上方落到滚筒上，自己滚到队尾
    async push(label, color) {
      if (api.full) return false;
      const c = crate(K, label, color), i = items.length, x0 = -L / 2 + 0.5;
      items.push({ label, c });
      belt.add(K.at(c, x0, 2.4, 0));
      await play(K, 240, (k) => { c.position.y = lerp(2.4, 0, k * k); });
      await play(K, 160 + 90 * (slotX(i) - x0), (k) => { c.position.x = lerp(x0, slotX(i), k); });
      return true;
    },
    // 出队：挡板抬起，最前面那一个滚出去掉进筐里，后面的各往前挪一格
    async shift() {
      if (!items.length) return null;
      const { label, c } = items.shift();
      await play(K, 160, (k) => { gate.position.y = 0.75 * k; });
      const x0 = c.position.x, x1 = L / 2 + 0.75;
      await Promise.all([
        play(K, 420, (k) => { c.position.x = lerp(x0, x1, k); c.position.y = k > 0.55 ? -(k - 0.55) / 0.45 * 0.75 : 0; }),
        ...items.map((it, i) => play(K, 380, (k) => { it.c.position.x = lerp(slotX(i + 1), slotX(i), k); })),
      ]);
      await play(K, 140, (k) => { gate.position.y = 0.75 * (1 - k); });
      vanish(K, c, 500);
      return label;
    },
  };
  return api;
}

// ───────────────────────── 栈：弹簧托盘筒 ─────────────────────────
// 食堂的取盘机：四根导杆围成一个只有顶上开口的筒，底下一根弹簧托着。放一个盘子进去，整摞往下沉一格；
// 拿走最上面那个，整摞又弹上来一格。想拿下面的？上面的都得先拿走。
export function stack(K, { cap = 7 } = {}) {
  const T = K.THREE, group = new T.Group();
  const R = 0.56, TH = 0.3, RIM = 0.5 + cap * TH + 0.25; // RIM = 筒口的高度：最上面那个盘子的顶正好齐着它
  group.add(K.cyl(0.95, 0.16, '#868e96', { seg: 36 }));
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    group.add(K.at(K.cyl(0.05, RIM + 0.15, '#adb5bd', { edges: false, seg: 10 }), Math.cos(a) * (R + 0.14), 0.16, Math.sin(a) * (R + 0.14)));
  }
  const ring = new T.Mesh(new T.TorusGeometry(R + 0.14, 0.05, 8, 40), new T.MeshLambertMaterial({ color: 0xe8590c }));
  ring.rotation.x = Math.PI / 2; ring.position.y = RIM + 0.31;
  group.add(ring);
  // 弹簧：一根螺旋管，靠 y 方向的缩放压扁 / 弹回
  class Coil extends T.Curve {
    getPoint(t, v = new T.Vector3()) { const a = t * Math.PI * 2 * 7; return v.set(Math.cos(a) * 0.36, t, Math.sin(a) * 0.36); }
  }
  const spring = new T.Mesh(new T.TubeGeometry(new Coil(), 180, 0.04, 6), new T.MeshLambertMaterial({ color: 0x495057 }));
  spring.position.y = 0.16;
  group.add(spring);
  // 托板 + 上面的一摞盘子（pile 整体上下动）
  const pile = new T.Group();
  pile.add(K.cyl(R + 0.02, 0.08, '#495057', { seg: 32 }));
  group.add(pile);
  group.add(K.at(K.silk('只有顶上能放、能拿', 2.6, 0.5, { ink: '#868e96' }), 0, 0.012, 1.5));

  const items = []; // items[items.length - 1] 在最上面
  const pileY = (n) => 0.16 + RIM - 0.08 - n * TH; // 有 n 个盘子时托板的高度（顶上那个齐着筒口）
  const settle = (y) => { pile.position.y = y; spring.scale.y = Math.max(0.05, y - 0.16); };
  settle(pileY(0));
  const api = {
    group, footprint: [2.6, 2.6], items,
    get full() { return items.length >= cap; },
    // 压入：新盘子从筒口落进来，整摞往下沉一格
    async push(label, color) {
      if (api.full) return false;
      const n = items.length, p = new T.Group();
      p.add(K.cyl(R, TH - 0.04, color, { seg: 32 }));
      p.add(K.at(K.silk(label, 0.86, 0.5, { ink: K.inkOn(color) }), 0, TH - 0.028, 0));
      items.push({ label, p });
      pile.add(K.at(p, 0, 0.08 + n * TH + 2.2, 0));
      await Promise.all([
        play(K, 300, (k) => { p.position.y = 0.08 + n * TH + 2.2 * (1 - k * k); }),
        play(K, 360, (k) => settle(lerp(pileY(n), pileY(n + 1), k))),
      ]);
      return true;
    },
    // 弹出：最上面那个被拿走，整摞弹上来一格
    async pop() {
      if (!items.length) return null;
      const n = items.length, { label, p } = items.pop(), y0 = p.position.y;
      await Promise.all([
        play(K, 320, (k) => { p.position.y = y0 + 1.5 * k; p.position.x = 1.6 * k * k; }),
        play(K, 360, (k) => settle(lerp(pileY(n), pileY(n - 1), k))),
      ]);
      vanish(K, p, 420);
      return label;
    },
  };
  return api;
}

// ───────────────────────── Map：抽屉柜 + 投递口 ─────────────────────────
// 一面编了号的抽屉。存一张卡片：先丢进顶上的投递口，它按卡片上的名字算出一个抽屉号，然后只拉开那一个抽屉放进去。
// 取的时候同样先算号、只开那一个抽屉；两张卡片算出同一个号（撞了），就在同一个抽屉里前后排着，取时挨个翻。
export const bucketOf = (key, n) => [...key].reduce((s, ch) => s + ch.charCodeAt(0), 0) % n;
export function hashmap(K, { cols = 4, rows = 2 } = {}) {
  const T = K.THREE, group = new T.Group(), N = cols * rows;
  const CW = 1.12, CH = 0.98, W = cols * CW + 0.24, H = rows * CH + 0.24, D = 1.5, Y0 = 0.3;
  group.add(K.box(W + 0.2, Y0, D + 0.2, '#868e96', 0.06));
  const body = K.at(K.box(W, H, D, '#dee2e6', 0.06), 0, Y0, 0);
  group.add(body);
  // 抽屉：门板朝 +z，里面一个浅盘；拉开 = 整个往 +z 滑出来
  const drawers = [];
  for (let i = 0; i < N; i++) {
    const col = i % cols, row = Math.floor(i / cols); // 0 号在左上角
    const g = new T.Group();
    g.position.set(-W / 2 + 0.12 + CW / 2 + col * CW, Y0 + H - 0.12 - CH / 2 - row * CH, D / 2);
    g.add(K.at(K.box(CW - 0.1, CH - 0.1, 0.08, '#f8f9fa', 0.05), 0, -(CH - 0.1) / 2, 0.02));
    g.add(K.at(sign(K, i, 0.5, 0.42, '#495057'), 0, 0.12, 0.071));
    g.add(K.at(K.box(0.36, 0.07, 0.07, '#868e96', 0.02), 0, -0.3, 0.09)); // 把手
    g.add(K.at(K.box(CW - 0.2, 0.05, D - 0.25, '#e9ecef', 0.03), 0, -CH / 2 + 0.08, -(D - 0.25) / 2)); // 抽屉底
    group.add(g);
    drawers.push({ g, cards: [], z0: g.position.z });
  }
  // 顶上的投递口（漏斗）和它旁边的显示牌：写着刚算出来的抽屉号
  const hopX = -W / 2 + 0.75, topY = Y0 + H;
  group.add(K.at(K.cyl(0.3, 0.42, '#495057', { rTop: 0.55, seg: 28 }), hopX, topY, 0));
  const board = K.at(K.box(W - 1.9, 0.08, 0.9, '#1b1f27', 0.05), 0.75, topY, 0);
  group.add(board);
  let boardText = null;
  const show = (text) => {
    if (boardText) group.remove(boardText);
    boardText = K.at(K.silk(text, W - 2.1, 0.7, { ink: '#ffd43b' }), 0.75, topY + 0.092, 0);
    group.add(boardText);
  };
  show('名字 → 抽屉号');
  group.add(K.at(K.silk('先算号，再只开那一个抽屉', 3.6, 0.5, { ink: '#868e96' }), 0, 0.012, D / 2 + 1.75));

  const card = (key, val, color) => {
    const c = new T.Group();
    c.add(K.box(0.84, 0.07, 0.34, color, 0.04));
    c.add(K.at(K.silk(`${key} → ${val}`, 0.8, 0.3, { ink: K.inkOn(color) }), 0, 0.082, 0));
    return c;
  };
  const OPEN = 1.25;
  const slide = (d, open) => play(K, 260, (k) => { d.g.position.z = d.z0 + OPEN * (open ? k : 1 - k); });
  const inDrawer = (j) => [0, -CH / 2 + 0.14, -0.3 - j * 0.42]; // 抽屉里第 j 张卡片的位置（靠门的是第 0 张）
  // 卡片先落进投递口，显示牌亮出算出来的号
  async function hashIn(c, key) {
    const b = bucketOf(key, N);
    group.add(K.at(c, hopX, topY + 2.0, 0));
    await play(K, 300, (k) => { c.position.y = topY + 2.0 - 1.5 * k * k; });
    show(`"${key}" → ${b} 号`);
    await wait(380);
    return b;
  }
  const api = {
    group, footprint: [W + 0.6, D + OPEN + 1.2], drawers,
    // 存：算号 → 拉开那一个抽屉 → 卡片飞过去放进去（同号的排在后面）→ 关上
    async put(key, val, color) {
      const c = card(key, val, color), b = await hashIn(c, key), d = drawers[b], j = d.cards.length;
      await slide(d, true);
      const from = c.position.clone(), [tx, ty, tz] = inDrawer(j);
      const to = new T.Vector3(d.g.position.x + tx, d.g.position.y + ty, d.g.position.z + tz);
      await play(K, 460, (k) => { c.position.lerpVectors(from, to, k); c.position.y += Math.sin(Math.PI * k) * 0.9; });
      d.g.add(K.at(c, tx, ty, tz));
      d.cards.push({ key, val, c });
      await wait(160);
      await slide(d, false);
      return b;
    },
    // 取：算号 → 只拉开那一个抽屉 → 从靠门的那张起挨个翻，名字对上的举起来给你看 → 放回、关上
    async get(key) {
      const probe = card(key, '?', '#f1f3f5'), b = await hashIn(probe, key), d = drawers[b];
      vanish(K, probe, 300);
      await slide(d, true);
      let found = null;
      for (const it of d.cards) {
        const y0 = it.c.position.y, hit = it.key === key;
        await play(K, 220, (k) => { it.c.position.y = y0 + (hit ? 0.95 : 0.4) * k; });
        await wait(hit ? 650 : 200);
        await play(K, 200, (k) => { it.c.position.y = y0 + (hit ? 0.95 : 0.4) * (1 - k); });
        if (hit) { found = it.val; break; }
      }
      await slide(d, false);
      return { bucket: b, looked: found === null ? d.cards.length : d.cards.findIndex((it) => it.key === key) + 1, val: found };
    },
  };
  return api;
}
