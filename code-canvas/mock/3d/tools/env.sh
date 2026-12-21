# 依赖的位置（已设置的环境变量优先）。这些路径只在原作者的机器上成立；换机器时改这里，然后跑 tools/doctor.sh。
# 用过的版本：three 0.187.0、esbuild 0.27.7、playwright 1.59.1（+ 它带的 chromium-1217）、node 20、python 3.12、pygments 2.19（代码框的语法高亮）。
# 新机器上：npm i three@0.187.0 esbuild@0.27.7 playwright@1.59.1 && npx playwright install chromium，再把下面四个变量指过去。
export CANVAS_THREE="${CANVAS_THREE:-/Users/qudi/Library/CloudStorage/GoogleDrive-diqu97@gmail.com/My Drive/AI-Brain/code/AI Agent Devlopment/node_modules/three}"
export CANVAS_ESBUILD="${CANVAS_ESBUILD:-/Users/qudi/Desktop/workspace/Random/lines_of_battle_bot/node_modules/.bin/esbuild}"
export NODE_PATH="${NODE_PATH:-/Users/qudi/Desktop/workspace/Random/lines_of_battle_bot/node_modules}"
export CANVAS_TEST_CHROMIUM="${CANVAS_TEST_CHROMIUM:-$HOME/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing}"
