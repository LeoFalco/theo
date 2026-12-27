// @ts-check

import assert from 'node:assert'
import { afterEach, beforeEach, mock, test } from 'bun:test'
import { action as merge } from '../../src/commands/merge/index.js'
import { createRepo } from '../helpers/repo.js'
import { fakeSpawn } from '../helpers/spawn.js'

const options = { confirm: true, admin: false, wait: false, approve: false }

/** @type {ReturnType<typeof fakeSpawn>} */
let spawn
/** @type {ReturnType<typeof createRepo>} */
let repo
beforeEach(() => {
  repo = createRepo()
  repo.git('branch', '--set-upstream-to', 'origin/main')
})
afterEach(() => {
  mock.restore()
  repo.cleanup()
  process.exitCode = 0
})

/**
 * @param {(command: string) => boolean} mergeSucceeds
 * @param {string} [branch]
 */
function fakeForge(mergeSucceeds, branch = 'feat') {
  repo.git('checkout', '-b', branch)
  repo.commit('a.txt')
  const headRefOid = repo.git('rev-parse', 'HEAD')
  spawn = fakeSpawn(command => {
    if (command[0] !== 'gh') return undefined
    const line = command.join(' ')
    if (line.startsWith('gh pr merge')) return mergeSucceeds(line) ? '' : { exitCode: 1 }
    if (line.startsWith('gh pr view')) return JSON.stringify({ url: 'u', headRefOid, baseRefName: 'main' })
    if (line.startsWith('gh run list')) return command.includes('queued') ? '[{"databaseId":7}]' : '[]'
    return ''
  })
}
const branches = () => repo.git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n')
/** The flags of each attempt, in the order they were made. */
const mergeAttempts = () => linesOf('gh pr merge').map(line => line.split(' ').slice(3).sort())
const linesOf = (/** @type {string} */ prefix) =>
  spawn.calls.map(command => command.join(' ')).filter(line => line.startsWith(prefix))

test('falls back from the normal to the auto merge, never to the admin one', async () => {
  fakeForge(command => command.includes('--auto'))
  await merge(options)

  assert.deepEqual(mergeAttempts(), [
    ['--delete-branch', '--squash'],
    ['--auto', '--delete-branch', '--squash']
  ])
  assert.deepEqual(branches(), ['feat', 'main'], 'the merge did not happen yet')
})

test('--admin merges first with admin, then cancels the runs and deletes the local branch', async () => {
  fakeForge(() => true)
  await merge({ ...options, admin: true })

  assert.deepEqual(mergeAttempts(), [['--admin', '--delete-branch', '--squash']])
  assert.deepEqual(linesOf('gh run cancel'), ['gh run cancel 7'])
  assert.deepEqual(branches(), ['main'])
})

test('refuses to merge when local HEAD differs from the pull request head', async () => {
  fakeForge(() => true)
  repo.commit('unpushed.txt')
  await assert.rejects(merge(options), /push \(or pull\) first/)
  assert.deepEqual(mergeAttempts(), [])
})

test('keeps a shared branch after merging it', async () => {
  fakeForge(() => true, 'develop')
  await merge(options)
  assert.deepEqual(mergeAttempts(), [['--squash']])
  assert.deepEqual(branches(), ['develop', 'main'])
})

test('exits with 1 when no merge works', async () => {
  fakeForge(() => false)
  await merge(options)
  assert.equal(process.exitCode, 1)
})

test('exits with 0 when auto-merge takes over', async () => {
  fakeForge(command => command.includes('--auto'))
  await merge(options)
  assert.equal(process.exitCode || 0, 0)
})
