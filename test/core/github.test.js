// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { summarizeChecks } from '../../src/core/github.js'

/** @typedef {import('../../src/core/github.js').Check} Check */
const summarize = (/** @type {Check[]} */ nodes) =>
  summarizeChecks({ commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes } } } }] } })
const status = (/** @type {Check[]} */ checks) => summarize(checks).status
const run = (
  /** @type {string} */ name,
  /** @type {string | null} */ conclusion,
  { workflow = 1, event = 'pull_request', id = 1 } = {}
) => ({ name, conclusion, checkSuite: { workflowRun: { databaseId: id, event, workflow: { databaseId: workflow } } } })

test('green, skipped and neutral checks approve', () => {
  assert.equal(
    status([
      run('lint', 'SUCCESS'),
      run('test', 'SKIPPED'),
      run('coverage', 'NEUTRAL'),
      { context: 'ci/legacy', state: 'SUCCESS' }
    ]),
    'approved'
  )
  assert.equal(status([]), 'none')
  assert.equal(summarizeChecks({ commits: { nodes: [{ commit: { statusCheckRollup: null } }] } }).status, 'none')
})

test('a failure rejects, even while another check runs', () => {
  assert.equal(status([run('lint', 'FAILURE'), run('test', null)]), 'rejected')
  assert.equal(status([run('lint', 'TIMED_OUT')]), 'rejected')
  assert.equal(status([run('lint', 'SUCCESS'), { context: 'ci/legacy', state: 'ERROR' }]), 'rejected')
})

test('a check without a conclusion is running', () => {
  assert.equal(status([run('lint', 'SUCCESS'), run('test', null)]), 'running')
  assert.equal(status([{ context: 'ci/legacy', state: 'PENDING' }]), 'running')
})

test('only the latest run of a workflow counts, whatever the order', () => {
  const latest = { id: 2 }
  assert.deepEqual(summarize([run('test', 'FAILURE'), run('test', 'SUCCESS', latest)]), {
    status: 'approved',
    failed: []
  })
  assert.equal(status([run('test', null, latest), run('test', 'FAILURE')]), 'running')
  assert.equal(status([run('test', 'FAILURE', latest), run('test', 'SUCCESS')]), 'rejected')
})

test('the PR Pattern check does not count', () => {
  assert.equal(status([run('lint', 'SUCCESS'), run('PR Pattern', 'FAILURE')]), 'approved')
})

test('a success does not hide the failure of another check with the same name', () => {
  assert.equal(status([run('build', 'SUCCESS'), run('build', 'FAILURE')]), 'rejected')
  assert.equal(
    status([run('build', 'SUCCESS', { workflow: 2, id: 2 }), run('build', 'FAILURE', { workflow: 3 })]),
    'rejected'
  )
  assert.equal(status([run('build', 'SUCCESS', { event: 'push', id: 2 }), run('build', 'FAILURE')]), 'rejected')
  assert.equal(
    status([
      { name: 'build', conclusion: 'FAILURE', checkSuite: { workflowRun: null } },
      { context: 'build', state: 'SUCCESS' }
    ]),
    'rejected'
  )
})
