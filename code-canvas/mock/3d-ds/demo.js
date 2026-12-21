// 道具工具箱的示范页：每个道具一个标签，用按钮操作；最后一个标签把几样合起来用，看同一个物件怎么在道具之间走。
// 相机和灯照 3D 讲解页的画风（等距斜视、平涂、软影）。道具本身在 ../3d/props.js。
import * as K from '../3d/kit.js';
import * as P from '../3d/props.js';

const THREE = K.THREE, $ = (s) => document.querySelector(s);
const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({ canvas: $('#gl'), antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0xf4ecdd);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600), sun = K.lights(scene);
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.16 }));
  g.rotation.x = -Math.PI / 2; g.position.y = -0.13; g.receiveShadow = true;
  scene.add(g);
}
// 整张桌面转 45° 正对着镜头：桌面的 +x 是画面的右边，+z 是朝你这边
const table = new THREE.Group();
table.rotation.y = Math.PI / 4;
scene.add(table);

let az = Math.PI / 4, zoomK = 1, view = { half: 6, wide: 12, y: 0.8 };
const target = new THREE.Vector3();
function draw() {
  const W = stage.clientWidth, H = stage.clientHeight;
  renderer.setSize(W, H, false);
  const el = K.EL, dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const h = Math.max(view.half, view.wide / (W / H)) / zoomK; // 窄屏时拉远，整张桌面都装得下
  target.set(0, view.y, 0);
  cam.top = h; cam.bottom = -h; cam.left = -h * W / H; cam.right = h * W / H;
  cam.position.copy(target).addScaledVector(dir, 150);
  cam.lookAt(target); cam.updateProjectionMatrix();
  K.faceSilks(new THREE.Vector3(Math.cos(az - Math.PI / 4), 0, -Math.sin(az - Math.PI / 4))); // 字跟着桌面转了 45°
  sun.target.position.copy(target);
  sun.position.copy(target).add(new THREE.Vector3(-10, 26, 4).applyAxisAngle(new THREE.Vector3(0, 1, 0), az - Math.PI / 4));
  const s = sun.shadow.camera; s.left = s.bottom = -22; s.right = s.top = 22; s.near = 1; s.far = 90; s.updateProjectionMatrix();
  renderer.render(scene, cam);
}
(function loop(now) { K.runTweens(now); draw(); requestAnimationFrame(loop); })(performance.now());
let drag = null;
const gl = $('#gl');
gl.addEventListener('pointerdown', (e) => { drag = e.clientX; gl.setPointerCapture(e.pointerId); });
gl.addEventListener('pointermove', (e) => { if (drag !== null) { az -= (e.clientX - drag) * 0.008; drag = e.clientX; } });
gl.addEventListener('pointerup', () => { drag = null; });
gl.addEventListener('wheel', (e) => { e.preventDefault(); zoomK = Math.max(0.5, Math.min(3, zoomK * Math.exp(-e.deltaY * 0.0015))); }, { passive: false });

const C = P.PALETTE, RED = '#ff8787', BLUE = '#74c0fc', GREEN = '#8ce99a', VIOLET = '#b197fc', BROWN = '#d9a066', GREY = '#ced4da';
const put = (holder, tool, x = 0, z = 0) => { holder.add(K.at(tool.group, x, 0, z)); return tool; };

// 每个标签：name 名字，kind 哪一类，what 它是什么，when 什么时候用，pad 桌垫的大小，view 取景，
// build(holder) → { start?: 开场先做的事, buttons: [[按钮上的字, 做什么 → 一句解说, 是不是"拿走"那一类]] }
const TABS = [
  { name: '队列', kind: '讲规矩', what: '传送带：一头进，另一头出，中间插不进去。', when: '等待队列、空闲列表、待处理的消息——凡是"先来的先走"。',
    pad: [10.6, 5], view: { half: 4.2, wide: 6.6, y: 0.9 },
    build(h) {
      const Q = put(h, P.queue(K)); let n = 0;
      const line = () => (Q.items.length ? `现在排着：<b>${Q.items.map((x) => x.userData.label).join(' ')}</b>（左边先出）` : '现在是空的');
      const add = async () => { if (Q.full) return '满了：先出队一个再进。'; const label = String.fromCharCode(65 + n % 26); await Q.push(P.item(K, { label, color: C[n++ % C.length] })); return `<b>${label}</b> 从入口进来，自己滚到队尾。${line()}`; };
      return { start: async () => { for (let i = 0; i < 3; i++) await add(); }, buttons: [['入队', add], ['出队', async () => { const it = await Q.shift(); return it ? `挡板抬起，最前面的 <b>${it.userData.label}</b> 出去了，后面的各往前挪一格。${line()}` : '队列是空的。'; }, 1]] };
    } },
  { name: '栈', kind: '讲规矩', what: '弹簧托盘筒：只有顶上开口，后放的压在上面。', when: '函数调用、撤销记录、括号匹配——凡是"后来的先走"。',
    pad: [4.6, 5], view: { half: 4.4, wide: 4, y: 1.7 },
    build(h) {
      const S = put(h, P.stack(K)), CALLS = ['main', 'load', 'parse', 'read', 'seek', 'copy', 'hash'];
      const line = () => (S.items.length ? `从上到下：<b>${S.items.map((x) => x.label).reverse().join(' ← ')}</b>` : '现在是空的');
      const add = async () => { if (S.full) return '满了：筒只有这么深。'; const n = S.items.length; await S.push(CALLS[n % CALLS.length], C[(n + 2) % C.length]); return `<b>${CALLS[n % CALLS.length]}</b> 压在最上面，整摞往下沉了一格。${line()}`; };
      return { start: async () => { for (let i = 0; i < 3; i++) await add(); }, buttons: [['压入', add], ['弹出', async () => { const l = await S.pop(); return l ? `只能拿最上面的 <b>${l}</b>；拿走以后整摞弹上来一格。${line()}` : '栈是空的。'; }, 1]] };
    } },
  { name: '格子表', kind: '讲关系', what: '一片编了号的格子：按"第几行、第几列"直接伸手。', when: '数组、二维表、内存池——凡是"按下标直接到位"。',
    pad: [9.4, 4.6], view: { half: 3.6, wide: 6, y: 0.4 },
    build(h) {
      const G = put(h, P.grid(K, { rows: 2, cols: 8, rowLabels: ['B', 'C'], title: '一行一条请求，一格一个位置' }));
      const SEQ = [[0, 0, 1, GREY], [0, 1, 2, GREY], [1, 0, 1, GREY], [1, 1, 2, GREY], [0, 2, 18, VIOLET], [1, 2, 20, BROWN], [0, 3, 19, VIOLET], [1, 3, 21, BROWN], [0, 4, 22, VIOLET], [1, 4, 23, BROWN]];
      let n = 0;
      const add = async () => { if (n >= SEQ.length) return '示范用的格子写完了。'; const [r, c, v, col] = SEQ[n++]; await G.write(r, c, v, col); return `第 <b>${'BC'[r]}</b> 行第 <b>${c}</b> 格写上 <b>${v}</b>：按行号、列号直接到位，不用从头数。`; };
      return { start: async () => { for (let i = 0; i < 6; i++) await add(); }, buttons: [['写一格', add], ['擦掉最后一格', async () => { if (!n) return '已经空了。'; const [r, c] = SEQ[--n]; await G.clear(r, c); return `第 ${'BC'[r]} 行第 ${c} 格擦掉了。`; }, 1], ['指一格', async () => { if (!n) return '还没有东西。'; const [r, c, v] = SEQ[Math.floor(Math.random() * n)]; await G.flash(r, c); return `${'BC'[r]} 行第 ${c} 格里是 <b>${v}</b>。`; }]] };
    } },
  { name: '对照表', kind: '讲关系', what: '平铺的一行行"键 → 值"，箭头把谁对着谁直接画出来。', when: 'Map、字典、索引——凡是"拿名字找东西"。',
    pad: [7.4, 7], view: { half: 4.6, wide: 5, y: 0.3 },
    build(h) {
      const M = put(h, P.mapboard(K)), PAIRS = [['cat', 7], ['dog', 2], ['owl', 9], ['cat', 8], ['fox', 4], ['bee', 1]]; // 第 4 次是同一个键再存一次
      let n = 0, g = 0;
      const add = async () => { if (n >= PAIRS.length) return '示范用的 6 次都存完了。'; const [k, v] = PAIRS[n], r = await M.put(k, v, C[n++ % C.length]); return r.replaced !== null ? `<b>${k}</b> 已经在表里：键不动，箭头那头的值从 ${r.replaced} 换成 <b>${v}</b>。一个键只指向一个值。` : `多了一行：<b>${k} → ${v}</b>。`; };
      return { start: async () => { for (let i = 0; i < 3; i++) await add(); }, buttons: [['存一个', add],
        ['取一个', async () => { const have = M.entries.map((e) => e.key), ask = [...have.slice().reverse(), 'emu'], k = ask[g++ % ask.length], r = await M.get(k); return r.val !== null ? `取 <b>${k}</b>：顺着它的箭头走过去，值是 <b>${r.val}</b>。` : `取 <b>${k}</b>：表里没有这个键，后面没有箭头，什么也拿不到。`; }],
        ['删一个', async () => { if (!M.entries.length) return '表是空的。'; const k = M.entries[0].key; await M.remove(k); return `<b>${k}</b> 那一行拿掉了，下面的各往上挪一行。`; }, 1]] };
    } },
  { name: '箭头', kind: '讲关系', what: '从一样东西指向另一样。两根可以指向同一样东西。', when: '指针、引用、"这一格记的是那边的第几号"；两处共用同一份数据。',
    pad: [12.4, 6.2], view: { half: 4.6, wide: 7.6, y: 0.9 },
    build(h) {
      const L = put(h, P.grid(K, { rows: 2, cols: 3, rowLabels: ['B', 'C'], title: '两条请求各自的表' }), -3.7, 1.0);
      const R = put(h, P.grid(K, { rows: 1, cols: 6, rowLabels: false, colLabels: [1, 2, 18, 19, 20, 21], title: '存东西的槽' }), 2.9, -1.2);
      const LINKS = [[0, 0, 0], [1, 0, 0], [0, 1, 1], [1, 1, 1], [0, 2, 2], [1, 2, 4]]; // [行, 列, 指向右边第几个槽]
      const arrows = []; let n = 0;
      const add = async () => {
        if (n >= LINKS.length) return '示范用的 6 根都连上了。';
        const [r, c, s] = LINKS[n++], a = P.arrow(K, { parent: h, from: L.spot(r, c), to: R.spot(0, s), color: r ? '#a05a2c' : '#7950f2' });
        arrows.push({ a, r, c, s }); await a.grow();
        const twin = arrows.find((x) => x !== arrows[arrows.length - 1] && x.s === s);
        return `${'BC'[r]} 的第 ${c} 格指向槽 <b>${[1, 2, 18, 19, 20, 21][s]}</b>。` + (twin ? '另一条请求也指着这个槽：<b>两根箭头指向同一份，就是共用</b>，东西只有一份。' : '');
      };
      return { start: async () => { for (const [i, v] of [1, 2, 18, 19, 20, 21].entries()) R.write(0, i, v, i < 2 ? RED : i < 4 ? VIOLET : BROWN); await P.wait(500); for (let i = 0; i < 4; i++) await add(); },
        buttons: [['连一根', add],
          ['改指向', async () => { const x = arrows[arrows.length - 1]; if (!x) return '还没有箭头。'; x.s = (x.s + 1) % 6; await x.a.retarget(R.spot(0, x.s)); return `最后那根箭头改指向槽 <b>${[1, 2, 18, 19, 20, 21][x.s]}</b>：格子没动，只是它记的地方换了。`; }],
          ['顺着走一遍', async () => { await Promise.all(arrows.map((x) => x.a.pulse())); return '每根箭头上一粒光点从起点走到终点：读的时候就是这样顺着找过去的。'; }]] };
    } },
  { name: '树', kind: '讲关系', what: '节点加连线，从左往右长。能长出孩子、能把一个节点从中间劈开、能摘掉叶子。', when: '前缀树、目录、层级——凡是"共同的开头只存一份"。',
    pad: [12, 6.6], view: { half: 4.4, wide: 7.4, y: 0.3 },
    build(h) {
      const Tr = put(h, P.tree(K)); let n = 0;
      const STEPS = [
        async () => { await Tr.add('root', 'A', 'A 的 10 个', RED); return '第一条 A 存进来：根下面长出一个节点，装着它的 10 个。'; },
        async () => { await Tr.add('A', 'Aout', 'A 的输出', '#ffc9c9'); return 'A 后来又多了一段，接在它后面成了一片叶子。'; },
        async () => { await Tr.split('A', 'S', '前 8 个', 'A 的后 2 个'); return '<b>劈开</b>：B 来了，只和 A 的前 8 个相同。节点只能整个共用，所以把它从第 8 个处劈成两段，前一段成了新的父节点。'; },
        async () => { await Tr.add('S', 'B', 'B 的 2 个', VIOLET); return 'B 自己的 2 个挂在共用的那一段下面。'; },
        async () => { await Tr.add('S', 'Cn', 'C 的 2 个', BROWN); return 'C 也一样：三条共用"前 8 个"这一个节点，只存了一份。'; },
        async () => { await Tr.remove('Aout'); return '<b>摘叶子</b>：地方不够时，从没人用的叶子摘起；中间的节点下面还挂着东西，摘不了。'; },
      ];
      return { buttons: [['下一步', async () => (n < STEPS.length ? STEPS[n++]() : '演完了。点上面的"树"标签可以重来。')]] };
    } },
  { name: '账条', kind: '讲数量', what: '一根按比例分段的条，露出底槽的那一截就是空的。', when: '容量、预算、配额——凡是"够不够、还剩多少"。',
    pad: [10.6, 4], view: { half: 3.6, wide: 6.4, y: 0.6 },
    build(h) {
      const G = put(h, P.gauge(K, { total: 32, segs: [{ key: 'used', label: '已用', color: BLUE }, { key: 'held', label: '预留', color: '#ffd43b' }] }));
      return { start: () => G.set({ used: 17 }),
        buttons: [['问：放得下 11 吗', async () => { const free = G.free, ok = await G.fits(11, { label: '要 11', color: GREEN, into: 'held' }); return ok ? `空着 ${free}，放得下：落进去，记成预留。现在空着 <b>${G.free}</b>。` : `空着只有 <b>${free}</b>，11 放不下：支在外面，弹回去了。`; }],
          ['腾出 7', async () => { const u = G.value('used'); if (u < 7) return '已用的不到 7 了。'; await G.set({ used: u - 7 }); return `已用的少了 7，空的那一截变长了：现在空着 <b>${G.free}</b>。`; }, 1],
          ['清掉预留', async () => { await G.set({ held: 0 }); return `预留清零，空着 <b>${G.free}</b>。`; }, 1]] };
    } },
  { name: '合起来', kind: '物件在道具之间走', what: '同一只箱子从队列出来、在账条上比一比、放进格子、记进对照表——始终是同一只。', when: '讲一个流程时：让读者盯着一样东西，看它依次经过哪些地方。',
    pad: [17, 9.6], view: { half: 6.2, wide: 10.6, y: 0.7 },
    build(h) {
      const Q = put(h, P.queue(K, { slots: 4 }), -4.2, -2.3);
      const G = put(h, P.gauge(K, { total: 12, width: 7, segs: [{ key: 'held', label: '已占', color: '#ffd43b' }] }), -4.2, 2.6);
      const R = put(h, P.grid(K, { rows: 1, cols: 3, rowLabels: false, title: '正在跑' }), 4.6, -2.3);
      const M = put(h, P.mapboard(K, { rows: 3, keyName: '谁', valName: '在第几格' }), 4.6, 2.7);
      const box = { A: P.item(K, { label: 'A', color: RED }), B: P.item(K, { label: 'B', color: BLUE }), C: P.item(K, { label: 'C', color: GREEN }) };
      const slotOf = {}; let n = 0;
      const admit = async (name) => { // 出队 → 在账条上比一比 → 放得下就进格子并登记，放不下回队尾
        const it = await Q.shift({ keep: true });
        await P.carry(K, it, h, [-4.2, 1.9, 2.35], { lift: 1.2 });
        const ok = await G.fits(5, { label: `${name} 要 5`, color: it.userData.color, into: 'held' });
        if (!ok) { await Q.push(it); return false; }
        const c = [0, 1, 2].find((i) => !R.get(0, i));
        slotOf[name] = c;
        await R.put(0, c, it);
        await M.put(name, `第 ${c} 格`, it.userData.color);
        return true;
      };
      const STEPS = [
        async () => { await admit('A'); return '<b>A</b> 从队列出来，到账条上比：要 5、空着 12，放得下。同一只箱子落进"正在跑"的第 0 格，对照表记下 A 在哪。'; },
        async () => { await admit('B'); return '<b>B</b> 同样：要 5、空着 7，放得下，进第 1 格。现在只空着 2。'; },
        async () => { await admit('C'); return '<b>C</b> 要 5、只空着 2：放不下，弹回来。<b>同一只箱子回到队尾</b>接着等——它没有消失，也没有被复制。'; },
        async () => { const it = R.take(0, slotOf.A); await Promise.all([P.vanish(K, it, 400), G.set({ held: G.value('held') - 5 }), M.remove('A')]); return '<b>A</b> 跑完了：离开格子，它占的 5 还回来，对照表里那一行也拿掉。'; },
        async () => { await admit('C'); return '<b>C</b> 再来一次：这回空着 7，放得下，住进 A 腾出来的第 0 格。'; },
      ];
      return { start: async () => { for (const k of 'ABC') await Q.push(box[k]); },
        buttons: [['下一步', async () => (n < STEPS.length ? STEPS[n++]() : '演完了。点上面的"合起来"标签可以重来。')]] };
    } },
];

// ---------- 标签和按钮 ----------
let cur = null, line = Promise.resolve();
function open(i) {
  const tab = TABS[i], me = {};
  cur = me;
  while (table.children.length) table.remove(table.children[0]);
  const holder = new THREE.Group();
  table.add(K.at(K.box(tab.pad[0], 0.12, tab.pad[1], '#fffaf0', 0.3), 0, -0.12, 0), holder);
  view = tab.view; zoomK = 1; az = Math.PI / 4;
  const spec = tab.build(holder);
  document.querySelectorAll('#tabs button').forEach((b, k) => b.classList.toggle('on', k === i));
  $('#what').innerHTML = `<b>${tab.name}</b><span class="kind">${tab.kind}</span><p>${tab.what}</p><p class="when">什么时候用：${tab.when}</p>`;
  $('#say').innerHTML = '';
  $('#btns').innerHTML = spec.buttons.map(([label, , out], k) => `<button data-k="${k}"${out ? ' class="out"' : ''}>${label}</button>`).join('');
  const run = (fn, quiet) => { line = line.then(async () => { if (cur !== me) return; const html = await fn(); if (cur === me && html && !quiet) $('#say').innerHTML = html; }).catch((e) => { console.error(e); window.__errors.push(String(e)); }); return line; };
  $('#btns').onclick = (e) => { const b = e.target.closest('button'); if (b) run(spec.buttons[+b.dataset.k][1]); };
  if (spec.start) run(spec.start, true);
}
window.__errors = [];
$('#tabs').innerHTML = TABS.map((t, i) => `<button data-i="${i}">${t.name}</button>`).join('');
$('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { open(+b.dataset.i); history.replaceState(null, '', '#' + b.dataset.i); } };
open(Math.max(0, Math.min(TABS.length - 1, +(location.hash.slice(1) || 0))));
window.__demo = { open, idle: () => line, tabs: TABS.length };
