// @ts-check

import chalk from 'chalk'
import { UserError } from './errors.js'
import { trace } from './log.js'

const { gray } = chalk

/**
 * @typedef {Object} ExecOptions
 * @property {'spinner' | 'line' | 'none'} [log] - how the command shows up on the terminal (default: spinner)
 * @property {'pipe' | 'inherit'} [stdio] - `inherit` hands the terminal to the command (default: pipe)
 * @property {string} [cwd]
 *
 * @typedef {{ exitCode: number, success: boolean, stdout: string, stderr: string }} ExecResult
 */

/** Exit code of a command whose executable does not exist, as in a shell. */
export const NOT_FOUND = 127

const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
const windows1252Decoder = new TextDecoder('windows-1252')

/**
 * Runs `[file, ...args]` without a shell. A failure is part of the result, a missing executable included.
 * @param {string[]} command
 * @param {ExecOptions} [options]
 * @returns {Promise<ExecResult>}
 */
export async function run(command, { log = 'spinner', stdio = 'pipe', cwd } = {}) {
  const commandLine = command.join(' ')

  // importar o ora é lento
  const spinner = log === 'spinner' ? (await import('ora')).default({ text: commandLine }) : null
  // outside a terminal it would print the command twice, when it starts and when it ends
  if (spinner?.isEnabled) spinner.start()
  if (log === 'line') trace(commandLine)

  const result = await spawn(command, { stdio, cwd })

  // gray, so that the outcome messages stand out
  if (result.success) spinner?.stopAndPersist({ symbol: gray('✔'), text: gray(commandLine) })
  else spinner?.fail()

  return result
}

/**
 * Same as `run`, for a command that has to succeed.
 * @param {string[]} command
 * @param {ExecOptions & { json?: boolean }} [options] - `json` parses the output
 * @returns {Promise<any>} the stdout
 */
export async function $(command, { json = false, ...options } = {}) {
  const { success, exitCode, stdout, stderr } = await run(command, options)

  if (!success) {
    throw new UserError(
      `Command failed with exit code ${exitCode}: ${command.join(' ')}${stderr ? `\n\n${stderr}` : ''}`
    )
  }

  return json ? JSON.parse(stdout) : stdout
}

/**
 * @param {string[]} command
 * @param {{ stdio: 'pipe' | 'inherit', cwd?: string }} options
 * @returns {Promise<ExecResult>}
 */
async function spawn([file, ...args], { stdio, cwd }) {
  let child
  try {
    // Bun.spawn runs a .cmd shim (az on Windows) by path but does not find it through PATH; Bun.which does
    child = Bun.spawn([Bun.which(file, { PATH: process.env.PATH }) ?? file, ...args], {
      cwd,
      stdin: stdio === 'inherit' ? 'inherit' : 'ignore',
      stdout: stdio,
      stderr: stdio
    })
  } catch (err) {
    return { exitCode: NOT_FOUND, success: false, stdout: '', stderr: String(/** @type {Error} */ (err).message) }
  }

  const [stdout, stderr, exitCode] = await Promise.all([read(child.stdout), read(child.stderr), child.exited])

  return { exitCode, success: exitCode === 0, stdout, stderr }
}

/** @param {ReadableStream | undefined} stream - unset when the terminal was handed to the command */
async function read(stream) {
  return stream ? decode(await new Response(stream).bytes()).trim() : ''
}

/**
 * On Windows az writes windows-1252 whenever its stdout is a pipe. Valid utf-8 is kept as is,
 * anything else falls back to windows-1252.
 * @param {Uint8Array} bytes
 */
function decode(bytes) {
  try {
    return utf8Decoder.decode(bytes)
  } catch {
    return windows1252Decoder.decode(bytes)
  }
}
