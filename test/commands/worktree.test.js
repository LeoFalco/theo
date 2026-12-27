// @ts-check

import assert from 'node:assert'
import { join } from 'node:path'
import { afterEach, beforeEach, mock, test } from 'bun:test'
import { action as clean } from '../../src/commands/worktree/index.js'
import { answerPrompts } from '../helpers/prompt.js'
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

async function deadPid() {
  const child = Bun.spawn(['bun', '-e', ''])
  await child.exited
  return child.pid
}

test('a lock left by a dead process does not hold the worktree, any other one asks first', async () => {
  const reasons = {
    dead: `claude session x (pid ${await deadPid()} start Tue)`,
    alive: `claude session y (pid ${process.pid} start Tue)`,
    manual: 'do not remove'
  }
  for (const [name, reason] of Object.entries(reasons)) {
    repo.git('worktree', 'add', join(repo.root, name), '-b', name)
    repo.git('worktree', 'lock', join(repo.root, name), '--reason', reason)
  }
  // confirms the removal, then refuses each locked worktree
  const prompt = answerPrompts(() => prompt.mock.calls.length === 1)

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

test('a stale lock does not take the uncommitted changes of the worktree with it', async () => {
  const path = join(repo.root, 'dirty')
  repo.git('worktree', 'add', path, '-b', 'dirty')
  await Bun.write(join(path, 'new.txt'), 'x')
  repo.git('worktree', 'lock', path, '--reason', `(pid ${await deadPid()} start Tue)`)

  await clean({ yes: true })

  assert.deepEqual(branches(), ['main', 'dirty'])
  assert.equal(process.exitCode, 1)
})
