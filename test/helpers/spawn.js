// @ts-check

import { basename } from 'node:path'
import { spyOn } from 'bun:test'

/**
 * Replaces the processes theo starts: `respond` gets `[tool, ...args]` and returns the outcome, a
 * string being the stdout of a success and undefined running the process for real.
 * `mock.restore()` undoes it.
 * @param {(command: string[]) => string | undefined | { exitCode: number, stderr?: string }} respond
 */
export function fakeSpawn(respond) {
  /** @type {string[][]} */
  const calls = []

  const spawn = Bun.spawn

  spyOn(Bun, 'spawn').mockImplementation(
    /** @type {any} */ (
      (/** @type {string[]} */ [file, ...args], /** @type {any} */ options) => {
        const command = [basename(file).replace(/\.\w+$/, ''), ...args]
        calls.push(command)
        const response = respond(command)
        if (response === undefined) return spawn([file, ...args], options)
        const {
          exitCode,
          stdout,
          stderr = ''
        } = typeof response === 'string' ? { exitCode: 0, stdout: response } : { stdout: '', ...response }
        return {
          exited: Promise.resolve(exitCode),
          stdout: new Response(stdout).body,
          stderr: new Response(stderr).body
        }
      }
    )
  )

  return { calls }
}
