// @ts-check

import assert from 'node:assert'
import { afterEach, test } from 'bun:test'
import { action as merge } from '../../src/commands/merge/index.js'
import { fakeSpawn } from '../helpers/spawn.js'

const options = { confirm: true, admin: false, wait: false, approve: false }

/** @type {ReturnType<typeof fakeSpawn>} */
let spawn
afterEach(() => spawn.restore())

/**
 * @param {(command: string) => boolean} mergeSucceeds
 * @param {{ localHead?: string, branch?: string }} [state]
 */
function fakeForge (mergeSucceeds, { localHead = 'aaa', branch = 'feat' } = {}) {
  spawn = fakeSpawn((command) => {
    const line = command.join(' ')
    if (line.startsWith('gh pr merge')) return mergeSucceeds(line) ? '' : { exitCode: 1 }
    if (line.includes('headRefOid')) return JSON.stringify({ url: 'u', headRefOid: 'aaa', baseRefName: 'main' })
    if (line.startsWith('gh run list')) return line.endsWith('queued') ? '[{"databaseId":7}]' : '[]'
    if (line === 'git rev-parse HEAD') return localHead
    if (line.includes('--symref')) return 'ref: refs/heads/main\tHEAD'
    if (line.includes('--abbrev-ref')) return branch
    return ''
  })
}
const linesOf = (/** @type {string} */ prefix) => spawn.calls.map((command) => command.join(' ')).filter((line) => line.startsWith(prefix))

test('falls back from the normal to the auto merge, never to the admin one', async () => {
  fakeForge((command) => command.includes('--auto'))
  await merge(options)

  assert.deepEqual(linesOf('gh pr merge'), ['gh pr merge --squash --delete-branch', 'gh pr merge --auto --squash --delete-branch'])
  assert.deepEqual(linesOf('git branch -D'), [], 'the merge did not happen yet')
})

test('--admin merges first with admin, then cancels the runs and deletes the local branch', async () => {
  fakeForge(() => true)
  await merge({ ...options, admin: true })

  assert.deepEqual(linesOf('gh pr merge'), ['gh pr merge --admin --squash --delete-branch'])
  assert.deepEqual(linesOf('gh run cancel'), ['gh run cancel 7'])
  assert.deepEqual(linesOf('git branch -D'), ['git branch -D feat'])
})

test('refuses to merge when local HEAD differs from the pull request head', async () => {
  fakeForge(() => true, { localHead: 'bbb' })
  await assert.rejects(merge(options), /push \(or pull\) first/)
  assert.deepEqual(linesOf('gh pr merge'), [])
})

test('keeps a shared branch after merging it', async () => {
  fakeForge(() => true, { branch: 'develop' })
  await merge(options)
  assert.deepEqual(linesOf('gh pr merge'), ['gh pr merge --squash'])
  assert.deepEqual(linesOf('git branch -D'), [])
})
