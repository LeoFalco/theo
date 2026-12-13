// @ts-check

import assert from 'node:assert'
import { mock, test } from 'bun:test'
import * as exec from '../../../src/core/exec.js'

/** @type {string[][]} */
const azureCalls = []
const leo = { displayName: 'Leo', uniqueName: 'leo@contoso.com' }
const outsider = { displayName: 'Outsider', uniqueName: 'out@contoso.com' }
// az repos pr list stops at --top (100 by default): a full page must lead to the next one
const pages = [
  [{ pullRequestId: 1, createdBy: leo }, ...Array.from({ length: 999 }, (_, index) => ({ pullRequestId: 100 + index, createdBy: outsider }))],
  [{ pullRequestId: 2, createdBy: leo }]
]

/** @param {string[]} command */
function azureResponse (command) {
  if (command.includes('policy')) return []
  return command[command.indexOf('--skip') + 1] === '0' ? pages[0] : pages[1]
}

const real$ = exec.$

// bun runs every test file in one process: only az calls are faked, the rest goes to the real $
mock.module('../../../src/core/exec.js', () => ({
  ...exec,
  $: (/** @type {any} */ command, /** @type {any} */ options) => {
    if (!Array.isArray(command) || command[0] !== 'az') return real$(command, options)
    azureCalls.push(command)
    const stdout = JSON.stringify(azureResponse(command))
    return Promise.resolve({ exitCode: 0, success: true, stdout: new TextEncoder().encode(stdout), stderr: new Uint8Array() })
  }
}))

const { fetchOpenedPulls, normalizeAzurePull } = await import('../../../src/commands/opened/azure.js')

const remoteInfo = {
  provider: 'azure',
  owner: 'contoso',
  project: 'Projetos',
  repository: 'MyRepo',
  organizationUrl: 'https://dev.azure.com/contoso',
  url: 'git@ssh.dev.azure.com:v3/contoso/Projetos/MyRepo'
}

function makePull (overrides = {}) {
  return {
    pullRequestId: 42,
    title: 'feat: azure support',
    creationDate: '2026-09-10T12:00:00Z',
    mergeStatus: 'succeeded',
    isDraft: false,
    createdBy: { displayName: 'Leo', uniqueName: 'leo@contoso.com' },
    reviewers: [{ vote: 10, isContainer: false }],
    policyEvaluations: [{ configuration: { type: { displayName: 'Build' } }, status: 'approved' }],
    ...overrides
  }
}

test('should normalize an azure pull request into the opened shape', () => {
  const pull = normalizeAzurePull({ pullRequest: makePull(), remoteInfo: /** @type {any} */(remoteInfo) })

  assert.equal(pull.url, 'https://dev.azure.com/contoso/Projetos/_git/MyRepo/pullrequest/42')
  assert.equal(pull.title, 'feat: azure support')
  assert.deepEqual(pull.author, { login: 'leo@contoso.com', name: 'Leo' })
  assert.equal(pull.ready, true)
  assert.equal(pull.mergeable, true)
  assert.equal(pull.checks, true)
  assert.equal(pull.checksInProgress, false)
  assert.equal(pull.approved, true)
  assert.equal(pull.notRejected, true)
  assert.equal('quality' in pull, false)
  assert.ok(pull.age >= 1)
})

test('should flag drafts as not ready', () => {
  const pull = normalizeAzurePull({ pullRequest: makePull({ isDraft: true }), remoteInfo: /** @type {any} */(remoteInfo) })

  assert.equal(pull.ready, false)
})

test('should mark the pull as not mergeable when the merge status is conflicting', () => {
  const pull = normalizeAzurePull({ pullRequest: makePull({ mergeStatus: 'conflicts' }), remoteInfo: /** @type {any} */(remoteInfo) })

  assert.equal(pull.mergeable, false)
})

test('should flag the checks from the build policy evaluations', () => {
  const rejected = normalizeAzurePull({
    pullRequest: makePull({ policyEvaluations: [{ configuration: { type: { displayName: 'Build' } }, status: 'rejected' }] }),
    remoteInfo: /** @type {any} */(remoteInfo)
  })
  const running = normalizeAzurePull({
    pullRequest: makePull({ policyEvaluations: [{ configuration: { type: { displayName: 'Build' } }, status: 'queued' }] }),
    remoteInfo: /** @type {any} */(remoteInfo)
  })
  const none = normalizeAzurePull({ pullRequest: makePull({ policyEvaluations: [] }), remoteInfo: /** @type {any} */(remoteInfo) })

  assert.equal(rejected.checks, false)
  assert.equal(rejected.checksInProgress, false)
  assert.equal(running.checks, false)
  assert.equal(running.checksInProgress, true)
  assert.equal(none.checks, true)
})

test('should derive approval and rejection from the reviewer votes', () => {
  const rejected = normalizeAzurePull({
    pullRequest: makePull({ reviewers: [{ vote: -10, isContainer: false }] }),
    remoteInfo: /** @type {any} */(remoteInfo)
  })
  const waiting = normalizeAzurePull({
    pullRequest: makePull({ reviewers: [{ vote: -5, isContainer: false }] }),
    remoteInfo: /** @type {any} */(remoteInfo)
  })
  const noVote = normalizeAzurePull({
    pullRequest: makePull({ reviewers: [{ vote: 0, isContainer: false }] }),
    remoteInfo: /** @type {any} */(remoteInfo)
  })

  assert.equal(rejected.approved, false)
  assert.equal(rejected.notRejected, false)
  assert.equal(waiting.approved, false)
  assert.equal(waiting.notRejected, false)
  assert.equal(noVote.approved, false)
  assert.equal(noVote.notRejected, true)
})

test('should fall back to the display name when the unique name is missing', () => {
  const pull = normalizeAzurePull({
    pullRequest: makePull({ createdBy: { displayName: 'Leo Falco' } }),
    remoteInfo: /** @type {any} */(remoteInfo)
  })

  assert.equal(pull.author.login, 'Leo Falco')
})

test('should fetch every page and query the ci status only of pull requests opened by the team', async () => {
  azureCalls.length = 0

  const pulls = await fetchOpenedPulls({ remoteInfo: /** @type {any} */(remoteInfo), members: ['leo@contoso.com'] })

  const policyIds = azureCalls
    .filter((command) => command.includes('policy'))
    .map((command) => command[command.indexOf('--id') + 1])

  assert.deepEqual(policyIds, ['1', '2'])
  assert.deepEqual(pulls.map((pull) => pull.url.split('/').pop()), ['1', '2'])
  // without --query az drops every non-ASCII character
  assert.ok(azureCalls.filter((command) => command.includes('list') && !command.includes('policy')).every((command) => command.includes('--query')))
})
