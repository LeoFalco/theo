// @ts-check

import assert from 'node:assert'
import { afterEach, mock, spyOn, test } from 'bun:test'
import { fetchOpenedPulls } from '../../../src/commands/opened/github.js'
import { getOctokit } from '../../../src/core/octokit.js'

process.env.GH_TOKEN ||= 'test'
const { GITHUB_ORG } = process.env

afterEach(() => {
  mock.restore()
  if (GITHUB_ORG === undefined) delete process.env.GITHUB_ORG
  else process.env.GITHUB_ORG = GITHUB_ORG
})

/** @param {Array<Record<string, any>>} nodes */
function fakeSearch (nodes) {
  process.env.GITHUB_ORG = 'contoso'
  return spyOn(getOctokit().graphql, 'paginate').mockResolvedValue({ search: { nodes } })
}

const openPull = {
  url: 'u',
  title: 't',
  isDraft: false,
  mergeable: 'MERGEABLE',
  createdAt: '2026-01-01T00:00:00Z',
  reviewDecision: 'APPROVED',
  author: { login: 'leo', name: 'Leo' },
  labels: { nodes: [] },
  reviews: { nodes: [{ author: { login: 'panegace' } }] },
  commits: { nodes: [{ commit: { statusCheckRollup: null } }] }
}

test('normalizes an open pull request, the quality gate being an approval of the quality team', async () => {
  fakeSearch([openPull, { ...openPull, author: null, reviews: { nodes: [{ author: null }] }, reviewDecision: 'CHANGES_REQUESTED', mergeable: 'CONFLICTING' }])
  const [{ age, ...first }, ghost] = await fetchOpenedPulls({ members: ['leo'] })

  assert.ok(age >= 1)
  assert.deepEqual(first, { url: 'u', title: 't', author: { login: 'leo', name: 'Leo' }, ready: true, mergeable: true, ci: 'none', approved: true, notRejected: true, quality: true })
  assert.deepEqual([ghost.approved, ghost.notRejected, ghost.mergeable, ghost.quality], [false, false, false, false])
})

test('leaves out the pull requests labeled to wait', async () => {
  fakeSearch([{ ...openPull, labels: { nodes: [{ name: 'Wait deploy' }] } }])
  assert.deepEqual(await fetchOpenedPulls({ members: ['leo'] }), [])
})
