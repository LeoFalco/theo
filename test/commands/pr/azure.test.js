// @ts-check

import assert from 'node:assert'
import { afterEach, beforeEach, mock, spyOn, test } from 'bun:test'
import { approveAction } from '../../../src/commands/pr/approve.js'
import { listAction } from '../../../src/commands/pr/list.js'
import { viewAction } from '../../../src/commands/pr/view.js'
import { fakeSpawn } from '../../helpers/spawn.js'

const pullRequest = {
  pullRequestId: 7,
  title: 'ações',
  status: 'active',
  isDraft: false,
  creationDate: '2026-09-10T12:00:00Z',
  sourceRefName: 'refs/heads/feat',
  targetRefName: 'refs/heads/main',
  mergeStatus: 'succeeded',
  createdBy: { displayName: 'Leonardo Falco', uniqueName: 'leo@contoso.com' },
  labels: [
    { name: 'bug', active: true },
    { name: 'antiga', active: false }
  ],
  reviewers: [],
  repository: { name: 'myrepo', project: { name: 'Projetos' } }
}
const fromAna = {
  ...pullRequest,
  pullRequestId: 8,
  title: 'da ana',
  status: 'completed',
  createdBy: { displayName: 'Ana', uniqueName: 'ana@contoso.com' }
}

/** @type {Array<Record<string, any>>} */
let pullRequests
/** @type {ReturnType<typeof fakeSpawn>} */
let spawn
/** @type {string[]} */
let output

beforeEach(() => {
  output = []
  spyOn(console, 'log').mockImplementation((...args) => {
    output.push(args.join(' '))
  })
  pullRequests = [pullRequest, fromAna]
  spawn = fakeSpawn(command => {
    if (command.includes('get-url')) return 'git@ssh.dev.azure.com:v3/contoso/Projetos/MyRepo'
    if (command.includes('show')) return JSON.stringify(pullRequests[0])
    if (command.includes('policy')) return '[]'
    if (command.includes('set-vote')) return '{}'
    return JSON.stringify(pullRequests)
  })
})
afterEach(() => {
  mock.restore()
})

const approvals = () =>
  spawn.calls.filter(command => command.includes('set-vote')).map(command => command[command.indexOf('--id') + 1])

test('approve accepts the number with a leading # and a repository name in another case', async () => {
  await approveAction({ id: ' #7 ', branch: undefined })
  assert.deepEqual(approvals(), ['7'])
  const vote = spawn.calls.find(command => command.includes('set-vote')) ?? []
  assert.equal(vote[vote.indexOf('--vote') + 1], 'approve')
})

test('approve refuses a number that belongs to another repository', async () => {
  pullRequests = [{ ...pullRequest, repository: { name: 'Other', project: { name: 'Projetos' } } }]
  await assert.rejects(approveAction({ id: '7', branch: undefined }), /belongs to Projetos\/Other/)
  assert.deepEqual(approvals(), [])
})

test('approve refuses a branch with more than one pull request, and what is not a number', async () => {
  await assert.rejects(approveAction({ id: undefined, branch: 'feat' }), /more than one active/)
  for (const id of ['abc', '64.11', '-1', '0', '']) {
    await assert.rejects(approveAction({ id, branch: undefined }), /Invalid pull request number/)
  }
  assert.deepEqual(approvals(), [])
})

test('view by number links to the repository of the pull request, not to the current one', async () => {
  pullRequests = [{ ...pullRequest, repository: { name: 'Other Repo', project: { name: 'Outro' } } }]
  await viewAction({ id: '7', branch: undefined, web: false, json: false, status: 'all' })
  assert.match(output.join('\n'), /_git\/Other%20Repo\/pullrequest\/7/)
})

test('view --json prints one pull request by number and the list by branch, active first', async () => {
  const options = { web: false, json: true, status: 'all' }
  await viewAction({ ...options, id: '7', branch: undefined })
  pullRequests = [fromAna, pullRequest]
  await viewAction({ ...options, id: undefined, branch: 'feat' })

  const [byNumber, byBranch] = output.map(text => JSON.parse(text))
  assert.equal(byNumber.title, 'ações')
  assert.deepEqual(
    byBranch.map((/** @type {any} */ { pullRequestId }) => pullRequestId),
    [7, 8]
  )
})

test('list filters by part of the author name or e-mail, ignoring case', async () => {
  const listed = async (/** @type {string | undefined} */ author) => {
    output = []
    await listAction({ status: 'active', author, json: true })
    return JSON.parse(output.join('')).map((/** @type {any} */ { pullRequestId }) => pullRequestId)
  }

  assert.deepEqual(await listed('FALCO'), [7])
  assert.deepEqual(await listed('ana@'), [8])
  assert.deepEqual(await listed(undefined), [8, 7])
})

test('list shows only the active labels', async () => {
  await listAction({ status: 'active', author: undefined, json: false })
  assert.match(output.join('\n'), /bug/)
  assert.doesNotMatch(output.join('\n'), /antiga/)

  output = []
  pullRequests = [{ ...pullRequest, labels: null }]
  await listAction({ status: 'active', author: undefined, json: true })
  assert.deepEqual(JSON.parse(output.join(''))[0].labels, [])
})
