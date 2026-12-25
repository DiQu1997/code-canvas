#!/bin/bash
# 动画的回归：把九个示范场景、三个原有场景、tools/cases/ 里的每一个构建到临时目录，逐个走查。
#   tools/walk_cases.sh        每个场景一行；有一个失败就以非零退出。最后打出每种事件演没演过
# 走查一次一次地排队用浏览器（with_browser.sh），全部跑完要半个多小时。
cd "$(dirname "$0")/.." || exit 1
source tools/env.sh
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
bad=0
for f in ../../scenes/toolbox*.json ../../scenes/{kafka,radix,vllm}.json tools/cases/*.json; do
  n="$(basename "$f" .json)"
  if ! tools/build_scene.sh "$f" "$TMP/$n.html" > "$TMP/$n.log" 2>&1; then bad=1; echo "$n: 构建失败"; cat "$TMP/$n.log"; continue; fi
  grep '^WARN' "$TMP/$n.log"
  WALK_COVER="$TMP/$n.cover" tools/with_browser.sh node tools/walk_scene.cjs "$TMP/$n.html" > "$TMP/$n.log" 2>&1 || bad=1
  echo "$n: $(tail -1 "$TMP/$n.log")"
  grep -A6 '^FAIL' "$TMP/$n.log" | grep -v '^PASS'
done
# 覆盖：事件的清单取自 scene-core.md 的表，同名的按工具分开算
node - "$TMP" ../../scene-core.md <<'JS' || bad=1
const fs = require('fs'), [dir, doc] = process.argv.slice(2), KIND = { 线程: 'thread', Future: 'future', Item: 'item', 跨机器调用: 'call', 并排比: 'pair' };
const all = [...fs.readFileSync(doc, 'utf8').matchAll(/^\| ([^|]+) \| `(\w+)` \|/gm)].map(([, tool, ev]) => `${KIND[tool] || tool}.${ev}`);
const got = fs.readdirSync(dir).filter((f) => f.endsWith('.cover')).map((f) => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')));
const quiet = Object.assign({}, ...got.map((c) => c.quiet)), times = (k) => got.reduce((n, c) => n + (c.seen[k] || 0), 0);
const say = (name, list) => console.log(`${name}（${list.length}）：${list.join(' ') || '无'}`);
console.log(`\n事件 ${all.length} 种（按工具分；不分工具是 ${new Set(all.map((k) => k.split('.')[1])).size} 个名字）`);
say('演过', all.filter((k) => !quiet[k] && times(k)));
say('不演（QUIET 表）', all.filter((k) => quiet[k]));
say('出现了，一次也没演', all.filter((k) => !quiet[k] && !times(k) && got.some((c) => k in c.seen)));
say('从来没出现过', all.filter((k) => !quiet[k] && !got.some((c) => k in c.seen)));
const stray = [...new Set([...Object.keys(quiet), ...got.flatMap((c) => Object.keys(c.seen))])].filter((k) => !all.includes(k));
if (stray.length) { say('清单里没有的', stray); process.exit(1); }
JS
exit $bad
