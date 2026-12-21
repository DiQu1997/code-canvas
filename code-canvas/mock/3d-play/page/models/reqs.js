// reqs：三条请求此刻各在哪。一条请求一张卡：身份牌、状态、一排"输出格"（已出的涂实，上限以外的划掉）。
//
// 部件 → 源码（python/sglang/srt/managers/）
//   状态                 请求在哪张名单上：等待队列 / 已发射 prefill / 运行批          scheduler.py:1551-1562
//   输出格的上限         max_new_tokens，进门时可能被按池子大小裁小                    scheduler.py:3534-3541
//
// 状态 { A: { status, tone, outputs, max_new, row }, B: …, C: … }；asked = 每条想要的输出个数
import { retained, plate, base, PAPER, INK, GREY, STEEL, RID } from '../lib.js';

const TONE = { none: [GREY, STEEL], wait: ['#ffe8a3', INK], run: [PAPER, INK], done: ['#e0b34a', INK], bad: ['#495057', '#ffffff'] };

export default function reqs(K, { w, d, color, label, sub, asked }) {
  const T = K.THREE, group = new T.Group();
  group.add(base(K, w, d, color, label, sub));
  const R = retained(group), Y = 0.12, RD = 0.98, Z0 = -d / 2 + 0.28 + RD / 2;
  const PW = 0.34, PX0 = w / 2 - 0.3 - asked * PW + PW / 2;
  ['A', 'B', 'C'].forEach((rid, k) => {
    const z = Z0 + k * (RD + 0.04);
    group.add(K.at(K.box(w - 0.3, 0.03, RD, K.shade(color, 0.75), 0.08, { edges: false }), 0, Y, z));
    group.add(K.at(plate(K, rid, 0.7, 0.7, RID[rid], { ink: '#ffffff', h: 0.22, r: 0.14 }), -w / 2 + 0.62, Y, z));
  });

  return {
    group, top: 0.12,
    set(v) {
      R.begin();
      ['A', 'B', 'C'].forEach((rid, k) => {
        const z = Z0 + k * (RD + 0.04), r = v[rid], [c, ink] = TONE[r.tone];
        R.put(`s|${rid}|${r.status}`, () => plate(K, r.status, 3.0, 0.62, c, { ink, h: 0.08 }), -w / 2 + 2.62, Y + 0.03, z);
        for (let i = 0; i < asked; i++) {
          const kind = r.max_new === null ? 'none' : i < r.outputs ? 'on' : i < r.max_new ? 'off' : 'cut';
          const x = PX0 + i * PW;
          if (kind === 'on') R.put(`p|${rid}|${i}|on`, () => K.box(PW - 0.06, 0.2, 0.56, RID[rid], 0.05), x, Y + 0.03, z);
          else if (kind === 'off') R.put(`p|${rid}|${i}|off`, () => K.box(PW - 0.06, 0.05, 0.56, PAPER, 0.05), x, Y + 0.03, z);
          else if (kind === 'cut') R.put(`p|${rid}|${i}|cut`, () => K.box(PW - 0.06, 0.03, 0.56, STEEL, 0.05, { opacity: 0.4 }), x, Y + 0.03, z);
          else R.put(`p|${rid}|${i}|none`, () => K.box(PW - 0.06, 0.03, 0.56, GREY, 0.05, { opacity: 0.45 }), x, Y + 0.03, z);
        }
      });
      R.end();
    },
  };
}
