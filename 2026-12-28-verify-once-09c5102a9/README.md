# Verify draws once, 28 December 13:55 to 16:05 UTC

The same three steps and diagrams as the slowdown run, before and after the fix. `fix-*` is 09c5102a9 against c47401cd8 (`hoff` and `boff` are those two with verify keeping switched off by a local patch, `old` is 77702c72f), `merged-*` the merged head, `counts-*` the untimed calls per diagram.

## Revisions

- Head: `basalt/verify-once` 09c5102a95c72a7bdac00ce0b19dfb72d69d4bb3, twinned
- Base: c47401cd8ec5355d0ed2812f9f8b26d0e9f1a889, twinned
- Merged head: `basalt-backend` a9146058d5069167e9f9cb703916b0b3e3298ce4 against d1fb6951199d79ca972c85118447f412d92506f3, twinned
- Reference 77702c72ff7ef82aa1198d207af5c1cf3782f188, twinned
- Main 78dc5748747a2edad6675e96896144525a37ed7a, twinned, receipts only

## Files

- `report.txt`: the report as sent to the integrator.
- `fix.log`: step start and end times with load averages.
- `merged.log`: step start and end times with load averages.
- `raw/`: the measurements, gzipped JSON.
