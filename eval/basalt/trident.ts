import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { assertLocalMeasurement, prepareTridentCheckout, type TridentConfiguration } from '../trident/prepare.ts'

const root = resolve(import.meta.dirname, '../..')

/** Install/verify only the Basalt collector. Never replace product dependencies. */
export function prepareBasaltTrident(): string {
  const config = JSON.parse(readFileSync(join(root, 'eval/basalt/trident-config.json'), 'utf8')) as TridentConfiguration
  return prepareTridentCheckout(config, root, process.env.BASALT_TRIDENT_ROOT)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (!args.length || args.length === 1 && args[0] === '--help') {
    console.log('Basalt public-artifact baseline (independently pinned Trident)\n\nbun eval/basalt/trident.ts --prepare-only\nbun eval/basalt/trident.ts COMMAND [options]\n\nCommands: versions, prepare, davebench, davebench:node, davebench:terminal, davebench:aa, drawing:correctness, mermaid:fidelity.\nUse COMMAND --help for its pinned options. BASALT_TRIDENT_ROOT may select an installed clean checkout of the exact collector pin. Product diagnostics retain eval/trident/config.json and their own library links. Measurements remain local-only; --prepare-only is CI-safe.')
  } else if (args.length === 1 && args[0] === '--prepare-only') {
    console.log(prepareBasaltTrident())
  } else {
    const helpOnly = args.length === 2 && args[1] === '--help'
    if (!helpOnly) assertLocalMeasurement()
    const trident = prepareBasaltTrident()
    const result = spawnSync(process.execPath, [join(trident, 'commands.ts'), ...args], { stdio: 'inherit' })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  }
}
