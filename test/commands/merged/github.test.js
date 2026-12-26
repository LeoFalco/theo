// @ts-check

import assert from 'node:assert'
import { afterEach, mock, spyOn, test } from 'bun:test'
import { fetchMergedPulls } from '../../../src/commands/merged/github.js'
import { getOctokit } from '../../../src/core/octokit.js'

process.env.GH_TOKEN ||= 'test'
const { GITHUB_ORG } = process.env

afterEach(() => {
  mock.restore()
  if (GITHUB_ORG === undefined) delete process.env.GITHUB_ORG
  else process.env.GITHUB_ORG = GITHUB_ORG
})

test('searches one UTC day further, where the last evening of Sao Paulo ends', async () => {
  process.env.GITHUB_ORG = 'contoso'
  const nodes = [{ url: 'u', title: 't', mergedAt: '2026-03-11T01:00:00Z', baseRefName: 'main', repository: { name: 'r' }, author: { login: 'leo', name: null } }]
  const search = spyOn(getOctokit().graphql, 'paginate').mockResolvedValue({ search: { nodes } })
  const [pull] = await fetchMergedPulls({ members: ['leo'], from: '2026-03-10', to: '2026-03-10' })

  assert.match(String(/** @type {any} */ (search.mock.calls[0][1]).searchQuery), /merged:2026-03-10\.\.2026-03-11/)
  assert.equal(pull.mergedAt, '2026-03-10 22:00')
})
