// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { parsePullRequestId } from '../../../src/commands/pr/target.js'

test('should parse a pull request id', () => {
  assert.equal(parsePullRequestId('6411'), 6411)
  assert.equal(parsePullRequestId(6411), 6411)
})

test('should parse a pull request id with surrounding spaces or a leading #', () => {
  assert.equal(parsePullRequestId(' 6411 '), 6411)
  assert.equal(parsePullRequestId('#6411'), 6411)
})

test('should reject anything that is not a positive integer', () => {
  assert.equal(parsePullRequestId('abc'), null)
  assert.equal(parsePullRequestId('64.11'), null)
  assert.equal(parsePullRequestId('-1'), null)
  assert.equal(parsePullRequestId('0'), null)
  assert.equal(parsePullRequestId(''), null)
  assert.equal(parsePullRequestId(undefined), null)
})
