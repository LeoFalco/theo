// @ts-check

import assert from 'node:assert'
import { join } from 'node:path'
import inquirer from 'inquirer'
import { afterEach, beforeEach, mock, spyOn, test } from 'bun:test'
import { action as clean } from '../../src/commands/worktree/index.js'
import { createRepo } from '../helpers/repo.js'

/** @type {ReturnType<typeof createRepo>} */
let repo

beforeEach(() => {
  repo = createRepo()
})
afterEach(() => {
  mock.restore()
  repo.cleanup()
  process.exitCode = 0
})

const branches = () => [...repo.git('worktree', 'list').matchAll(/\[(.+)\]/g)].map(match => match[1])

test('a lock left by a dead process does not hold the worktree, any other one asks first', async () => {
  const child = Bun.spawn(['bun', '-e', ''])
  await child.exited
  const reasons = { dead: `claude session x (pid ${child.pid} start Tue)`, alive: `claude session y (pid ${process.pid} start Tue)`, manual: 'do not remove' }
  for (const [name, reason] of Object.entries(reasons)) {
    repo.git('worktree', 'add', join(repo.root, name), '-b', name)
    repo.git('worktree', 'lock', join(repo.root, name), '--reason', reason)
  }
  spyOn(inquirer, 'prompt').mockImplementation(/** @type {any} */ (([{ message }]) => ({ confirmed: message.startsWith('Remover 3') })))

  await clean({})
  assert.deepEqual(branches(), ['main', 'alive', 'manual'])

  await clean({ yes: true })
  assert.deepEqual(branches(), ['main'])
})

test('removes clean worktrees and keeps the ones with uncommitted changes, unless forced', async () => {
  repo.git('worktree', 'add', join(repo.root, 'clean'), '-b', 'a')
  repo.git('worktree', 'add', join(repo.root, 'dirty'), '-b', 'b')
  await Bun.write(join(repo.root, 'dirty', 'new.txt'), 'x')
  await clean({ yes: true })
  assert.deepEqual(branches(), ['main', 'b'])

  await clean({ yes: true, force: true })
  assert.deepEqual(branches(), ['main'])
})
