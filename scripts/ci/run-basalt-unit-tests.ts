// The Basalt run of the unit suites on the graph-kit files (CI job
// unit-basalt): `bun run test:basalt:graph-kit [-- bun test options]`.
//
// AM_TEST_BACKEND=basalt sets the graph-kit switch to 'kit'
// (src/__tests__/basalt-backend.preload.ts). The files are the unit files that
// render a source of a family Basalt serves today (the graph kit: Flowchart,
// State, Swimlane, Class, ER, Architecture, C4, Agentflow, Use Case, Block)
// through a public entry. Flowchart and State take Basalt in the default unit
// job too since their cutover; the rest of the suite does not reach Basalt.
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { assertWebsiteFixture, prepareWebsiteFixture } from '../site/prepare-website-fixture.ts'
import { unitTestFiles } from './unit-test-files.ts'

const root = resolve(import.meta.dir, '../..')
const args = process.argv.slice(2)
if (args[0] === '--') args.shift()

const RENDERS = /\b(?:renderMermaid(?:SVG|PNG|ASCII)?(?:WithReceipt)?(?:Async)?|layoutMermaid(?:WithReceipt)?|renderResolvedScene|verifyMermaid|renderAndVerifyMermaid)\b/
const GRAPH_KIT_SOURCE = /\b(?:flowchart|graph (?:TD|TB|BT|LR|RL)|stateDiagram(?:-v2)?|swimlane|classDiagram|erDiagram|architecture-beta|C4(?:Context|Container|Component|Dynamic|Deployment)|agentflow|usecase|block-beta)\b/
const files = unitTestFiles().filter(file => {
  const text = readFileSync(resolve(root, file), 'utf8')
  return RENDERS.test(text) && GRAPH_KIT_SOURCE.test(text)
})

if (process.env.AM_WEBSITE_FIXTURE_ROOT === root) assertWebsiteFixture(root)
else prepareWebsiteFixture(root)

const child = Bun.spawn([process.execPath, 'test', '--timeout', '30000', ...files, ...args], {
  cwd: root,
  env: { ...process.env, AM_TEST_BACKEND: 'basalt', AM_WEBSITE_FIXTURE_ROOT: root },
  stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
})
process.exit(await child.exited)
