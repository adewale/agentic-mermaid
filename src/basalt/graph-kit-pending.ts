// The graph-kit family whose Basalt layout no entry loads yet: it draws on the
// current pipeline. Tests, gates and timings import this beside
// graph-kit.ts to put it on Basalt. It cuts over by moving its line
// there, and its install into its lazy entry (browser-lazy/families) and the
// preview worker.
import './families/er/install.ts'
