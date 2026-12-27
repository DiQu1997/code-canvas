# 依赖的位置（已设置的环境变量优先）。three / esbuild / playwright 放在仓库自己的 code-canvas/node_modules/ 里：那个目录不进 git，也不在任何会同步的盘上。
# （2026-12-27 之前它们在仓库外面：playwright 和 esbuild 在桌面下另一个项目里，three 在 Google Drive 的同步目录里。两处的云盘都会把不常用的文件换成占位、
#   移出本机，于是 require('playwright') 报出莫名其妙的错。所以搬了进来。）
# 用过的版本：three 0.187.0、esbuild 0.27.7（连同 @esbuild/darwin-arm64）、playwright 1.59.1 和 playwright-core 1.59.1（+ 它带的 chromium-1217）、node 20、python 3.12、pygments 2.19（代码框的语法高亮）。
# 新机器上：cd code-canvas && npm i three@0.187.0 esbuild@0.27.7 playwright@1.59.1 && npx playwright install chromium；然后跑 tools/doctor.sh。
# 这个文件是被 source 进来的（bash 和 zsh 都有），而且可能是经 ~/.claude/skills/code-3d-tour 那个软链过来的：先取它自己真实的位置，再往上数三层到 code-canvas/。
_canvas_here="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd -P)"
_canvas_nm="$(cd "$_canvas_here/../../.." && pwd -P)/node_modules"
export CANVAS_THREE="${CANVAS_THREE:-$_canvas_nm/three}"
export CANVAS_ESBUILD="${CANVAS_ESBUILD:-$_canvas_nm/esbuild/bin/esbuild}"
export NODE_PATH="${NODE_PATH:-$_canvas_nm}"
export CANVAS_TEST_CHROMIUM="${CANVAS_TEST_CHROMIUM:-$HOME/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing}"
unset _canvas_here _canvas_nm
