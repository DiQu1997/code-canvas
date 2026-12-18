#!/bin/bash
# 改过引擎（stage.js / kit.js / page.html / build.py）之后的回归：重建全部项目，走一遍每个外层站和每个内部小步（不截图）。
#   tools/regress.sh            全部项目
#   tools/regress.sh leveldb    只回归一个
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
source "$HERE/tools/env.sh"
cd "$HERE"
for p in ${@:-$(ls projects)}; do
  echo "== $p"
  tools/build.sh "$p" "projects/$p/.src" | tail -3
  node tools/walk.cjs "../3d-$p.html" "projects/$p/.review/regress" --no-shots | grep -v '^  '
done
