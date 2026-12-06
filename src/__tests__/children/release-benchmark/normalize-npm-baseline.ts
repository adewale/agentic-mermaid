// argv: the baseline lock as JSON, the install prefix, the runtime source
// directory, and the evidence directory.
import { installNormalizedNpmBaseline, frozenRuntimePolicy, type BaselineLock } from '../../../../eval/benchmark/release-baseline.ts'
const [lock, prefix, source, out] = process.argv.slice(2) as [string, string, string, string]
const acquired = installNormalizedNpmBaseline(JSON.parse(lock) as BaselineLock,
  prefix, frozenRuntimePolicy(source), out, 'baseline')
console.log(JSON.stringify(acquired))
