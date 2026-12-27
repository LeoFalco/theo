// @ts-check

import assert from 'node:assert'
import { join, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { afterEach, beforeEach, mock, spyOn, test } from 'bun:test'
import { action as branch } from '../../src/commands/branch/index.js'
import { createRepo } from '../helpers/repo.js'
import { fakeSpawn } from '../helpers/spawn.js'

/** @type {ReturnType<typeof createRepo>} */
let repo
/** @type {string[]} */
let output

beforeEach(() => {
  repo = createRepo()
  output = []
  spyOn(console, 'log').mockImplementation((...args) => {
    output.push(stripVTControlCharacters(args.join(' ')))
  })
})
afterEach(() => {
  mock.restore()
  repo.cleanup()
})

test('lists the branches with their upstream, worktree and pull request', async () => {
  const commitAt = (/** @type {string} */ date) =>
    repo.git('-c', `user.name=${date}`, 'commit', '--allow-empty', '-m', `on ${date}`)
  repo.git('checkout', '-b', 'feat')
  repo.git('push', '-u', 'origin', 'feat')
  repo.git('push', 'origin', 'feat:gone')
  repo.git('branch', '--track', 'gone', 'origin/gone')
  repo.git('push', 'origin', ':gone')
  repo.git('worktree', 'add', join(repo.root, 'wt'), '-b', 'local', 'main')
  commitAt('later')
  // a tag of the same name must not change the name of the branch
  repo.git('tag', 'feat', 'main')
  const pulls = [
    {
      number: 5,
      state: 'OPEN',
      isDraft: true,
      headRefName: 'feat',
      headRefOid: 'a',
      url: 'u5',
      isCrossRepository: true
    }
  ]
  fakeSpawn(command => {
    if (command[0] === 'gh') return JSON.stringify(pulls)
    if (command.includes('get-url')) return 'git@github.com:LeoFalco/theo.git'
  })

  await branch({ json: true })

  const branches = new Map(JSON.parse(output.join('')).map((/** @type {any} */ row) => [row.name, row]))
  assert.deepEqual([...branches.keys()].sort(), ['feat', 'gone', 'local', 'main'])
  const { date, worktree, ...feat } = branches.get('feat')
  assert.ok(date >= branches.get('main').date)
  assert.deepEqual(feat, {
    current: true,
    name: 'feat',
    subject: 'on later',
    author: 'later',
    upstream: 'origin/feat',
    ahead: 1,
    behind: 0,
    gone: false,
    pull: { number: 5, state: 'draft', url: 'u5' }
  })
  assert.equal(resolve(worktree), repo.dir)
  assert.equal(branches.get('gone').gone, true)
  assert.equal(branches.get('local').upstream, '')
  assert.match(branches.get('local').worktree, /wt$/)
  assert.equal(branches.get('main').pull, null)
})

test('orders by commit date and shows the age in minutes, hours or days', async () => {
  const hour = 3_600_000
  const ages = { minutes: 5 * 60_000 + 5000, hours: 3 * hour + 5000, days: 50 * hour }
  for (const [name, age] of Object.entries(ages)) {
    repo.git('checkout', '-b', name)
    process.env.GIT_COMMITTER_DATE = new Date(Date.now() - age).toISOString()
    try {
      Bun.spawnSync(['git', 'commit', '--allow-empty', '-m', name], { env: process.env })
    } finally {
      delete process.env.GIT_COMMITTER_DATE
    }
  }
  repo.git('branch', '-D', 'main')

  await branch({})

  const rows = output.join('\n').split('\n')
  const position = (/** @type {RegExp} */ pattern) => rows.findIndex(row => pattern.test(row))
  assert.ok(position(/minutes.*\b5m\b/) > 0)
  assert.ok(position(/hours.*\b3h\b/) > position(/minutes.*\b5m\b/))
  assert.ok(position(/days.*\b2d\b/) > position(/hours.*\b3h\b/))
})
