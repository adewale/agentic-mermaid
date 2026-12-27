#!/usr/bin/env bash
# Lane check, run by each lane before reporting.
# Usage: eval/basalt/ci/lane-check.sh <checkout> [--output-change]
#   --output-change: the lane's change is meant to alter SVG output; the corpus digest is
#   then reported but not required to equal the frozen value.
# Checks: typecheck (tsconfig.json, tsconfig.repo.json); biome lint of the
# changed lintable files; SVG corpus digest (must be 941988ad53012461 with 0 errors); the test
# files under src/__tests__ and eval/ related to the change, in the default (Basalt) and
# current-pipeline (AM_TEST_BACKEND=current) modes; and, when anything under src outside src/__tests__ changed,
# the heap kept per render (probe/cold.mjs heap, about three minutes). "Changed" = working tree (committed + uncommitted + untracked)
# against ${LANE_BASE:-origin/basalt-backend}. Related = changed test files, test files whose name contains a
# changed module's basename, test files importing a changed module (direct imports, by grep),
# plus every src/__tests__/basalt-*.test.ts and the REQUIRED files when anything under src/basalt or
# src/scene changed; a missing REQUIRED file fails the check. A deleted module counts as changed.
# eval/mermaid-modern-compat is excluded (needs the Mermaid reference clone). Test timeout
# 120000 ms. Logs go to ${CI_OUT:-/tmp/am-ci-local}/lanes/. CI_TSC and CI_TEST_PARALLEL as in ci-local.sh.
set -u
CI=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OUT=${CI_OUT:-/tmp/am-ci-local}; PAR=${CI_TEST_PARALLEL:-2}; BASE=${LANE_BASE:-origin/basalt-backend}
tsc() { if [ -n "${CI_TSC:-}" ]; then "$CI_TSC" "$1"; elif [ "$1" = tsconfig.json ] && [ -f scripts/ci/typecheck-core.ts ]; then bun scripts/ci/typecheck-core.ts; else node node_modules/typescript/bin/tsc --noEmit -p "$1"; fi; }
FROZEN=941988ad53012461
# What src/basalt and src/scene must keep, in tests that no name or import ties
# to those modules: the work limits are rendered in a child process.
REQUIRED='src/__tests__/scene-work-limits.test.ts src/__tests__/paint-certification.test.ts'
wt=$(realpath "$1"); outputChange=0
case "${2:-}" in '') ;; --output-change) outputChange=1;; *) echo "lane-check: unknown option $2" >&2; exit 2;; esac
# The run sets each pipeline itself; one inherited from the shell would replace the default one.
[ -z "${AM_TEST_BACKEND:-}" ] || { echo "lane-check: unset AM_TEST_BACKEND ($AM_TEST_BACKEND)" >&2; exit 2; }
cd "$wt" || exit 2
sha=$(git rev-parse --short=9 HEAD); dirty=$(git status --porcelain --untracked-files=no | grep -q . && echo +dirty)
out=$OUT/lanes/$(basename "$(dirname "$wt")")-$(basename "$wt")-$sha$dirty; rm -rf "$out"; mkdir -p "$out"
summary=$out/summary.txt; : > "$summary"
note() { echo "$1" >> "$summary"; }

changed=$( { git diff --name-only --diff-filter=d "$BASE"; git ls-files --others --exclude-standard; } | sort -u)
printf '%s\n' "$changed" > "$out/changed.txt"
# A deleted module still selects the tests named after it or importing it.
deleted=$(git diff --name-only --no-renames --diff-filter=D "$BASE")
goneTests=$(printf '%s\n' "$deleted" | grep -E '\.test\.ts$' || true)

rc=0; tsc tsconfig.json > "$out/typecheck-core.log" 2>&1 || rc=$?
note "$([ $rc -eq 0 ] && echo PASS || echo FAIL) typecheck tsconfig.json"
rc=0; { bun eval/trident/prepare.ts && tsc tsconfig.repo.json; } > "$out/typecheck-repo.log" 2>&1 || rc=$?
note "$([ $rc -eq 0 ] && echo PASS || echo FAIL) typecheck tsconfig.repo.json"

lintable=$(printf '%s\n' "$changed" | grep -E '\.(ts|tsx|js|mjs|cjs|jsx)$' | grep -v '^website/public/' || true)
if [ -n "$lintable" ]; then
  rc=0; node_modules/.bin/biome lint $lintable > "$out/lint.log" 2>&1 || rc=$?
  note "$([ $rc -eq 0 ] && echo PASS || echo FAIL) biome lint ($(echo "$lintable" | wc -l) files)"
else note "SKIP biome lint (no changed lintable files)"; fi

dg=$(bun "$CI/digest.ts" "$wt" default 2>&1 | tail -1)
if echo "$dg" | grep -q "errors 0 digest $FROZEN\$"; then note "PASS digest: $dg"
elif [ $outputChange = 1 ]; then note "INFO digest (output change declared): $dg"
else note "FAIL digest (want errors 0 digest $FROZEN): $dg"; fi

if printf '%s\n' "$changed" | grep -E '^src/' | grep -qv '^src/__tests__/'; then
  env -u BUN_OPTIONS bun "$wt/eval/basalt/probe/cold.mjs" heap > "$out/heap.log" 2>&1
  hp=$(tail -1 "$out/heap.log")
  case "$hp" in PASS\ heap*|FAIL\ heap*) note "$hp";; *) note "FAIL heap (did not finish): $hp";; esac
else note "SKIP heap (no change under src outside src/__tests__)"; fi

alltests=$( { git ls-files 'src/__tests__/*.test.ts' 'eval/*.test.ts'; git ls-files --others --exclude-standard 'src/__tests__/*.test.ts' 'eval/*.test.ts'; } | grep -v '^eval/mermaid-modern-compat/' | sort -u)
related=$(printf '%s\n' "$changed" | grep -E '\.test\.ts$' | grep -E '^(src/__tests__|eval)/' | grep -v '^eval/mermaid-modern-compat/' || true)
for f in $(printf '%s\n' "$changed" "$deleted" | grep -E '\.(ts|tsx|mjs|js)$' | grep -vE '\.test\.ts$' | grep -E '^(src|eval|scripts)/' || true); do
  stem=${f%.*}; base=$(basename "$stem")
  [ "$base" = index ] && base=$(basename "$(dirname "$stem")")
  rel=${stem#src/}; rel=${rel#eval/}
  related+=$'\n'$(printf '%s\n' "$alltests" | grep -F "$base" || true)
  related+=$'\n'$(printf '%s\n' "$alltests" | xargs grep -lE "from ['\"][./]*(src/|eval/)?${rel//./\\.}(\.ts|\.js|\.mjs)?['\"]|import\(['\"][^'\"]*${rel//./\\.}(\.ts|\.js|\.mjs)?['\"]" 2>/dev/null || true)
done
if printf '%s\n' "$changed" "$deleted" | grep -qE '^src/(basalt|scene)/'; then
  related+=$'\n'$(printf '%s\n' "$alltests" | grep -E '^src/__tests__/basalt-[^/]*\.test\.ts$' || true)
  for f in $REQUIRED; do
    related+=$'\n'$f
    [ -f "$f" ] || note "FAIL required test file is missing: $f (renamed or deleted? update REQUIRED in lane-check.sh)"
  done
fi
[ -z "$goneTests" ] || note "INFO test files deleted since $BASE: $(echo $goneTests)"
related=$(printf '%s\n' "$related" | grep . | sort -u | while read -r f; do [ -f "$f" ] && echo "$f"; done)
printf '%s\n' "$related" > "$out/tests.txt"

if [ -n "$related" ]; then
  for mode in default current; do
    env=(AM_TEST_BACKEND=default); [ $mode = current ] && env=(AM_TEST_BACKEND=current)
    rc=0; env "${env[@]}" bun test --timeout 120000 --parallel=$PAR $related --reporter=junit --reporter-outfile="$out/tests-$mode.xml" > "$out/tests-$mode.log" 2>&1 || rc=$?
    counts=$(bun "$CI/junit-failures.ts" "$out/tests-$mode.xml" "$out/tests-$mode.log" "$out/tests-$mode")
    note "$([ $rc -eq 0 ] && echo PASS || echo FAIL) tests ($mode, $(echo "$related" | wc -l) files): $counts"
  done
else note "SKIP tests (no related test files)"; fi

echo "lane-check $sha$dirty  $wt   logs: $out"
cat "$summary"
for mode in default current; do
  [ -s "$out/tests-$mode.failures" ] || continue
  echo "-- failing tests ($mode); a failure that also fails on $BASE is pre-existing:"
  cut -f1,2 "$out/tests-$mode.details" | sed 's/^/   /'
done
grep -q '^FAIL typecheck tsconfig.json' "$summary" && { echo "-- typecheck-core.log (head):"; grep -m20 'error TS' "$out/typecheck-core.log"; }
grep -q '^FAIL typecheck tsconfig.repo.json' "$summary" && { echo "-- typecheck-repo.log (head):"; grep -m20 -E 'error|Error' "$out/typecheck-repo.log"; }
grep -q '^FAIL biome' "$summary" && { echo "-- lint.log (head):"; head -30 "$out/lint.log"; }
grep -q '^FAIL' "$summary" && exit 1 || exit 0
