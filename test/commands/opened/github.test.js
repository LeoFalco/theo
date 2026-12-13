// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { checkRuns, isChecksInProgress, isChecksPassed } from '../../../src/commands/opened/github.js'

/**
 * A pull as the GraphQL search returns it.
 * @param {Array<[string, string | null]>} runs - name and conclusion of each check run
 * @param {string} [state] - combined commit status
 */
function pull (runs, state) {
  const contexts = runs.map(([name, conclusion]) => ({ name, conclusion }))
  return { commits: { nodes: [{ commit: { status: state ? { state } : null, statusCheckRollup: { contexts: { nodes: [...contexts, {}] } } } }] } }
}

const passed = (/** @type {any} */ p) => isChecksPassed(p, checkRuns(p))
const inProgress = (/** @type {any} */ p) => isChecksInProgress(p, checkRuns(p))

test('should pass when every check is green, skipped or neutral', () => {
  const p = pull([['lint', 'SUCCESS'], ['test', 'SKIPPED'], ['coverage', 'NEUTRAL']])

  assert.equal(passed(p), true)
  assert.equal(inProgress(p), false)
})

test('should not pass when one check failed', () => {
  const p = pull([['lint', 'SUCCESS'], ['test', 'FAILURE']])

  assert.equal(passed(p), false)
  assert.equal(inProgress(p), false)
})

test('should pass when a rerun of a failed check succeeded', () => {
  assert.equal(passed(pull([['test', 'FAILURE'], ['test', 'SUCCESS']])), true)
})

test('should not pass and report progress when one check is still running', () => {
  const p = pull([['lint', 'SUCCESS'], ['test', null]])

  assert.equal(passed(p), false)
  assert.equal(inProgress(p), true)
})

test('should pass when there is no check', () => {
  assert.equal(passed(pull([])), true)
  assert.equal(inProgress(pull([])), false)
})

test('should follow the combined commit status of external ci', () => {
  assert.equal(passed(pull([['lint', 'SUCCESS']], 'FAILURE')), false)
  assert.equal(passed(pull([['lint', 'SUCCESS']], 'ERROR')), false)
  assert.equal(inProgress(pull([['lint', 'SUCCESS']], 'FAILURE')), false)
  assert.equal(passed(pull([], 'PENDING')), false)
  assert.equal(inProgress(pull([], 'PENDING')), true)
  assert.equal(passed(pull([], 'SUCCESS')), true)
})

test('should ignore the PR Pattern check', () => {
  const p = pull([['lint', 'SUCCESS'], ['PR Pattern', 'FAILURE'], ['PR Pattern', null]])

  assert.equal(passed(p), true)
  assert.equal(inProgress(p), false)
})
