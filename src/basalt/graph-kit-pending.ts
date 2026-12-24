// The graph-kit families whose Basalt layout no entry loads yet: they draw on
// the current pipeline. Tests, gates and timings import this beside
// graph-kit.ts to put them on Basalt. A family cuts over by moving its line
// there, and its install into its lazy entry (browser-lazy/families) and the
// preview worker.
import './families/block/install.ts'
import './families/er/install.ts'
import './families/swimlane/install.ts'
