#!/usr/bin/env bash
# Usage: eval/basalt/ci/diff.sh <baseline-sha9> <candidate-sha9>
# Compares two ci-local.sh runs under ${CI_OUT:-/tmp/am-ci-local}: step status,
# new failures and fixed ones. The baseline's failures (lines "<step>\t<test name>")
# are kept in known/<base>.failures there, written from its run on first use.
CI=${CI_OUT:-/tmp/am-ci-local}; mkdir -p "$CI/known"
b=$1; c=$2
# all.failures is this script's own output for a run once used as a candidate; it is not a step.
combined() { for f in "$CI/runs/$1"/*.failures; do s=$(basename "$f" .failures); [ "$s" = all ] && continue; sed "s/^/$s\t/" "$f"; done | sort; }
[ -f "$CI/known/$b.failures" ] || combined "$b" > "$CI/known/$b.failures"
combined "$c" > "$CI/runs/$c/all.failures"
echo "== step status (baseline $b -> candidate $c)"
join -a1 -a2 -e '-' -o 0,1.2,2.2 \
  <(awk '$1!="TOTAL"{print $2, $1}' "$CI/runs/$b/summary.txt" | sort) \
  <(awk '$1!="TOTAL"{print $2, $1}' "$CI/runs/$c/summary.txt" | sort) | awk '{flag=($2!=$3)?"  <== changed":""; print "  "$1": "$2" -> "$3 flag}'
echo "== new failures"
comm -13 "$CI/known/$b.failures" "$CI/runs/$c/all.failures" | while IFS=$'\t' read -r step name; do
  printf '  [%s] %s\n      %s\n' "$step" "$name" "$(grep -F -- "$name	" "$CI/runs/$c/$step.details" | head -1 | cut -f2,3)"
done
echo "== fixed (failing at baseline, passing now)"
comm -23 "$CI/known/$b.failures" "$CI/runs/$c/all.failures" | sed 's/^/  /'
