#!/bin/bash
# 开工前的环境自检：依赖在不在、两个已交付项目的源码 clone 在不在且停在钉死的提交。全部 OK 才开工。
#   tools/doctor.sh
HERE="$(cd "$(dirname "$0")/.." && pwd)"
source "$HERE/tools/env.sh"
bad=0
ok() { if [ -e "$2" ]; then echo "OK    $1"; else echo "缺    $1：$2"; bad=1; fi; }
ok three "$CANVAS_THREE/build/three.module.js"
ok esbuild "$CANVAS_ESBUILD"
ok playwright "$NODE_PATH/playwright/package.json"
ok chromium "$CANVAS_TEST_CHROMIUM"
python3 -c "import pygments" 2>/dev/null && echo "OK    pygments $(python3 -c 'import pygments;print(pygments.__version__)')" || { echo "缺    pygments（代码框的语法高亮）：pip install pygments"; bad=1; }
command -v node >/dev/null && echo "OK    node $(node --version)" || { echo "缺    node"; bad=1; }
for p in "$HERE"/projects/*/; do
  name=$(basename "$p"); want=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['commit'])" "$p/scene.json" 2>/dev/null) || continue
  have=$(git -C "$p/.src" rev-parse --short=${#want} HEAD 2>/dev/null)
  if [ "$have" = "$want" ]; then echo "OK    $name 源码 $p.src @ $want"
  else echo "缺    $name 源码：git clone <仓库> $p.src && git -C $p.src checkout $want（scene.json 的 repo 字段是仓库名）"; bad=1; fi
done
exit $bad
