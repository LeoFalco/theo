// @ts-check

import assert from 'node:assert'
import inquirer from 'inquirer'
import { afterEach, beforeEach, mock, spyOn, test } from 'bun:test'
import { action as prClean } from '../../src/commands/pr-clean/index.js'
import { createRepo } from '../helpers/repo.js'
import { fakeSpawn } from '../helpers/spawn.js'

/** @type {ReturnType<typeof createRepo>} */
let repo

beforeEach(() => {
  repo = createRepo()
})
afterEach(() => {
  mock.restore()
  repo.cleanup()
})

test('deletes only the branches whose latest pull request is merged and that got no commit after it', async () => {
  const base = repo.git('rev-parse', 'main')
  const names = ['done', 'local-ahead', 'reopened', 'closed', 'reused', 'fork', 'no-pull', 'develop']
  for (const name of names) {
    repo.git('branch', name)
    repo.git('push', 'origin', name)
  }
  repo.git('checkout', 'local-ahead')
  repo.commit('unpushed.txt')
  repo.git('checkout', 'main')

  const pull = (/** @type {number} */ number, /** @type {string} */ headRefName, state = 'MERGED', overrides = {}) =>
    ({ number, headRefName, state, headRefOid: base, isDraft: false, url: `u${number}`, isCrossRepository: false, ...overrides })
  const pulls = [
    pull(9, 'reopened', 'OPEN'),
    pull(8, 'reopened'),
    pull(7, 'fork', 'MERGED', { isCrossRepository: true }),
    pull(6, 'done', 'OPEN', { isCrossRepository: true }),
    pull(5, 'done'),
    pull(4, 'local-ahead'),
    pull(3, 'closed', 'CLOSED'),
    pull(2, 'reused', 'MERGED', { headRefOid: 'older' }),
    pull(1, 'develop')
  ]
  fakeSpawn((command) => command[0] === 'gh' ? JSON.stringify(pulls) : undefined)
  spyOn(inquirer, 'prompt').mockImplementation(/** @type {any} */ (async ([{ choices }]) =>
    ({ selected: choices.map((/** @type {{ value: string }} */ { value }) => value) })))

  await prClean()

  const branchesOf = (/** @type {(...args: string[]) => string} */ git) => git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n')
  const kept = ['closed', 'develop', 'fork', 'main', 'no-pull', 'reopened', 'reused']
  assert.deepEqual(branchesOf(repo.remoteGit), kept)
  assert.deepEqual(branchesOf(repo.git), [...kept, 'local-ahead'].sort())
})
