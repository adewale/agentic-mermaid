# Trident correctness collection, 28 December 22:11 to 22:48 UTC

Completions, Drawing Correctness and Fidelity from Trident `dbf2015f0523686928b0a1823314511774083748`. The Fidelity re-total is unofficial: Trident itself blocks every test for these archives, because their parser views are not reviewed.

## Revisions

- `basalt-backend` abcce41a731dd8c15effeb6f2258ae9fb240ba6e, two collections (`basalt-a`, `basalt-b`)
- Main 78dc5748747a2edad6675e96896144525a37ed7a, two collections (`main-a`, `main-b`)
- 7f4f9afa2, Fidelity only (`earlier`); its completions and drawings are in `2026-12-27-trident-collection`

## Files

- `report.txt`: the report as sent to the integrator.
- `completions-by-family.txt`, `drawing-by-family.txt`, `fidelity-by-family.txt`: counts per family. The Fidelity table is the unofficial re-total.
- `run.log`: step start and end times with load averages.
- `raw/`: Trident's results, gzipped JSON, with local paths shortened to `<local>/`. `fid-*` are the official results, `fidelity-unofficial-*` the re-total.
