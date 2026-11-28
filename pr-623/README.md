# PR #623 visual evidence

Production-renderer outputs from Bun 1.4.4, regenerated on 2026-11-28 from immutable source revisions with default options at every revision.

- Baseline source (`main`): f49196e7f5d6d2f0970a4a76fe62644ee5e9d004.
- Candidate source (PR head): 552e8178f7f9900b55ac24d319969b5eadf5643c.
- Intermediate PR head, before the Swimlane fix: 22668c193213608cfd0d7471e3a57b34f452e080. Rendered only for the three official Swimlane examples.
- Each fixture source is recorded verbatim in its `.mmd` file and in `receipt.json`.
- No image is resized, cropped, annotated or recoloured. Byte sizes, pixel sizes and SHA-256 digests of every image are in `receipt.json`.

What to inspect:

- `pele-3-grouped-fan-in`: groups A and B sit side by side, and every route enters group C through its top beside the title (15 crossings on `main`, 2 on the head).
- `mermaid-5952-architecture`: the junctions share one line under the server, and each database hangs straight below its junction (3 crossings on `main`, 0 on the head).
- `official-swimlane-6`, `-9` and `-12`: the intermediate head put captions on lane title bands (#6, #9) and added a crossing (#12). The final head draws them as on `main` or better.

Limitation: five diagrams cannot show every gate result. Symmetry and alignment are judged by eye. Crossing counts come from the paired gate and `quality:impact`, not from these images.
