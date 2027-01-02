// `--output` publication for render, watch, PNG and preview.
//
// A destination is replaced whole or not at all: the artifact is written to a
// uniquely named sibling, flushed, and renamed over the destination, so a
// failed write (a full disk, a file-size limit) leaves an existing file as it
// was and two writers racing for one path each leave a complete file (the last
// rename wins). A rename would change what the path is, so the file is written
// in place instead when it is not a plain file this process owns and alone
// names (a device, a pipe, a hard-linked or another user's file), and when the
// directory cannot hold the sibling or the file cannot be renamed over (a
// writable file in a read-only directory, a bind-mounted file). A symlink is
// followed, so it keeps pointing at the new output.

import { accessSync, closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, writeSync, type Stats } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'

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
export function writeOutputFile(path: string, data: string | Uint8Array): void {
  let target: Stats | undefined, stdout: Stats | undefined
  try { target = statSync(path); stdout = fstatSync(1) } catch { /* a new file or no stdout */ }
  if (target && stdout?.isSocket() && target.dev === stdout.dev && target.ino === stdout.ino) {
    process.stdout.write(data)
    return
  }
  try {
    publish(path, data)
  } catch (error) {
    throw error instanceof CliOutputError ? error : new CliOutputError(path, error)
  }
}

function publish(path: string, data: string | Uint8Array): void {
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
  const temporary = join(dirname(destination), `.${basename(destination)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)
  let fd: number
  try {
    fd = openSync(temporary, 'wx', existing ? existing.mode & 0o7777 : 0o666)
  } catch (error) {
    if (existing && IN_PLACE_FALLBACK_CODES.has(errorCode(error) ?? '')) return writeInPlace(path, data)
    throw new CliOutputError(path, error)
  }
  try {
    try {
      const bytes = typeof data === 'string' ? Buffer.from(data) : data
      for (let offset = 0; offset < bytes.length;) offset += writeSync(fd, bytes, offset, bytes.length - offset)
      // The requested mode, not the one the umask left.
      if (existing) fchmodSync(fd, existing.mode & 0o7777)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
  } catch (error) {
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
 * write, owns, and alone names. */
function replaceableByRename(path: string, existing: Stats): boolean {
  if (!existing.isFile() || existing.nlink > 1) return false
  if (typeof process.getuid === 'function' && existing.uid !== process.getuid()) return false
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
