// @ts-check

import assert from 'node:assert/strict'
import { stripVTControlCharacters } from 'node:util'
import { afterEach, mock, spyOn, test } from 'bun:test'
import { error, info, success, trace } from '../../src/core/log.js'

afterEach(() => {
  mock.restore()
  process.exitCode = 0
})

test('the next lines of a message start under the first one, and a trailing newline is dropped', () => {
  const printed = spyOn(console, 'error').mockImplementation(() => {})

  error('Could not push\nstale info\n')

  assert.equal(stripVTControlCharacters(printed.mock.calls[0][0]), '✖ Could not push\n  stale info')
  assert.equal(process.exitCode, 1)
})

test('messages stay out of stdout', () => {
  const stdout = spyOn(console, 'log').mockImplementation(() => {})
  const stderr = spyOn(console, 'error').mockImplementation(() => {})

  info('Pushing')
  success('Pushed')
  trace('git push')

  assert.equal(stderr.mock.calls.length, 3)
  assert.equal(stdout.mock.calls.length, 0)
})
