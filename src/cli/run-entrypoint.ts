import { preflightCli } from './preflight.ts'
import { CLI_DEADLINE_CHILD_ENV, isInterruptible, runCliWithDeadline, runWithDeadline } from './deadline.ts'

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
  const { runPreparedCli } = await import('./index.ts')
  return inProcess ? runWithDeadline(() => runPreparedCli(prepared), args.command, limit, json, startedAt) : runPreparedCli(prepared)
}
