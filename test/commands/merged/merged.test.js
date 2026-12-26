// @ts-check

import assert from 'node:assert'
import { afterEach, test } from 'bun:test'
import { fetchMergedPulls } from '../../../src/commands/merged/azure.js'
import { mergedBetween } from '../../../src/commands/merged/index.js'
import { fakeSpawn } from '../../helpers/spawn.js'

/** @type {import('../../../src/core/remote.js').RemoteInfo} */
const remoteInfo = {
  provider: 'azure',
  owner: 'contoso',
  project: 'Projetos',
  repository: 'MyRepo',
  organizationUrl: 'https://dev.azure.com/contoso'
}

/** @type {ReturnType<typeof fakeSpawn> | undefined} */
let spawn
afterEach(() => spawn?.restore())

const merged = (/** @type {string} */ mergedAt) => ({ url: mergedAt, title: '', author: {}, mergedAt })

test('mergedBetween keeps the pulls merged on a day of the range, oldest first', () => {
  const pulls = [merged('2026-03-12 09:00'), merged('2026-03-09 23:59'), merged('2026-03-11 23:59'), merged('2026-03-10 00:00')]

  assert.deepEqual(mergedBetween(pulls, '2026-03-10', '2026-03-11').map((pull) => pull.mergedAt), ['2026-03-10 00:00', '2026-03-11 23:59'])
})

test('azure pull requests of the team come with the Sao Paulo time of the merge', async () => {
  const createdBy = { displayName: 'Leo' }
  spawn = fakeSpawn(() => JSON.stringify([
    { pullRequestId: 42, title: 'feat: azure support', closedDate: '2026-03-11T01:00:00Z', createdBy },
    { pullRequestId: 43, title: 'outro time', closedDate: '2026-03-11T01:00:00Z', createdBy: { displayName: 'Ana' } }
  ]))

  assert.deepEqual(await fetchMergedPulls({ remoteInfo, members: ['leo'] }), [{
    url: 'https://dev.azure.com/contoso/Projetos/_git/MyRepo/pullrequest/42',
    title: 'feat: azure support',
    author: { login: 'Leo', name: 'Leo' },
    mergedAt: '2026-03-10 22:00'
  }])
})

test('the members of an azure team match by e-mail or name, and a team without members lets everyone in', async () => {
  const authors = [{ displayName: 'Leo Falco', uniqueName: 'LEO@contoso.com' }, { displayName: 'Maria', uniqueName: 'm@contoso.com' }, { displayName: 'Joao', uniqueName: 'joao@contoso.com' }]
  spawn = fakeSpawn(() => JSON.stringify(authors.map((createdBy, index) => ({ pullRequestId: index, title: '', closedDate: '2026-03-11T01:00:00Z', createdBy }))))
  const names = async (/** @type {string[]} */ members) => (await fetchMergedPulls({ remoteInfo, members })).map(({ author }) => author.name)

  assert.deepEqual(await names(['leo@contoso.com', 'maria']), ['Leo Falco', 'Maria'])
  assert.deepEqual(await names([]), ['Leo Falco', 'Maria', 'Joao'])
})
