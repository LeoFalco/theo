// @ts-check

import assert from 'node:assert'
import inquirer from 'inquirer'
import { afterEach, mock, spyOn, test } from 'bun:test'
import { mergeAction } from '../../../src/commands/dependabot/merge.js'
import { getOctokit } from '../../../src/core/octokit.js'
import { fakeSpawn } from '../../helpers/spawn.js'

process.env.GH_TOKEN ||= 'test'
afterEach(() => mock.restore())

test('the approval and the merge are pinned to the commit whose CI was read', async () => {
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
  fakeSpawn(() => 'git@github.com:LeoFalco/theo.git')
  spyOn(getOctokit().graphql, 'paginate').mockResolvedValue({ search: { nodes: [pull] } })
  spyOn(inquirer, 'prompt').mockImplementation(/** @type {any} */ (async ([{ choices }]) => ({ selected: [choices[0].value] })))

  /** @type {any[]} */
  const sent = []
  const capture = (/** @type {any} */ _request, /** @type {any} */ options) => {
    sent.push(options)
    return /** @type {any} */ ({ data: {} })
  }
  const { hook } = getOctokit()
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
