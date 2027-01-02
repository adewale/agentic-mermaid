// `--output` publication for render, watch, PNG and preview.
//
// A destination is replaced whole or not at all: the artifact is written to a
// uniquely named sibling, flushed, and renamed over the destination, so a
// failed write (a full disk, a file-size limit) leaves an existing file as it
// was and two writers racing for one path each leave a complete file (the last
// rename wins). The replacement is a new file carrying the old one's owner,
// group and mode; extended attributes and ACLs are not carried. A rename would
// change what the path is, so the file is written in place instead when it is
// not a plain file this process may write and that alone names it (a device, a
// pipe, a hard-linked file), when the replacement cannot take its owner or
// group, and when the directory cannot hold the sibling or the file cannot be
// renamed over (a writable file in a read-only directory, a bind-mounted
// file). A symlink is followed, so it keeps pointing at the new output.

import { accessSync, closeSync, constants, fchmodSync, fchownSync, fstatSync, fsyncSync, lstatSync, openSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, writeSync, type Stats } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'

/** The output file could not be written. The cause is the caller's
 * environment (a missing directory, permissions, a full disk), not the
 * diagram or the renderer, so the CLI reports it with its path and the
 * system's reason instead of as an internal error. */
export class CliOutputError extends Error {
  readonly path: string
  readonly reason: string
  constructor(path: string, cause: unknown) {
    const reason = (cause as NodeJS.ErrnoException | undefined)?.code ?? 'EIO'
    // "ENOSPC: no space left on device, write" → "no space left on device":
    // the system call and the temporary sibling's name are not the caller's.
    const detail = cause instanceof Error ? cause.message.replace(/^[A-Z0-9]+: /, '').replace(/, [a-z0-9]+(?: '.*)?$/s, '') : String(cause)
    super(`cannot write output file ${path}: ${reason} (${detail})`)
    this.path = path
    this.reason = reason
  }
}

/** Errors that say the sibling-and-rename route is closed while writing the
 * file itself may still work. */
const IN_PLACE_FALLBACK_CODES = new Set(['EACCES', 'EPERM', 'EROFS', 'EBUSY', 'EXDEV'])

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

/** Write `data` to `path` as the CLI's --output artifact. A name for this
 * process's stdout (/dev/stdout) writes to the stream: under the deadline
 * supervisor stdout is a socket, which cannot be opened by name. Throws
 * CliOutputError when the file cannot be written. */
export function writeOutputFile(path: string, data: string | Uint8Array, hold: OutputSignalHold = 'process'): void {
  let target: Stats | undefined, stdout: Stats | undefined
  try { target = statSync(path); stdout = fstatSync(1) } catch { /* a new file or no stdout */ }
  if (target && stdout?.isSocket() && target.dev === stdout.dev && target.ino === stdout.ino) {
    process.stdout.write(data)
    return
  }
  try {
    publish(path, data, hold)
  } catch (error) {
    throw error instanceof CliOutputError ? error : new CliOutputError(path, error)
  }
}

function publish(path: string, data: string | Uint8Array, hold: OutputSignalHold): void {
  let destination = path
  let existing: Stats | undefined
  try {
    existing = lstatSync(path)
    if (existing.isSymbolicLink()) {
      destination = realpathSync(path)
      existing = lstatSync(destination)
    }
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') return writeInPlace(path, data)
    if (existing?.isSymbolicLink()) return writeInPlace(path, data) // a dangling link: create its target
    existing = undefined
  }
  if (existing && !replaceableByRename(destination, existing)) return writeInPlace(path, data)
  const release = holdStopSignals(hold)
  try {
    publishBySibling(path, destination, existing, data)
  } finally {
    release()
  }
}

/** Signals that ask the CLI to stop. Their default action would end the
 * process between creating the sibling and renaming it, leaving the sibling
 * beside the destination. Once a sibling is made one is held: the
 * publication finishes (the new file renamed into place, or the sibling
 * removed and the old file kept). A single-shot command then runs to its end
 * (a few writes to stdout), so its report says what became of the file, and
 * is then ended by the signal, so a shell loop around it stops. `--watch`
 * releases the signal as soon as the publication has finished. SIGKILL
 * cannot be held; it can leave a hidden `.am-<pid>-<hex>.tmp`
 * (removeAbandonedSiblings). */
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/** The signal the deadline supervisor stops its child with. It is not a
 * caller's stop: a child in layout ends by it at once, and a child that
 * holds it through its write finishes and exits as it would have, so the
 * supervisor reports the write. */
export const DEADLINE_STOP_SIGNAL = 'SIGUSR2'

/** How long a held stop signal waits: the publication, or the process. */
export type OutputSignalHold = 'publication' | 'process'

let heldUntilExit = false

/** Hold stop signals until the command has finished and its output has
 * drained, then end by the first one held. `beforeExit` comes once the event
 * loop is empty, which can be before a signal that arrived during the
 * synchronous command is dispatched; a turn later it has been. */
function holdUntilExit(): void {
  if (heldUntilExit) return
  heldUntilExit = true
  // The deadline's signal is held and dropped; a stop signal that comes
  // after it still ends the process.
  let received: NodeJS.Signals | undefined
  const held = (signal: NodeJS.Signals) => { if (signal !== DEADLINE_STOP_SIGNAL) received ??= signal }
  const signals = [...STOP_SIGNALS, DEADLINE_STOP_SIGNAL] as const
  for (const signal of signals) process.on(signal, held)
  process.once('beforeExit', () => setImmediate(() => {
    for (const signal of signals) process.off(signal, held)
    if (received && process.listenerCount(received) === 0) process.kill(process.pid, received)
  }))
}

function holdStopSignals(hold: OutputSignalHold): () => void {
  if (hold === 'process') {
    holdUntilExit()
    return () => {}
  }
  let received: NodeJS.Signals | undefined
  const held = (signal: NodeJS.Signals) => { received ??= signal }
  for (const signal of STOP_SIGNALS) process.on(signal, held)
  // A signal that arrived during the synchronous publication is dispatched
  // on the event loop's next turn, and removing the listener before that
  // loses it; release after it. Another listener already saw the signal;
  // otherwise it is raised again for its default action.
  return () => setImmediate(() => {
    for (const signal of STOP_SIGNALS) process.off(signal, held)
    if (received && process.listenerCount(received) === 0) process.kill(process.pid, received)
  })
}

const SIBLING = /^\.am-(\d+)-[\da-f]{12}\.tmp$/

/** The directory a publication to `path` makes its sibling in. */
function publicationDirectory(path: string): string {
  try {
    if (lstatSync(path).isSymbolicLink()) return dirname(realpathSync(path))
  } catch { /* a new or dangling path: its own directory */ }
  return dirname(path)
}

/** Remove the siblings that writer `pid`, killed before it could finish, left
 * for an output at `path`. Only that process's siblings are touched. */
export function removeAbandonedSiblings(path: string, pid: number): void {
  const directory = publicationDirectory(path)
  try {
    for (const name of readdirSync(directory)) if (SIBLING.exec(name)?.[1] === String(pid)) rmSync(join(directory, name), { force: true })
  } catch { /* nothing to remove */ }
}

function publishBySibling(path: string, destination: string, existing: Stats | undefined, data: string | Uint8Array): void {
  // The sibling's name does not grow with the destination's, so any name
  // the directory accepts can be published.
  const temporary = join(dirname(destination), `.am-${process.pid}-${randomBytes(6).toString('hex')}.tmp`)
  let fd: number
  try {
    fd = openSync(temporary, 'wx', existing ? existing.mode & 0o7777 : 0o666)
  } catch (error) {
    if (existing && IN_PLACE_FALLBACK_CODES.has(errorCode(error) ?? '')) return writeInPlace(path, data)
    throw new CliOutputError(path, error)
  }
  try {
    try {
      // The replacement carries the file's owner, group and mode (chown
      // first: it may clear set-id bits). A caller that cannot give it that
      // owner or group (EPERM; EINVAL for an owner a user namespace does not
      // map; a file system without owners) writes the file in place instead.
      // Extended attributes and ACLs are not carried; the CLI reference says
      // so.
      if (existing && process.platform !== 'win32') {
        try {
          fchownSync(fd, existing.uid, existing.gid)
        } catch {
          closeSync(fd)
          fd = -1
          rmSync(temporary, { force: true })
          return writeInPlace(path, data)
        }
      }
      const bytes = typeof data === 'string' ? Buffer.from(data) : data
      for (let offset = 0; offset < bytes.length;) offset += writeSync(fd, bytes, offset, bytes.length - offset)
      // The requested mode, not the one the umask left.
      if (existing) fchmodSync(fd, existing.mode & 0o7777)
      fsyncSync(fd)
    } finally {
      if (fd !== -1) closeSync(fd)
    }
  } catch (error) {
    if (error instanceof CliOutputError) throw error
    rmSync(temporary, { force: true })
    throw new CliOutputError(path, error)
  }
  try {
    renameSync(temporary, destination)
  } catch (error) {
    rmSync(temporary, { force: true })
    if (existing && IN_PLACE_FALLBACK_CODES.has(errorCode(error) ?? '')) return writeInPlace(path, data)
    throw new CliOutputError(path, error)
  }
}

/** A rename keeps what the path means only for a plain file this process may
 * write and that alone names it; its owner and group are checked when the
 * replacement takes them. */
function replaceableByRename(path: string, existing: Stats): boolean {
  if (!existing.isFile() || existing.nlink > 1) return false
  try {
    accessSync(path, constants.W_OK)
  } catch {
    return false // writing in place reports the refusal, as before
  }
  return true
}

function writeInPlace(path: string, data: string | Uint8Array): void {
  try {
    writeFileSync(path, data)
  } catch (error) {
    throw new CliOutputError(path, error)
  }
}
