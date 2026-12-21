// 数据结构的"道具"：形状自己说明规则，动作是物理的。
// 每个道具是一个函数 (K, opts) => { group, …操作 }；操作都返回 Promise（动画放完才算完），所以可以排着队一个个做。
// 只用工具箱（../3d/kit.js）里的东西造型，和零件模型同一套画风。
//
//   queue   传送带：两头开口，一头进、另一头出，中间插不了队 —— 先进先出
//   stack   弹簧托盘筒：只有顶上开口，后放的压在上面，只能先拿最上面那个 —— 后进先出
//   mapboard 对照表：平铺的一行行「键 → 值」，箭头把谁对着谁直接画出来 —— 一个键只指向一个值
//
// 选哪种画法看这一步要讲什么：讲"只能这样拿"的规矩（队列、栈），用形状管住动作的实物；
// 讲"谁对着谁"的关系（Map、指针），平铺开、用箭头直接连——别把关系关进柜子里。

export const PALETTE = ['#ff8787', '#74c0fc', '#8ce99a', '#ffd43b', '#b197fc', '#ffa94d', '#63e6be', '#f783ac'];

// 动画：ms 毫秒里 k 从 0 走到 1（已做缓动），放完 resolve
const play = (K, ms, fn) => new Promise((res) => K.tween(ms, (k) => { fn(k); if (k >= 1) res(); }));
const lerp = (a, b, k) => a + (b - a) * k;
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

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

// ───────────────────────── Map：对照表 ─────────────────────────
// 一张平铺的表：每一行左边是键、右边是值，中间一根箭头。存 = 多一行；同一个键再存一次 = 只换掉箭头那头的值；
// 取 = 键亮起来，一粒光点顺着箭头走到值。谁对着谁一眼看得见，不用翻。
export function mapboard(K, { rows = 6 } = {}) {
  const T = K.THREE, group = new T.Group();
  const RH = 0.8, W = 6.2, D = rows * RH + 1.0, KX = -1.95, VX = 2.0, A0 = -1.1, A1 = 1.2, Y = 0.14;
  group.add(K.box(W, Y, D, '#e9ecef', 0.12));
  group.add(K.at(K.silk('键', 1.5, 0.5, { ink: '#868e96' }), KX, Y + 0.012, -D / 2 + 0.38));
  group.add(K.at(K.silk('值', 1.3, 0.5, { ink: '#868e96' }), VX, Y + 0.012, -D / 2 + 0.38));
  const rowZ = (i) => -D / 2 + 1.05 + i * RH; // 第 0 行在最里面（画面上最上面）
  const tile = (text, w, color) => {
    const g = new T.Group();
    g.add(K.box(w, 0.22, 0.58, color, 0.08));
    g.add(K.at(K.silk(text, w - 0.16, 0.5, { ink: K.inkOn(color) }), 0, 0.232, 0));
    return g;
  };
  const arrow = () => { // 从键指向值；grow 那一段从键那头长出来
    const g = new T.Group(), grow = new T.Group();
    grow.add(K.at(K.box(A1 - A0, 0.05, 0.09, '#495057', 0.02, { edges: false }), (A1 - A0) / 2, 0, 0));
    const head = new T.Mesh(new T.ConeGeometry(0.16, 0.36, 14), new T.MeshLambertMaterial({ color: 0x495057 }));
    head.rotation.z = -Math.PI / 2; head.position.set(A1 + 0.16, 0.03, 0);
    g.add(K.at(grow, A0, 0, 0), head);
    return { g, grow, head };
  };
  const entries = []; // 按存进来的先后排
  const drop = (obj, x, i) => { group.add(K.at(obj, x, Y + 2.0, rowZ(i))); return play(K, 240, (k) => { obj.position.y = Y + 2.0 * (1 - k * k); }); };
  const api = {
    group, footprint: [W, D], entries,
    get full() { return entries.length >= rows; },
    // 存：新的键多一行（键落下 → 箭头长出来 → 值落下）；已有的键只换值
    async put(key, val, color) {
      const old = entries.find((e) => e.key === key);
      if (old) {
        const was = old.val, v0 = old.v, i = entries.indexOf(old);
        await play(K, 220, (k) => { v0.position.y = Y + 0.9 * k; v0.position.x = VX + 0.9 * k; });
        vanish(K, v0, 300);
        old.v = tile(String(val), 1.3, '#ffffff'); old.val = val;
        await drop(old.v, VX, i);
        return { row: i, replaced: was };
      }
      if (api.full) return null;
      const i = entries.length, e = { key, val, k: tile(key, 1.5, color), a: arrow(), v: tile(String(val), 1.3, '#ffffff') };
      entries.push(e);
      await drop(e.k, KX, i);
      e.a.grow.scale.x = 0.001; e.a.head.visible = false;
      group.add(K.at(e.a.g, 0, Y + 0.13, rowZ(i)));
      await play(K, 220, (k) => { e.a.grow.scale.x = Math.max(0.001, k); });
      e.a.head.visible = true;
      await drop(e.v, VX, i);
      return { row: i, replaced: null };
    },
    // 取：键抬起来，光点顺着箭头走到值，值抬起来给你看；没有这个键，就是一块虚的键、后面没有箭头
    async get(key) {
      const e = entries.find((x) => x.key === key);
      if (!e) {
        const ghost = tile(key, 1.5, '#ced4da');
        ghost.traverse((o) => { if (o.material) { o.material.transparent = true; o.material.opacity = 0.55; } });
        group.add(K.at(ghost, KX, Y + 0.3, rowZ(Math.min(entries.length, rows - 1)) + (api.full ? RH * 0.55 : 0)));
        await wait(750);
        await vanish(K, ghost, 320);
        return { val: null };
      }
      const bead = K.at(K.solid(new T.SphereGeometry(0.13, 16, 12), '#ff5c00', { edges: false, glow: 0.6 }), A0, Y + 0.2, e.k.position.z);
      await play(K, 200, (k) => { e.k.position.y = Y + 0.3 * k; });
      group.add(bead);
      await play(K, 360, (k) => { bead.position.x = lerp(A0, A1 + 0.3, k); });
      group.remove(bead);
      await play(K, 200, (k) => { e.v.position.y = Y + 0.45 * k; });
      await wait(650);
      await play(K, 220, (k) => { e.k.position.y = Y + 0.3 * (1 - k); e.v.position.y = Y + 0.45 * (1 - k); });
      return { val: e.val, row: entries.indexOf(e) };
    },
  };
  return api;
}
