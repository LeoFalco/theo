// @ts-check

import assert from 'node:assert'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, test } from 'bun:test'
import { listWorkTrees, removableWorkTrees } from '../../src/core/worktrees.js'
import { createRepo } from '../helpers/repo.js'

/** @type {ReturnType<typeof createRepo>} */
let repo

beforeEach(() => {
  repo = createRepo()
  repo.git('worktree', 'add', join(repo.root, 'wt'), '-b', 'feat')
  repo.git('worktree', 'add', '--detach', join(repo.root, 'other one'))
  repo.git('worktree', 'lock', join(repo.root, 'other one'), '--reason', 'in use')
})
afterEach(() => repo.cleanup())

test('only the worktrees that are neither the main nor the current one are removable', async () => {
  mkdirSync(join(repo.root, 'wt', 'sub'))
  process.chdir(join(repo.root, 'wt', 'sub'))

  const workTrees = await listWorkTrees()
  const [removable, ...others] = removableWorkTrees(workTrees)

  assert.deepEqual(workTrees.filter((workTree) => workTree.isMain || workTree.isCurrent).map(({ branch }) => branch), ['main', 'feat'])
  assert.deepEqual(others, [])
  assert.deepEqual({ ...removable, path: resolve(removable.path) }, { path: join(repo.root, 'other one'), branch: undefined, isMain: false, isCurrent: false, locked: true, lockReason: 'in use' })
})

test('nothing is removable when the current worktree is unknown', async () => {
  const workTrees = (await listWorkTrees()).map((workTree) => ({ ...workTree, isCurrent: false }))
  assert.deepEqual(removableWorkTrees(workTrees), [])
})
