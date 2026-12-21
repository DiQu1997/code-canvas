#!/bin/bash
# 构建示范页：mock/3d-ds/build.sh  →  mock/3d-ds.html（自包含）
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/../3d/tools/env.sh"
cd "$HERE"
"$CANVAS_ESBUILD" demo.js --bundle --minify --format=iife --target=es2020 --alias:three="$CANVAS_THREE/build/three.module.js" --log-level=warning > .demo.bundle.js
python3 - <<'PY'
import io
page = io.open('page.html', encoding='utf-8').read()
js = io.open('.demo.bundle.js', encoding='utf-8').read().replace('</script', '<\\/script')
io.open('../3d-ds.html', 'w', encoding='utf-8').write(page.replace('__JS__', js))
print('../3d-ds.html', len(page.encode()) // 1024 + len(js.encode()) // 1024, 'KB')
PY
rm .demo.bundle.js
