// @ts-check

import assert from 'node:assert'
import { afterEach, test } from 'bun:test'
import { fetchOpenedPulls } from '../../../src/commands/opened/azure.js'
import { fakeSpawn } from '../../helpers/spawn.js'

/** @type {import('../../../src/core/remote.js').RemoteInfo} */
const remoteInfo = {
  provider: 'azure',
  owner: 'contoso',
  project: 'Projetos',
  repository: 'MyRepo',
  organizationUrl: 'https://dev.azure.com/contoso'
}
const leo = { displayName: 'Leo', uniqueName: 'leo@contoso.com' }
const outsider = { displayName: 'Outsider', uniqueName: 'out@contoso.com' }
const buildPolicy = (/** @type {string} */ status) => ({ configuration: { type: { displayName: 'Build' } }, status })

const pullRequest = {
  pullRequestId: 42,
  title: 'feat: azure support',
  creationDate: '2026-09-10T12:00:00Z',
  mergeStatus: 'succeeded',
  isDraft: false,
  createdBy: leo,
  reviewers: [{ vote: 10 }]
}

/** @type {ReturnType<typeof fakeSpawn>} */
let spawn
afterEach(() => spawn.restore())

/**
 * @param {Array<Record<string, any>>} pullRequests - served in pages, like az does
 * @param {Array<Record<string, any>>} [policies]
 */
function fetchFrom (pullRequests, policies = []) {
  spawn = fakeSpawn((command) => {
    if (command.includes('policy')) return JSON.stringify(policies)
    const option = (/** @type {string} */ name) => Number(command[command.indexOf(name) + 1])
    return JSON.stringify(pullRequests.slice(option('--skip'), option('--skip') + option('--top')))
  })
  return fetchOpenedPulls({ remoteInfo, members: ['leo@contoso.com'] })
}

/**
 * @param {Record<string, any>} overrides
 * @param {Array<Record<string, any>>} [policies]
 */
const fetchOne = async (overrides, policies) => (await fetchFrom([{ ...pullRequest, ...overrides }], policies))[0]

test('normalizes an azure pull request into the opened shape', async () => {
  const { age, ...pull } = await fetchOne({}, [buildPolicy('approved')])

  assert.deepEqual(pull, {
    url: 'https://dev.azure.com/contoso/Projetos/_git/MyRepo/pullrequest/42',
    title: 'feat: azure support',
    author: { login: 'leo@contoso.com', name: 'Leo' },
    ready: true,
    mergeable: true,
    ci: 'approved',
    approved: true,
    notRejected: true
  })
  assert.ok(age >= 1)
})

test('drafts are not ready and conflicts are not mergeable', async () => {
  assert.equal((await fetchOne({ isDraft: true })).ready, false)
  assert.equal((await fetchOne({ mergeStatus: 'conflicts' })).mergeable, false)
})

test('the ci comes from the build policies alone, the worst one first', async () => {
  const reviewersPolicy = { configuration: { type: { displayName: 'Minimum number of reviewers' } }, status: 'rejected' }

  assert.equal((await fetchOne({}, [buildPolicy('approved'), reviewersPolicy])).ci, 'approved')
  assert.equal((await fetchOne({}, [buildPolicy('queued'), buildPolicy('approved')])).ci, 'running')
  assert.equal((await fetchOne({}, [buildPolicy('approved'), buildPolicy('queued'), buildPolicy('rejected')])).ci, 'rejected')
  assert.equal((await fetchOne({}, [buildPolicy('notApplicable'), reviewersPolicy])).ci, 'none')
})

test('approval and rejection come from the votes of people, not of groups', async () => {
  const votes = async (/** @type {any[]} */ ...reviewers) => {
    const { approved, notRejected } = await fetchOne({ reviewers })
    return { approved, notRejected }
  }

  assert.deepEqual(await votes({ vote: 5 }), { approved: true, notRejected: true })
  assert.deepEqual(await votes({ vote: 0 }), { approved: false, notRejected: true })
  assert.deepEqual(await votes({ vote: 10 }, { vote: -5 }), { approved: true, notRejected: false })
  assert.deepEqual(await votes({ vote: -10 }), { approved: false, notRejected: false })
  assert.deepEqual(await votes({ vote: 10, isContainer: true }), { approved: false, notRejected: true })
})

test('reads every page and queries the policies only of the pull requests of the team', async () => {
  const outsiders = Array.from({ length: 1000 }, (_, index) => ({ ...pullRequest, pullRequestId: 100 + index, createdBy: outsider }))
  const pulls = await fetchFrom([{ ...pullRequest, pullRequestId: 1 }, ...outsiders, { ...pullRequest, pullRequestId: 2 }])

  const policyIds = spawn.calls
    .filter((command) => command.includes('policy'))
    .map((command) => command[command.indexOf('--id') + 1])

  assert.deepEqual(policyIds, ['1', '2'])
  assert.deepEqual(pulls.map((pull) => pull.url.split('/').pop()), ['1', '2'])
})

test('the listing passes --query, without it az drops every non-ascii character', async () => {
  await fetchOne({})
  assert.ok(spawn.calls.filter((command) => !command.includes('policy')).every((command) => command.includes('--query')))
})

test('a missing az is reported with how to install it', async () => {
  spawn = fakeSpawn(() => {
    throw new Error('Executable not found in $PATH: "az"')
  })
  await assert.rejects(fetchOpenedPulls({ remoteInfo, members: [] }), /install the Azure CLI/)
})
