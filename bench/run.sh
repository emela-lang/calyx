#!/bin/sh
# Measures frameworks with the runner of js-framework-benchmark and prints the table. The server
# must be running (`cd jfb/server && npm start`), and the machine should be idle.
#   CHROME=<path> ./run.sh [count] [framework ...]
# BENCHMARKS picks the operations, LABEL names the result.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
count=${1:-10}
[ $# -gt 0 ] && shift
args=""
for f in ${*:-vanillajs calyx solid svelte vue react-hooks}; do args="$args keyed/$f"; done
raw=$here/raw/${LABEL:-$(date +%Y%m%d-%H%M%S)}
mkdir -p "$raw"
cd "$here/jfb/webdriver-ts"
# The runner adds to `results/`; what an earlier run left there is kept aside.
if [ -d results ]; then mv results "$raw/earlier"; fi
mkdir results
echo "load before: $(uptime)"
# shellcheck disable=SC2086
npm run bench -- --headless --chromeBinary "$CHROME" --count "$count" --framework $args \
  --benchmark ${BENCHMARKS:-01_ 02_ 03_ 04_ 05_ 06_ 07_ 08_ 09_} >"$raw/log" 2>&1 </dev/null || echo "the runner reported errors: see $raw/log"
echo "load after: $(uptime)"
cp results/*.json "$raw/"
node "$here/tools/table.mjs" "$raw"
