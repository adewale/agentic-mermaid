import { preflightCli, type PreparedCli } from './preflight.ts'
import { CLI_DEADLINE_CHILD_ENV, isInterruptible, runCliWithDeadline, runWithDeadline } from './deadline.ts'

/** Whether a run only draws SVG in the default look. A sketch look has its own
 * backends, which --style and --options can select. */
function drawsPlainSvg({ args: { command, flags } }: PreparedCli): boolean {
  return command === 'render' && (flags.format === undefined || flags.format === 'svg') && flags.style === undefined && flags.options === undefined
}

/** Route the package-name binary's registry command to the existing MCP CLI. */
export async function runAmCli(argv: string[]): Promise<number> {
  const startedAt = performance.now()
  if (argv[0] === 'mcp') {
    const { runMcpCli } = await import('../mcp/mcp-cli.ts')
    return runMcpCli(argv.slice(1))
  }
  const prepared = preflightCli(argv)
  if ('exitCode' in prepared) return prepared.exitCode
  // A process started to supervise the command is the deadline's cost on every
  // run, so one starts only where the runtime cannot interrupt the command.
  const { args, deadlineMs, json } = prepared, supervised = process.env[CLI_DEADLINE_CHILD_ENV] !== undefined
  const limit = supervised ? undefined : deadlineMs, inProcess = limit !== undefined && isInterruptible(args)
  if (limit !== undefined && !inProcess) return runCliWithDeadline(argv, args.command, limit, json)
  const timed = <T>(run: () => T): T | number => inProcess ? runWithDeadline(run, args.command, limit, json, startedAt) : run()
  // An SVG needs no terminal, raster, editing or verification code, a fifth
  // of what the library loads.
  if (drawsPlainSvg(prepared)) {
    const { runRenderCommand } = await import('./render-svg.ts')
    return timed(() => runRenderCommand(prepared))
  }
  const { runPreparedCli } = await import('./index.ts')
  return timed(() => runPreparedCli(prepared))
}
