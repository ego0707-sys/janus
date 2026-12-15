#!/bin/zsh
set -eu
cd -- "${0:A:h}"
if [[ ! -f node_modules/playwright-core/package.json ]]; then
  printf '%s\n' '请先在核查助手目录安装锁定的依赖。'
  exit 1
fi
if [[ -x /Applications/ChatGPT.app/Contents/Resources/node ]]; then
  exec /Applications/ChatGPT.app/Contents/Resources/node ./server.js
fi
exec node ./server.js
