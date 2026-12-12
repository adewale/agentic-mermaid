# PR #449 owned graph-layout studies (archived)

PR #449 developed an owned graph-layout engine, called "Native" or
`agentic-layered`, as an opt-in alternative to ELK. The owner deferred its
qualification to 0.6.0 on 27 October 2026. Commit `c6fb360c` (17 November 2026,
"Retire Native graph layout and simplify the ELK pipeline") removed it: ELK is
the only graph engine, and `src/layout/backend.ts` rejects the old backend name.

These documents are the design, qualification and measurement records from
that work, moved here from `docs/design/system/` on 5 December 2026. Each keeps
the revisions, numbers and limitations it was written with. They describe a
backend that no longer exists; none of them is current guidance or backlog.
The backlog section that tracked this work is archived in
[`backlog.md`](backlog.md).

Two planning documents joined them on 6 December 2026, moved from
`docs/project/`: [`layered-layout-proposal.md`](layered-layout-proposal.md),
the staged plan for replacing ELK that this backend implemented, and
[`conditional-forest-layout.md`](conditional-forest-layout.md), the opt-in
`indexed-layout` forest experiment, which was removed with it.

Start with [`layout-qualification.md`](layout-qualification.md) for the
implementation and evidence summary, or
[`layout-0.6-qualification.md`](layout-0.6-qualification.md) for the six
acceptance contracts that were never met.
