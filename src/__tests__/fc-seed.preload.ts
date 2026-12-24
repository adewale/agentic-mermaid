// Determinism policy for the property suites (docs/testing-strategy.md):
// every fast-check suite runs at one pinned seed, so a red CI run is a real,
// reproducible counterexample — never a seed lottery (2026-07 audit: three
// suites flaked on rolled seeds; the policy is now structural, not per-file).
//
//   bun test src/__tests__/                    # pinned default seed
//   AM_FC_SEED=12345 bun test <file>           # reproduce a specific roll
//   AM_FC_SEED=random bun test src/__tests__/  # finder mode: roll fresh seeds
//   AM_FC_NUM_RUNS=300 ...                     # minimum cases per property
//
// Loaded via bunfig.toml [test].preload, so it applies to every current and
// future *.test.ts without per-file wiring. Suites that preserve a seed which
// exposed a real bug use per-call `seed:` options through fcParameters. Those
// pins apply in gates; explicit AM_FC_SEED controls take precedence in finders
// and replay runs. See helpers/fc-parameters.ts.
import fc from 'fast-check'

// AM_TEST_BACKEND selects the graph-kit pipeline (basalt-backend.preload.ts):
// unset, the shipped default (Basalt for Flowchart and State); `basalt`
// (`bun run test:basalt`), Basalt for the whole graph kit; `current`, the
// current pipeline for every family.
const backend = process.env.AM_TEST_BACKEND
if (backend !== undefined && backend !== 'basalt' && backend !== 'current') {
  throw new Error(`AM_TEST_BACKEND must be 'basalt', 'current' or unset, got: ${JSON.stringify(backend)}`)
}

// Built-in Scene cross-checks (src/scene/assertions.ts) run in every unit
// test, and in the processes those tests spawn, so a lowering bug fails here
// rather than only in verify. It must be set before src/ is imported. Basalt's
// Flowchart and State writer lowers no Scene, so they check the Scenes that
// are lowered. The other graph-kit families' Basalt producers decline a
// request whose Scene must be cross-checked, so the whole-kit run turns them
// off and leaves them to the default run.
process.env.AGENTIC_MERMAID_SCENE_ASSERTIONS = backend === 'basalt' ? '0' : '1'
await import('./basalt-backend.preload.ts')

export const DEFAULT_FC_SEED = 20260702

const raw = process.env.AM_FC_SEED
if (raw !== 'random') {
  const seed = raw === undefined ? DEFAULT_FC_SEED : Number(raw)
  if ((raw !== undefined && !/^-?\d+$/.test(raw)) || !Number.isSafeInteger(seed)) {
    throw new Error(`AM_FC_SEED must be an integer or 'random', got: ${JSON.stringify(raw)}`)
  }
  fc.configureGlobal({ ...fc.readConfigureGlobal(), seed })
}

const rawRuns = process.env.AM_FC_NUM_RUNS
if (rawRuns !== undefined) {
  const numRuns = Number(rawRuns)
  if (!/^\d+$/.test(rawRuns) || !Number.isSafeInteger(numRuns) || numRuns < 1) {
    throw new Error(`AM_FC_NUM_RUNS must be a positive integer, got: ${JSON.stringify(rawRuns)}`)
  }
  fc.configureGlobal({ ...fc.readConfigureGlobal(), numRuns })
}

// AM_CERTIFICATE_RERENDERS=fail: a test that reads a receipt's certificate
// after a render that did not ask for it, so that the render is drawn again
// (plan decision 45), fails. Our own consumers ask up front; a test of the
// lazy read itself observes it in its own withPerformanceObserver scope,
// which this observer does not see. Diagnostic: unset, nothing is installed.
// A child process that imports this preload outside the test runner inherits
// the variable but has no test to fail, so it installs nothing either.
const rerenders = process.env.AM_CERTIFICATE_RERENDERS
if (rerenders !== undefined) {
  if (rerenders !== 'fail') throw new Error(`AM_CERTIFICATE_RERENDERS must be 'fail' or unset, got: ${JSON.stringify(rerenders)}`)
  const { afterEach } = await import('bun:test')
  let drawnAgain = 0
  let underRunner = true
  try {
    afterEach(() => {
      const count = drawnAgain
      drawnAgain = 0
      if (count) throw new Error(`${count} render(s) drawn again to answer a late certificate read; ask up front (withCertificationAsked, certify: true, --certificates)`)
    })
  } catch {
    underRunner = false
  }
  if (underRunner) {
    Object.defineProperty(globalThis, Symbol.for('agentic-mermaid.performance-observer.v1'), {
      value: (event: { kind: string; owner: string; units?: number }) => { if (event.kind === 'work' && event.owner === 'certificate-rerender') drawnAgain += event.units ?? 0 },
      writable: true, configurable: true,
    })
  }
}
