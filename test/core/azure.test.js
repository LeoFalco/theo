// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { decodeAzureOutput, resolveCiStatus, summarizeVotes } from '../../src/core/azure.js'

test('should decode utf-8 output', () => {
  const output = Buffer.from('{"title":"executa as ações da tabulação"}', 'utf8')

  assert.equal(decodeAzureOutput(output), '{"title":"executa as ações da tabulação"}')
})

// the azure cli writes windows-1252 when its stdout is a pipe on windows
test('should decode windows-1252 output', () => {
  const output = Buffer.from('{"title":"executa as ações da tabulação"}', 'latin1')

  assert.equal(decodeAzureOutput(output), '{"title":"executa as ações da tabulação"}')
})

test('should decode the windows-1252 characters that latin1 does not share', () => {
  const output = Buffer.from([0x22, 0x93, 0x94, 0x97, 0x22])

  assert.equal(decodeAzureOutput(output), '"“”—"')
})

test('should accept output that is already a string', () => {
  assert.equal(decodeAzureOutput('ações'), 'ações')
})

test('should decode empty output', () => {
  assert.equal(decodeAzureOutput(Buffer.alloc(0)), '')
  assert.equal(decodeAzureOutput(undefined), '')
})

test('should summarize reviewer votes by category', () => {
  const summary = summarizeVotes([
    { vote: 10 },
    { vote: 5 },
    { vote: 0 },
    { vote: -5 },
    { vote: -10 }
  ])

  assert.deepEqual(summary, { approved: 2, pending: 1, waiting: 1, rejected: 1 })
})

test('should ignore group reviewers when summarizing votes', () => {
  const summary = summarizeVotes([
    { vote: 10 },
    { vote: 0, isContainer: true }
  ])

  assert.deepEqual(summary, { approved: 1, pending: 0, waiting: 0, rejected: 0 })
})

test('should summarize an empty reviewer list', () => {
  assert.deepEqual(summarizeVotes([]), { approved: 0, pending: 0, waiting: 0, rejected: 0 })
  assert.deepEqual(summarizeVotes(undefined), { approved: 0, pending: 0, waiting: 0, rejected: 0 })
})

test('should resolve the ci status from build policy evaluations', () => {
  const evaluations = [
    { configuration: { type: { displayName: 'Build' } }, status: 'approved' },
    { configuration: { type: { displayName: 'Minimum number of reviewers' } }, status: 'rejected' }
  ]

  assert.equal(resolveCiStatus(evaluations), 'approved')
})

test('should report the ci as failed when any build policy is rejected', () => {
  const evaluations = [
    { configuration: { type: { displayName: 'Build' } }, status: 'approved' },
    { configuration: { type: { displayName: 'Build' } }, status: 'rejected' }
  ]

  assert.equal(resolveCiStatus(evaluations), 'rejected')
})

test('should report the ci as running while a build policy is queued', () => {
  const evaluations = [
    { configuration: { type: { displayName: 'Build' } }, status: 'queued' },
    { configuration: { type: { displayName: 'Build' } }, status: 'approved' }
  ]

  assert.equal(resolveCiStatus(evaluations), 'running')
})

test('should report no ci when the pull request has no build policy', () => {
  assert.equal(resolveCiStatus([]), 'none')
  assert.equal(resolveCiStatus(undefined), 'none')
  assert.equal(resolveCiStatus([
    { configuration: { type: { displayName: 'Build' } }, status: 'notApplicable' }
  ]), 'none')
})
