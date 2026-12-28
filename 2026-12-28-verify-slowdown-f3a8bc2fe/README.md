# What slowed verify, receipts and Code Mode local, 28 December 08:19 to 10:29 UTC

Three steps (verify alone, both receipts, Code Mode local) over 656 real diagrams on Node and Bun. `sweep-*` is the commit sweep, `confirm-*` the twinned pair, `counts-*` the untimed calls per diagram. In the files `old` is 77702c72f, `new` 1fd0f9af2, `main` Main, and c1 to c6 are 9d6c2b7c9, abaefb765, f3a8bc2fe, df5eebd1b, b583546ec and 56376c43f. `off` is 1fd0f9af2 with verify keeping switched off by a local patch. The CPU profiles are summarised in the report but not included.

## Revisions

- Mover: f3a8bc2fe458e65df19ef874d3150802853827d6, twinned in the confirmation
- Its parent: abaefb76588012e79c73d32875203912c11177ae, twinned in the confirmation
- `basalt-backend` 1fd0f9af2b91f1e1c52c1a06b5ab1cd8907c2be3, twinned
- Base 77702c72ff7ef82aa1198d207af5c1cf3782f188, twinned
- Single arms in the sweep: 9d6c2b7c9a2fdf9bcd9caaa0928c65a09f444cbc, df5eebd1bdd5f22dc500baa642060629066114d8, b583546ec090c601b4650f752116c56405b3f285, 56376c43f41d6f400098df346046919834c088de
- Main 78dc5748747a2edad6675e96896144525a37ed7a, twinned, receipts only

## Files

- `report.txt`: the report as sent to the integrator.
- `sweep.log`: step start and end times with load averages.
- `confirm-and-profiles.log`: step start and end times with load averages.
- `raw/`: the measurements, gzipped JSON.
