# Settings swatch screenshots

Evidence for the settings-swatch follow-up to adewale/agentic-mermaid#622.
This branch is never merged; it only hosts these images at a fixed commit.

- `*-before.png`: editor built from cbe6351b648bab5b0959937bc3aa786eeb47d6f0 (PR #622 head)
- `*-after.png`: editor built from d8b7b751dc53fd558f809071a95ad95e71606a5d

Each pair is the same scripted session (Blueprint style, Default palette,
1280x760 viewport at 2x, light scheme), cropped to the settings panel:

- `a-render-error`: source edited to `flowchart TD\n  A --> B[` so the render throws
- `b-clear-pending`: Background overridden to #f44336, rendered, then Clear;
  captured while Playwright's fake clock holds the 200 ms render debounce
- `c-picker-open`: Background colour picker opened with no override set

Regenerate from a checkout of either commit:

    bun run website
    bun run pr-swatches/capture.ts <out-dir> <label>
