// @ts-check

import assert from 'node:assert'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'bun:test'
import { extractLockPid, isProcessAlive } from '../../src/commands/worktree/lock.js'
import { action as clean } from '../../src/commands/worktree/index.js'
import { createRepo } from '../helpers/repo.js'

/** @type {ReturnType<typeof createRepo>} */
let repo

beforeEach(() => {
  repo = createRepo()
})
afterEach(() => {
  repo.cleanup()
  process.exitCode = 0
})

test('the pid comes from the lock reason of a claude session', () => {
  assert.equal(extractLockPid('claude session sunny-pondering-meadow (pid 8968 start Tue Aug 25 11:38:31 2026)'), 8968)
  assert.equal(extractLockPid('manually locked, do not remove'), undefined)
  assert.equal(extractLockPid(undefined), undefined)
})

test('a process is alive until it exits', async () => {
  const child = Bun.spawn(['bun', '-e', ''])
  await child.exited
  assert.equal(isProcessAlive(process.pid), true)
  assert.equal(isProcessAlive(child.pid), false)
})

test('removes clean worktrees and keeps the ones with uncommitted changes, unless forced', async () => {
  repo.git('worktree', 'add', join(repo.root, 'clean'), '-b', 'a')
  repo.git('worktree', 'add', join(repo.root, 'dirty'), '-b', 'b')
  await Bun.write(join(repo.root, 'dirty', 'new.txt'), 'x')
  const branches = () => [...repo.git('worktree', 'list').matchAll(/\[(.+)\]/g)].map((match) => match[1])

  await clean({ yes: true })
  assert.deepEqual(branches(), ['main', 'b'])

  await clean({ yes: true, force: true })
  assert.deepEqual(branches(), ['main'])
})
