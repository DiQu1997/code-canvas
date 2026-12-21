// rows：req_to_token 表。一行一条在跑的请求，第几格 = 这条请求的第几个位置，格里的数 = 那个位置的 K/V 在池子的几号槽。
// （已交付页面里的 r2t 模型也是数据驱动的，但它为远景排的版每格只有 0.3 个单位宽；这里要和池子、树同屏读数，所以重排了版面，语义相同。）
//
// 部件 → 源码（python/sglang/srt/mem_cache/）
//   4 行（行 1–4）                req_to_token = zeros((size + 1, row_width))，行 0 占位（不画）       memory_pool.py:527-535
//   行首的身份牌                  这一行现在归谁；空闲行从列表尾部拿                                  memory_pool.py:580-583
//   格里的槽号                    前缀段抄树里的槽号，新算段写新槽                                    allocation.py:136-144
//   格子的颜色                    和池子里那个槽同色：在树上（绿）/ 只在这条请求手里（请求色）
//   还回去的行                    旧槽号留着不清，只是没人认领：格子压平、发灰
//
// 状态 { rows: {"1".."4": { owner, last, cells: [{slot, kind, who, hot}] }} }
import { slotColor, retained, plate, base, PAPER, INK, GREY, STEEL, HOT, RID } from '../lib.js';

const NROW = 4, NCOL = 17;

export default function rows(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  group.add(base(K, w, d, color, label, sub));
  const CW = 0.8, CD = 0.76, GAP = 0.06, Y = 0.12;
  const X0 = -w / 2 + 2.25 + CW / 2, Z0 = -d / 2 + 0.72 + CD / 2;
  const cx = (c) => X0 + c * CW, cz = (r) => Z0 + (r - 1) * (CD + 0.04);
  const R = retained(group);
  const well = K.shade(color, 0.72);
  for (let c = 0; c < NCOL; c++) {                       // 位置刻度：位置从 0 数
    group.add(K.at(K.silk(String(c), CW - 0.1, 0.36, { ink: K.inkOn(color), bold: false }), cx(c), Y + 0.012, -d / 2 + 0.4));
  }
  group.add(K.at(K.silk('位置', 1.0, 0.36, { ink: K.inkOn(color), bold: false }), -w / 2 + 1.55, Y + 0.012, -d / 2 + 0.4));
  for (let r = 1; r <= NROW; r++) {
    group.add(K.at(K.box(NCOL * CW + 0.1, 0.02, CD, well, 0.05, { edges: false }), cx((NCOL - 1) / 2), Y, cz(r)));
    group.add(K.at(K.silk(`行 ${r}`, 0.9, 0.5, { ink: K.inkOn(color) }), -w / 2 + 0.62, Y + 0.012, cz(r)));
  }
  const cell = (slot, c, ink, h) => () => {
    const g = new T.Group();
    g.add(K.box(CW - GAP, h, CD - GAP, c, 0.06));
    g.add(K.at(K.silk(String(slot), CW - 0.14, CD - 0.2, { ink }), 0, h + 0.012, 0));
    return g;
  };

  return {
    group, top: 0.12,
    set(v) {
      R.begin();
      for (let r = 1; r <= NROW; r++) {
        const row = v.rows[r];
        if (!row) continue;
        if (row.owner) R.put(`o|${row.owner}`, () => plate(K, row.owner, 0.62, 0.6, RID[row.owner], { ink: '#ffffff', h: 0.16, r: 0.12 }), -w / 2 + 1.55, Y, cz(r));
        row.cells.forEach((c, i) => {
          if (i >= NCOL) return;
          if (!row.owner) { R.put(`s|${r}|${i}|${c.slot}`, cell(c.slot, GREY, STEEL, 0.03), cx(i), Y + 0.02, cz(r)); return; }
          const [col, ink] = slotColor(K, c.kind, c.who);
          R.put(`c|${r}|${i}|${c.slot}|${col}`, cell(c.slot, col, ink, 0.16), cx(i), Y + 0.02, cz(r));
          if (c.hot) R.put(`h|${r}|${i}`, () => K.box(CW + 0.02, 0.035, CD + 0.02, HOT, 0.07, { edges: false }), cx(i), Y + 0.02, cz(r));
        });
      }
      R.end();
    },
  };
}
