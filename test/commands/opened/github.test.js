// @ts-check

import assert from 'node:assert'
import { stripVTControlCharacters } from 'node:util'
import { afterEach, mock, spyOn, test } from 'bun:test'
import { action as opened } from '../../../src/commands/opened/index.js'
import { QUALITY_TEAM } from '../../../src/core/constants.js'
import { fakeSearch } from '../../helpers/github.js'
import { fakeSpawn } from '../../helpers/spawn.js'

afterEach(() => mock.restore())

const openPull = {
  url: 'pull-1',
  title: 't',
  isDraft: false,
  mergeable: 'MERGEABLE',
  createdAt: '2026-01-01T00:00:00Z',
  reviewDecision: 'APPROVED',
  author: { login: 'leo', name: 'Leo' },
  labels: { nodes: [] },
  reviews: { nodes: [{ author: { login: QUALITY_TEAM[0] } }] },
  commits: { nodes: [{ commit: { statusCheckRollup: null } }] }
}

/**
 * @param {Array<Record<string, any>>} pulls
 * @returns {Promise<(url: string) => string | undefined>} the row of a pull request on the first table
 */
async function list(pulls) {
  /** @type {string[]} */
  const output = []
  spyOn(console, 'log').mockImplementation((...args) => {
    output.push(stripVTControlCharacters(args.join(' ')))
  })
  spyOn(globalThis, 'fetch').mockImplementation(
    /** @type {any} */ (
      (/** @type {string} */ url) => {
        const { pathname } = new URL(url)
        if (pathname.endsWith('/members')) return Promise.resolve(Response.json([{ login: 'leo' }]))
        if (pathname.endsWith('/teams')) return Promise.resolve(Response.json([{ name: 'Time', slug: 'time' }]))
        return Promise.resolve(Response.json({ login: 'leo' }))
      }
    )
  )
  await fakeSearch(pulls)
  fakeSpawn(command => {
    if (command.includes('get-url')) return 'git@github.com:contoso/r.git'
  })

  await opened({ team: 'time' })
  return url =>
    output
      .join('\n')
      .split('\n')
      .find(line => line.includes(url))
}

const marks = (/** @type {string | undefined} */ row) => row?.match(/[✓✕—]/g)?.join('')

test('shows the gates of each pull request, the quality one being an approval of the quality team', async () => {
  const ghost = {
    ...openPull,
    url: 'pull-2',
    author: null,
    reviews: { nodes: [{ author: null }] },
    reviewDecision: 'CHANGES_REQUESTED',
    mergeable: 'CONFLICTING'
  }
  const row = await list([openPull, ghost])

  assert.match(row('pull-1') ?? '', /Leo/)
  assert.equal(marks(row('pull-1')), '✓✓✓✓✓✓')
  assert.equal(marks(row('pull-2')), '✓✕✓✕✕✕')
})

test('tells what to do about my pull requests only, one line per problem', async () => {
  const conflicting = { ...openPull, mergeable: 'CONFLICTING' }
  const row = await list([
    openPull,
    { ...conflicting, url: 'https://x/pull/2' },
    { ...conflicting, url: 'https://x/pull/3' },
    { ...conflicting, url: 'https://x/pull/4', isDraft: true, author: { login: 'ana', name: 'Ana' } }
  ])

  assert.equal(row('Not mergeable:')?.trim(), 'Not mergeable: resolve the conflicts and rebase (#2, #3)')
  assert.equal(row('Draft:'), undefined)
})

test('leaves out the pull requests labeled to wait', async () => {
  const row = await list([openPull, { ...openPull, url: 'pull-2', labels: { nodes: [{ name: 'Wait deploy' }] } }])
  assert.ok(row('pull-1'))
  assert.equal(row('pull-2'), undefined)
})
