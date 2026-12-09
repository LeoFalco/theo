import assert from 'node:assert'
import { afterEach, spyOn, test } from 'bun:test'
import { githubFacade } from '../../src/core/githubFacade.js'
import { mergeCardPrs } from '../../src/commands/merge/index.js'

const card = (publish) => ({
  id: 'card',
  name: 'card',
  pullRequests: [{ url: 'https://github.com/o/r/pull/1', owner: 'o', repo: 'r', number: 1, $pull: { state: 'OPEN' }, $metadata: { publish } }]
})

const spies = []
const spy = (method, impl) => spies.push(spyOn(githubFacade, method).mockImplementation(impl))

afterEach(() => spies.splice(0).forEach((s) => s.mockRestore()))

test('never merges a pull request that does not meet the publish conditions', async () => {
  spy('rebasePullRequest', () => Promise.reject(new Error('422 already up to date')))

  assert.deepStrictEqual(await mergeCardPrs(card(false), { continue: false }, 1, 1), { merged: 0, skipped: 1, failed: 0 })
})

test('skips a pull request whose branch was just updated, even when ready to publish', async () => {
  spy('rebasePullRequest', async () => {})

  assert.deepStrictEqual(await mergeCardPrs(card(true), { continue: false }, 1, 1), { merged: 0, skipped: 1, failed: 0 })
})
