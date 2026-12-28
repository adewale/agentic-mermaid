# Node real-usage benchmark rerun, 27 December 13:44 to 18:48 UTC

As the first Node run. `extra-*.json.gz` hold lanes the repository harness does not have: the library step reading both receipts, the preview tool, and Code Mode local and hosted. A local script timed them warm and in-process, so they exclude transport and fresh-isolate cost; Code Mode used every third sequence.

## Revisions

- A: `basalt-backend` e0e69a34ad2f62c29612c61093aedd85a27accb6, twinned
- B: `basalt/agent-step` 76dc45064987e76db3203ebc1a1f288fbc855c8b
- Main 78dc5748747a2edad6675e96896144525a37ed7a
- Previous head 88e1ab80de1be8a9ac16025f27ad11924ba601e9
- Peers: Mermaid 13.0.0, Pele 1.13.0, Beautiful Mermaid 1.1.3, Zombie Mermaid 5.17.0
- Harness: `basalt/usage` 605ac41f7 with a local change, not published, that adds B and the previous head as arms

## Files

- `report.txt`: the report as sent to the integrator.
- `harness-report-edit-loop.md`: the harness's own report.
- `harness-report-mcp-docs-oneshot.md`: the harness's own report.
- `raw/`: the measurements, gzipped JSON.
