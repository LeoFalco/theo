// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { normalizeMergedPull } from '../../../src/commands/merged/azure.js'
import { mergedBetween } from '../../../src/commands/merged/index.js'

const remoteInfo = /** @type {any} */ ({
  provider: 'azure',
  owner: 'contoso',
  project: 'Projetos',
  repository: 'MyRepo',
  organizationUrl: 'https://dev.azure.com/contoso'
})

const merged = (/** @type {string} */ mergedAt) => ({ url: mergedAt, title: '', author: {}, mergedAt })

test('mergedBetween keeps the pulls merged on a day of the range, oldest first', () => {
  const pulls = [merged('2026-03-12 09:00'), merged('2026-03-09 23:59'), merged('2026-03-10 00:00'), merged('2026-03-11 23:59')]

  assert.deepEqual(mergedBetween(pulls, '2026-03-10', '2026-03-11').map((pull) => pull.mergedAt), ['2026-03-10 00:00', '2026-03-11 23:59'])
})

test('a merge late in the Sao Paulo evening counts on that day, not on the next UTC day', () => {
  const pull = normalizeMergedPull({
    pullRequest: { pullRequestId: 42, title: 't', closedDate: '2026-03-11T01:00:00Z', createdBy: { uniqueName: 'leo@contoso.com', displayName: 'Leo' } },
    remoteInfo
  })

  assert.equal(mergedBetween([pull], '2026-03-10', '2026-03-10').length, 1)
  assert.equal(mergedBetween([pull], '2026-03-11', '2026-03-11').length, 0)
})

test('normalizes an azure pull request into the merged shape', () => {
  const pull = normalizeMergedPull({
    pullRequest: { pullRequestId: 42, title: 'feat: azure support', closedDate: '2026-09-14T12:00:00Z', createdBy: { displayName: 'Leo' } },
    remoteInfo
  })

  assert.deepEqual(pull, {
    url: 'https://dev.azure.com/contoso/Projetos/_git/MyRepo/pullrequest/42',
    title: 'feat: azure support',
    author: { login: 'Leo', name: 'Leo' },
    mergedAt: '2026-09-14 09:00'
  })
})
