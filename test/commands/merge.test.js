// @ts-check

import assert from 'node:assert'
import { afterEach, mock, test } from 'bun:test'
import * as exec from '../../src/core/exec.js'

/** @type {string[]} */
let calls = []
/** @type {((command: string) => any) | null} */
let fake = null
const real$ = exec.$

// mock.module leaks into other test files and rewrites `exec` itself, hence the captured real$ passthrough
mock.module('../../src/core/exec.js', () => ({
  ...exec,
  $: (/** @type {any} */ command, /** @type {any} */ options) => {
    if (!fake) return real$(command, options)
    const line = Array.isArray(command) ? command.join(' ') : command
    calls.push(line)
    return Promise.resolve(fake(line))
  }
}))

const { default: mergeCommand, merge } = await import('../../src/commands/merge/index.js')

afterEach(() => {
  fake = null
  calls = []
})

/** @param {(command: string) => boolean} succeeds */
const mergeResult = (succeeds) => (/** @type {string} */ command) => ({ exitCode: succeeds(command) ? 0 : 1, stdout: '', stderr: '' })

test('should try the normal merge first and never the admin merge without --admin', async () => {
  fake = mergeResult(command => command.includes('--auto'))
  assert.equal(await merge({ admin: false }), 'pending')
  assert.ok(calls.every(command => !command.includes('--admin')))
  assert.equal(calls.length, 2)
  assert.ok(!calls[0].includes('--auto'), 'the normal merge comes before the auto merge')
})

test('should try the admin merge first with --admin', async () => {
  fake = mergeResult(() => true)
  assert.equal(await merge({ admin: true }), 'done')
  assert.equal(calls.length, 1)
  assert.ok(calls[0].includes('--admin'))
})

test('should refuse to merge when local HEAD differs from the pull request head', async () => {
  fake = (command) => command.includes('headRefOid') ? { url: 'u', headRefOid: 'aaa' } : command === 'git rev-parse HEAD' ? 'bbb' : 'x'
  await assert.rejects(mergeCommand.action({ confirm: true, admin: false, wait: false, approve: false }), /push \(or pull\) first/)
  assert.ok(calls.every(command => !command.startsWith('gh pr merge')))
})
