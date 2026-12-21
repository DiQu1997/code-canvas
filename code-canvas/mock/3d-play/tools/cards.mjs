// 把 29 个池子大小的每一轮都过一遍讲解模板：不许出现"没有模板"的卡片、不许引用不存在的出处；
// 再把所有不同的句子（数字抹掉后）列出来，供人通读一遍。  node tools/cards.mjs [--print]
import fs from 'node:fs';
import { cards } from '../page/templates.js';
import { derive, describer } from '../page/view.js';

const D = JSON.parse(fs.readFileSync(new URL('../page/.data.json', import.meta.url)));
const DESC = describer(D.meta);
const shapes = new Map();
let n = 0, bad = 0;
for (const [pool, tr] of Object.entries(D.traces)) {
  tr.rounds.forEach((round, i) => {
    const v = derive(tr, i, D.meta);
    if (v.count.lost) { bad++; console.log(`池子 ${pool} 轮 ${round.n}：有 ${v.count.lost} 个槽说不清在哪`); }
    const sum = v.count.free + v.count.evict + v.count.prot + v.count.req;
    if (sum !== +pool || v.count.evict !== v.state.evictable || v.count.prot !== v.state.protected) {
      bad++; console.log(`池子 ${pool} 轮 ${round.n}：画面上数出来的 ${JSON.stringify(v.count)} 和树自己记的账 ${v.state.evictable}/${v.state.protected} 对不上`);
    }
    const ctx = { pool: +pool, round: round.n, state: v.state, prev: v.prev,
      describeNode: (nd) => { const src = v.prev ? v.prev.tree : v.state.tree, node = src.find((m) => String(m.slots) === String(nd.slots)); return node ? DESC.describe(src, node) : '一片叶子'; } };
    for (const c of cards(v.events, ctx)) {
      n++;
      if (c.tone === 'warn' && /没有模板|没有算账/.test(c.title)) { bad++; console.log(`池子 ${pool} 轮 ${round.n}：${c.title} ${c.lines.join(' ')}`); }
      for (const r of c.refs) if (!D.refs[r]) { bad++; console.log(`池子 ${pool} 轮 ${round.n}：卡片「${c.title}」引用了不存在的出处 ${r}`); }
      for (const line of [c.title, ...c.lines]) {
        const shape = line.replace(/\d+(\.\d+)?/g, '#').replace(/\b[ABC]\b/g, 'X');
        if (!shapes.has(shape)) shapes.set(shape, `池子 ${pool} 轮 ${round.n}：${line}`);
      }
    }
  });
}
console.log(`${n} 张卡片，${shapes.size} 种不同的句子；${bad ? bad + ' 处问题' : '没有缺模板、缺出处的；每一轮画面上四种槽的个数和树自己记的两本账一致'}`);
if (process.argv.includes('--print')) for (const ex of shapes.values()) console.log('  ' + ex);
process.exit(bad ? 1 : 0);
