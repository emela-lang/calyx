#!/bin/sh
# Builds the Calyx version and puts it in the checkout of js-framework-benchmark (`jfb/`).
#   ./build.sh [app]    another directory of the app, for a copy with another `Pome.toml`
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app=$(cd "${1:-$here/app}" && pwd)
(cd "$app" && "${EMELA:-emela}" pome install && "${EMELA:-emela}" build) </dev/null
out=$here/jfb/frameworks/keyed/calyx
mkdir -p "$out/app"
sed "s/@NAME@/calyx/" "$app/package.json" >"$out/package.json"
printf '{"name":"js-framework-benchmark-calyx","version":"0.1.0","lockfileVersion":3,"packages":{}}\n' >"$out/package-lock.json"
cp "$app/index.html" "$out/"
cp -R "$app/target/emela/js/" "$out/app/"
