// @ts-check

import assert from 'node:assert'
import { afterEach, mock, test } from 'bun:test'
import { mergeAction } from '../../../src/commands/dependabot/merge.js'
import { getOctokit } from '../../../src/core/octokit.js'
import { fakeSearch } from '../../helpers/github.js'
import { answerPrompts } from '../../helpers/prompt.js'
import { fakeSpawn } from '../../helpers/spawn.js'

afterEach(() => mock.restore())

const pull = {
  number: 7,
  title: 'Bump ora from 9.4.1 to 9.4.2',
  headRefOid: 'abc123',
  repository: { name: 'theo', isFork: false },
  labels: { nodes: [] },
  files: { nodes: [{ path: 'package.json' }] },
  firstCommit: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: null } }] }
}

test('the approval and the merge are pinned to the commit whose CI was read', async () => {
  fakeSpawn(() => 'git@github.com:LeoFalco/theo.git')
  await fakeSearch([pull])
  answerPrompts(({ choices }) => [choices[0].value])

  /** @type {any[]} */
  const sent = []
  const capture = (/** @type {any} */ _request, /** @type {any} */ options) => {
    sent.push(options)
    return /** @type {any} */ ({ data: {} })
  }
  const { hook } = await getOctokit()
  hook.wrap('request', capture)
  try {
    await mergeAction({ all: false })
  } finally {
    hook.remove('request', capture)
  }

  const [review, merge] = sent
  assert.deepEqual([review.repo, review.pull_number, review.event, review.commit_id], ['theo', 7, 'APPROVE', 'abc123'])
  assert.deepEqual([merge.repo, merge.pull_number, merge.sha], ['theo', 7, 'abc123'])
})

test('--all searches the organization and offers what is not a fork nor failing, only the low risk ones checked', async () => {
  const withCheck = (/** @type {string} */ conclusion) => ({
    nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ name: 'test', conclusion }] } } } }]
  })
  const green = { ...pull, commits: withCheck('SUCCESS') }
  fakeSpawn(() => 'git@github.com:LeoFalco/theo.git')
  const search = await fakeSearch([
    { ...green, number: 1 },
    { ...green, number: 2, repository: { name: 'fork', isFork: true } },
    { ...green, number: 3, commits: withCheck('FAILURE') },
    { ...green, number: 4, title: 'Bump ora from 9.4.1 to 10.0.0' }
  ])
  /** @type {Array<[string, boolean]>} */
  let offered = []
  answerPrompts(({ choices }) => {
    offered = choices.map((/** @type {any} */ { name, checked }) => [name.split(' ')[0], checked])
    return []
  })

  await mergeAction({ all: true })

  assert.deepEqual(offered, [
    ['theo#1', true],
    ['theo#4', false]
  ])
  const { searchQuery } = /** @type {any} */ (search.mock.calls[0][1])
  assert.match(searchQuery, /org:LeoFalco\b/)
  assert.match(searchQuery, /author:app\/dependabot\b/)
})
