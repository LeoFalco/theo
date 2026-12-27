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
})

/**
 * @param {(command: string) => boolean} mergeSucceeds
 * @param {string} [branch]
 */
function fakeForge (mergeSucceeds, branch = 'feat') {
  repo.git('checkout', '-b', branch)
  repo.commit('a.txt')
  const headRefOid = repo.git('rev-parse', 'HEAD')
  spawn = fakeSpawn((command) => {
    if (command[0] !== 'gh') return undefined
    const line = command.join(' ')
    if (line.startsWith('gh pr merge')) return mergeSucceeds(line) ? '' : { exitCode: 1 }
    if (line.startsWith('gh pr view')) return JSON.stringify({ url: 'u', headRefOid, baseRefName: 'main' })
    if (line.startsWith('gh run list')) return line.endsWith('queued') ? '[{"databaseId":7}]' : '[]'
    return ''
  })
}
const branches = () => repo.git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n')
const linesOf = (/** @type {string} */ prefix) => spawn.calls.map(command => command.join(' ')).filter(line => line.startsWith(prefix))

test('falls back from the normal to the auto merge, never to the admin one', async () => {
  fakeForge(command => command.includes('--auto'))
  await merge(options)

  assert.deepEqual(linesOf('gh pr merge'), ['gh pr merge --squash --delete-branch', 'gh pr merge --auto --squash --delete-branch'])
  assert.deepEqual(branches(), ['feat', 'main'], 'the merge did not happen yet')
})

test('--admin merges first with admin, then cancels the runs and deletes the local branch', async () => {
  fakeForge(() => true)
  await merge({ ...options, admin: true })

  assert.deepEqual(linesOf('gh pr merge'), ['gh pr merge --admin --squash --delete-branch'])
  assert.deepEqual(linesOf('gh run cancel'), ['gh run cancel 7'])
  assert.deepEqual(branches(), ['main'])
})

test('refuses to merge when local HEAD differs from the pull request head', async () => {
  fakeForge(() => true)
  repo.commit('unpushed.txt')
  await assert.rejects(merge(options), /push \(or pull\) first/)
  assert.deepEqual(linesOf('gh pr merge'), [])
})

test('keeps a shared branch after merging it', async () => {
  fakeForge(() => true, 'develop')
  await merge(options)
  assert.deepEqual(linesOf('gh pr merge'), ['gh pr merge --squash'])
  assert.deepEqual(branches(), ['develop', 'main'])
})
