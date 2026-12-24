#!/usr/bin/env bash
# Local CI for the Basalt work (plan decision 26: GitHub CI is not used for it).
# Usage: eval/basalt/ci/ci-local.sh <checkout> [base-rev]
#   base-rev (default origin/basalt-backend) is used only by the layout gate; the
#   gate is skipped when HEAD equals the base.
#   Results go to ${CI_OUT:-/tmp/am-ci-local}/runs/<sha9>/: one log per step,
#   summary.txt (PASS/FAIL per step), and for test steps <step>.failures and
#   <step>.details. Compare two runs with diff.sh.
#   CI_TEST_PARALLEL (default 2) is bun test's --parallel; CI_TSC overrides the
#   typecheck command (a wrapper that limits concurrent tsc on a shared machine).
# Mirrors .github/workflows/ci.yml for a full-scope change, run sequentially:
#   typecheck-core / typecheck-repo  typecheck:core, typecheck:repo
#   lint                             quality: lint:biome
#   browser-families                 quality: check:browser-families (before any build writes the catalog)
#   build                            artifacts: bun run build (generate:sdk, tsup, browser, browser-lazy, zenuml)
#   website-fixture                  artifacts: prepare-website-fixture --reuse-lazy
#   package                          artifacts: verify-publish-package (local npm, not CI's npm 11.18.0)
#   unit                             unit: bun run test -- --parallel=$PAR (3 shards run as one; same files/preloads/timeout)
#   unit-basalt                      unit-basalt: bun run test:basalt:graph-kit -- --parallel=$PAR
#   website-check                    quality: website:check
#   browser-lazy / browser-sync      quality: check:browser-lazy, check:browser-sync
#   audit-ugly                       quality: audit:ugly (rendered corpora), as 4 sequential --shard runs:
#                                    unsharded it passes 9.5 GB RSS
#   dependency-audit                 quality: audit:dependencies (registry lookup)
#   agent-doc-artifacts              docs: generate-agent-doc-artifacts --check
#   cli                              cli: e2e cli-smoke, cli, fresh-checkout, single-binary
#   e2e-dist                         e2e (dist-artifact): dist-artifact.e2e.test.ts
#   mcp-conformance                  mcp-conformance: eval:mcp-conformance (npx pinned package)
#   e2e-<file>                       browser, browser-site: the files of e2e/browser-contract-files.ts, one
#                                    process each, on the installed Chromium (about 5.5 minutes);
#                                    CI_BROWSER_E2E=0 skips them
#   layout-gate                      layout-gate: layout:gate --base <base> --balanced --generated-count 64,
#                                    objective comparison only (no --max-slowdown)
#   tracked-tree                     the worktree has no tracked-file changes after all steps (docs job's git diff)
# NOT covered: semantic / test:mermaid-modern (needs the Mermaid reference clone); renderer-platforms
#   (macOS, Windows); font-subsets (Docker daemon not running); Firefox and WebKit rows of the
#   browser files, the Chromium scene comparison (resolved-scene-corpus and -oracle), payload and
#   website:payload:check; e2e tarball-consumer(-node22) and
#   consumer-quickstarts (clean npm installs of the tarball); published-version (npm publish state);
#   layout-gate's slowdown limit; layout-evidence / layout-quality-evidence (advisory artifacts);
#   label approvals. The CI CJK font (fonts-wqy-zenhei) is installed locally.
set -u
CI=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OUT=${CI_OUT:-/tmp/am-ci-local}
PAR=${CI_TEST_PARALLEL:-2}
wt=$(realpath "$1"); base=${2:-origin/basalt-backend}
cd "$wt" || exit 2
tsc() { if [ -n "${CI_TSC:-}" ]; then "$CI_TSC" "$1"; elif [ "$1" = tsconfig.json ] && [ -f scripts/ci/typecheck-core.ts ]; then bun scripts/ci/typecheck-core.ts; else node node_modules/typescript/bin/tsc --noEmit -p "$1"; fi; }
export -f tsc
sha=$(git rev-parse --short=9 HEAD)
out=$OUT/runs/$sha; mkdir -p "$out"; : > "$out/summary.txt"
start_all=$(date +%s)
echo "ci-local $sha ($wt) started $(date -u +%FT%TZ)" | tee "$out/meta.txt"

note() { echo "$1" | tee -a "$out/summary.txt"; }
step() { # step <name> <command...>
  local name=$1; shift; local t0=$(date +%s)
  ( "$@" ) > "$out/$name.log" 2>&1; local rc=$?
  local status=PASS; [ $rc -ne 0 ] && status=FAIL
  note "$status $name rc=$rc $(( $(date +%s) - t0 ))s"
}
tstep() { # tstep <name> <command...>   (bun test commands; junit + failure list)
  local name=$1; shift; local t0=$(date +%s)
  ( "$@" --reporter=junit --reporter-outfile="$out/$name.xml" ) > "$out/$name.log" 2>&1; local rc=$?
  local counts; counts=$(bun "$CI/junit-failures.ts" "$out/$name.xml" "$out/$name.log" "$out/$name")
  local status=PASS; [ $rc -ne 0 ] && status=FAIL
  note "$status $name rc=$rc $counts $(( $(date +%s) - t0 ))s"
}

export AM_WEBSITE_FIXTURE_ROOT=$wt
step typecheck-core tsc tsconfig.json
step typecheck-repo bash -c 'bun eval/trident/prepare.ts && tsc tsconfig.repo.json'
step lint bun run lint:biome
step browser-families bun run check:browser-families
step build bun run build
step website-fixture bun scripts/site/prepare-website-fixture.ts --reuse-lazy
step package bash -c 'd=$(mktemp -d); trap "rm -rf $d" EXIT; bun run scripts/ci/verify-publish-package.ts --pack-destination "$d"'
tstep unit bun run test -- --parallel=$PAR
tstep unit-basalt bun run test:basalt:graph-kit -- --parallel=$PAR
step website-check bun run website:check
step browser-lazy bun run check:browser-lazy
step browser-sync bun run check:browser-sync
step audit-ugly "$CI/audit-sharded.sh" 4
step dependency-audit bun run audit:dependencies
step agent-doc-artifacts bun run scripts/generate-agent-doc-artifacts.ts --check
(cd e2e && tstep cli bun test cli-smoke.e2e.test.ts cli.e2e.test.ts fresh-checkout.e2e.test.ts single-binary.e2e.test.ts --timeout 180000)
(cd e2e && tstep e2e-dist env AM_CI_ARTIFACTS=1 bun test dist-artifact.e2e.test.ts --timeout 400000)
step mcp-conformance bun run eval:mcp-conformance
# browser-e2e: the files of e2e/browser-contract-files.ts, one process each, not stopping
# at the first failure. Needs the build and website-fixture steps above. Every row is a
# tstep, so diff.sh compares its failures by test name.
# The repo's Playwright may pin another Chromium than the machine has: map the pinned
# revision's directories to the installed ones. PW_INSTALLED overrides where those are.
# Firefox and WebKit rows fail where those browsers are not installed.
browser_e2e() {
  local have=${PW_INSTALLED:-${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}} map=$out/pw-browsers kind dir want f name
  mkdir -p "$map"
  for kind in chromium chromium-headless-shell; do
    dir=${kind//-/_}
    want=$(node -p "require('./node_modules/playwright-core/browsers.json').browsers.find(b => b.name === '$kind').revision")
    [ -d "$have/$dir-$want" ] && ln -sfn "$have/$dir-$want" "$map/$dir-$want" && continue
    ln -sfn "$(ls -d "$have/$dir"-[0-9]* | sort -V | tail -1)" "$map/$dir-$want"
  done
  # browser.test.ts builds editor.html only when it is missing: a stale one tests old code.
  rm -f editor.html
  for f in $(bun -e "import {BROWSER_CONTRACT_FILES as c} from './e2e/browser-contract-files.ts'; console.log(c.map(x => x.file).join('\n'))"); do
    name=$(basename "$f" .test.ts); name=e2e-${name%.e2e}
    # AM_BROWSER_TESTS=1 opts in the src/__tests__ files; the e2e files ignore it.
    (cd e2e && tstep "$name" env AM_BROWSER_TESTS=1 PLAYWRIGHT_BROWSERS_PATH="$map" bun test "$f" --timeout 600000)
  done
}
if [ "${CI_BROWSER_E2E:-1}" = 1 ]; then browser_e2e; else note "SKIP browser-e2e (CI_BROWSER_E2E=0)"; fi
if [ "$(git rev-parse HEAD)" = "$(git rev-parse "$base^{commit}")" ]; then
  note "SKIP layout-gate (HEAD is the base)"
else
  step layout-gate bun run layout:gate --base "$base" --balanced --generated-count 64 --rounds 1 --reps 1 --json "$out/layout-gate.json"
fi
step tracked-tree bash -c 'git status --porcelain --untracked-files=no | tee /dev/stderr | (! grep -q .)'

total=$(( $(date +%s) - start_all ))
note "TOTAL $(grep -c '^PASS' "$out/summary.txt") pass, $(grep -c '^FAIL' "$out/summary.txt") fail, ${total}s"
# Exit non-zero when any step failed, so a caller can trust the exit code as well as summary.txt.
! grep -q '^FAIL' "$out/summary.txt"
