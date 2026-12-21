// 把 29 个池子大小的每一轮、每一个小站都过一遍讲解模板：不许出现"没有模板"的卡片、不许引用不存在的出处；
// 每一站画面上数出来的四种槽的个数必须等于前缀树自己记的两本账；每个事件必须正好落在一张卡片所在的那一站。
// 再把所有不同的句子（数字抹掉后）列出来，供人通读一遍。  node tools/cards.mjs [--print]
import fs from 'node:fs';
import { cards, stopTitle } from '../page/templates.js';
import { derive, describer } from '../page/view.js';

const D = JSON.parse(fs.readFileSync(new URL('../page/.data.json', import.meta.url)));
const DESC = describer(D.meta);
const shapes = new Map();
let n = 0, bad = 0, stops = 0;
const say = (msg) => { bad++; console.log(msg); };
for (const [pool, tr] of Object.entries(D.traces)) {
  tr.rounds.forEach((round, i) => {
    round.stops.forEach((sp, k) => {
      stops++;
      const v = derive(tr, i, k, D.meta), where = `池子 ${pool} 轮 ${round.n} 第 ${k + 1} 站（${sp.kind}）`;
      if (v.count.lost) say(`${where}：有 ${v.count.lost} 个槽说不清在哪`);
      const sum = v.count.free + v.count.evict + v.count.prot + v.count.req;
      if (sum !== +pool || v.count.evict !== v.state.evictable || v.count.prot !== v.state.protected) {
        say(`${where}：画面上数出来的 ${JSON.stringify(v.count)} 和树自己记的账 ${v.state.evictable}/${v.state.protected} 对不上`);
      }
      const src = v.prev ? v.prev.tree : v.state.tree;
      const ctx = { pool: +pool, state: v.state, all: v.all, roundEnd: v.roundEnd, prevRound: v.prevRound, first: k === 0,
        describeNode: (nd) => { const node = src.find((m) => String(m.slots) === String(nd.slots)); return node ? DESC.describe(src, node) : '一片叶子'; } };
      const cs = cards(v.events, ctx);
      if (!cs.length) say(`${where}：这一站没有卡片`);
      for (const c of [{ title: stopTitle(sp, v.events), lines: [], refs: [], tone: '' }, ...cs]) {
        n++;
        if (c.tone === 'warn' && /没有模板|没有算账/.test(c.title)) say(`${where}：${c.title} ${c.lines.join(' ')}`);
        for (const r of c.refs) if (!D.refs[r]) say(`${where}：卡片「${c.title}」引用了不存在的出处 ${r}`);
        for (const line of [c.title, ...c.lines]) {
          const shape = line.replace(/\d+(\.\d+)?/g, '#').replace(/\b[ABC]\b/g, 'X');
          if (!shapes.has(shape)) shapes.set(shape, `${where}：${line}`);
        }
      }
    });
  });
}
console.log(`${stops} 个小站，${shapes.size} 种不同的句子；${bad ? bad + ' 处问题' : '没有缺模板、缺出处、空着的站；每一站画面上四种槽的个数和树自己记的两本账一致'}`);
if (process.argv.includes('--print')) for (const ex of shapes.values()) console.log('  ' + ex);
process.exit(bad ? 1 : 0);
