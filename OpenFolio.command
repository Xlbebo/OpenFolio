#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export PATH="${PWD}/.tools/go/bin:/opt/homebrew/bin:/usr/local/bin:${PATH}"
if command -v go >/dev/null 2>&1; then
  mkdir -p bin
  go build -o bin/openfolio .
elif [[ ! -x bin/openfolio ]]; then
  echo "Для сборки OpenFolio нужен Go 1.25 или новее."
  exit 1
fi
exec ./bin/openfolio -open
