#!/usr/bin/env bash
# audit:ugly in N sequential shards (unsharded it exceeds the shared memory cgroup: >9.5 GB RSS).
# Prints each shard's exit code and peak RSS; exits non-zero if any shard fails.
n=${1:-4}; rc=0
for i in $(seq 1 $n); do
  bun run eval/ugly-detector/audit.ts --shard $i/$n & pid=$!; peak=0
  while kill -0 $pid 2>/dev/null; do r=$(ps -o rss= -p $pid 2>/dev/null); [ "${r:-0}" -gt $peak ] && peak=$r; sleep 3; done
  wait $pid; s=$?; echo "== shard $i/$n rc=$s peak-rss=$((peak/1024))MB"; [ $s -ne 0 ] && rc=1
done
exit $rc
