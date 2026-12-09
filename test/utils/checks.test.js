// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { isChecksInProgress, isChecksPassed } from '../../src/utils/utils.js'

const check = (name, conclusion) => ({ name, conclusion })

test('should pass when every check is green', () => {
  const pull = { checks: [check('lint', 'success'), check('test', 'skipped')] }

  assert.equal(isChecksPassed(pull), true)
  assert.equal(isChecksInProgress(pull), false)
})

test('should not pass when one check failed', () => {
  const pull = { checks: [check('lint', 'success'), check('test', 'failure')] }

  assert.equal(isChecksPassed(pull), false)
  assert.equal(isChecksInProgress(pull), false)
})

test('should not pass and report progress when one check is still running', () => {
  const pull = { checks: [check('lint', 'success'), check('test', null)] }

  assert.equal(isChecksPassed(pull), false)
  assert.equal(isChecksInProgress(pull), true)
})

test('should count a neutral conclusion as passed', () => {
  const pull = { checks: [check('lint', 'success'), check('coverage', 'neutral')] }

  assert.equal(isChecksPassed(pull), true)
  assert.equal(isChecksInProgress(pull), false)
})

test('should pass when there is no check', () => {
  const pull = { checks: [] }

  assert.equal(isChecksPassed(pull), true)
  assert.equal(isChecksInProgress(pull), false)
})

const withStatus = (state, checks = [check('lint', 'success')]) => ({ checks, commits: { nodes: [{ commit: { status: { state } } }] } })

test('should not pass when a commit status failed', () => {
  assert.equal(isChecksPassed(withStatus('FAILURE')), false)
  assert.equal(isChecksPassed(withStatus('ERROR')), false)
  assert.equal(isChecksInProgress(withStatus('FAILURE')), false)
})

test('should not pass and report progress when a commit status is pending', () => {
  assert.equal(isChecksPassed(withStatus('PENDING')), false)
  assert.equal(isChecksInProgress(withStatus('PENDING')), true)
})

test('should pass when the commit status succeeded', () => {
  assert.equal(isChecksPassed(withStatus('SUCCESS', [])), true)
})

test('should ignore the PR Pattern check', () => {
  const pull = { checks: [check('lint', 'success'), check('PR Pattern', 'failure'), check('PR Pattern', null)] }

  assert.equal(isChecksPassed(pull), true)
  assert.equal(isChecksInProgress(pull), false)
})
