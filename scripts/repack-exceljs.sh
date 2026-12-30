#!/usr/bin/env bash
# Rebuild the vendored runtime with npm 11. Keep the published JS and license,
# but let npm resolve Archiver separately so security patches can reach it.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p vendor
dest="$PWD/vendor"
tmp=$(mktemp -d)
trap 'find "$tmp" -depth -delete' EXIT
cd "$tmp"
archive=$(npm pack @andreeewill/exceljs@6.0.2 --ignore-scripts --silent)
expected='abvCgmR/H2Um9FpFu9HgMZs3RMQjjwTdYOXZ1ArVvqIIt1024gzHsnBI686bm50ItbKeyRIMPKoV8XTfVarg5Q=='
test "$(openssl dgst -sha512 -binary "$archive" | openssl base64 -A)" = "$expected"
tar xzf "$archive" package/package.json package/LICENSE package/excel.js package/lib package/dist/exceljs.min.js package/index.d.ts
cd package
node <<'JS'
const pkg = require('./package.json');
for (const key of ['bundleDependencies', 'overrides', 'scripts', 'devDependencies']) delete pkg[key];
pkg.files = ['lib', 'dist/exceljs.min.js', 'excel.js', 'LICENSE', 'index.d.ts'];
require('fs').writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
JS
npm pack --ignore-scripts --silent --pack-destination "$dest"
