import { preflightCli } from './preflight.ts'
import { flagValue } from './args.ts'
import { CLI_DEADLINE_CHILD_ENV, runCliWithDeadline } from './deadline.ts'

/** Route the package-name binary's registry command to the existing MCP CLI. */
export async function runAmCli(argv: string[]): Promise<number> {
  if (argv[0] === 'mcp') {
    const { runMcpCli } = await import('../mcp/mcp-cli.ts')
    return runMcpCli(argv.slice(1))
  }
  // A reader that closes early (`| head`) ends the output, not the command:
  // the command still reports its own exit code instead of an unhandled
  // EPIPE crash with status 1.
  process.stdout.on('error', ignoreClosedReader)
  const prepared = preflightCli(argv)
  if ('exitCode' in prepared) return prepared.exitCode
  // Layout cannot be interrupted in-process: a command with a deadline runs
  // in a child this process terminates when the deadline passes.
  if (prepared.deadlineMs !== undefined && !process.env[CLI_DEADLINE_CHILD_ENV]) {
    return runCliWithDeadline(argv, prepared.args.command, prepared.deadlineMs, prepared.json, undefined, flagValue(prepared.args, 'output'))
  }
  const { runPreparedCli } = await import('./index.ts')
  return runPreparedCli(prepared)
}

function ignoreClosedReader(error: NodeJS.ErrnoException): void {
  if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') throw error
}
