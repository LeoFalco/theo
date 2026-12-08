// @ts-check

import assert from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'bun:test'
import { extractLockPid, findCurrentWorkTree, isProcessAlive, listWorkTrees } from '../../src/core/worktrees.js'

test('extractLockPid extracts the pid from a claude session lock reason', () => {
  const reason = 'claude session sunny-pondering-meadow (pid 8968 start Tue Aug 25 11:38:31 2026)'
  assert.equal(extractLockPid(reason), 8968)
})

test('extractLockPid returns undefined when there is no pid in the reason', () => {
  assert.equal(extractLockPid('manually locked, do not remove'), undefined)
  assert.equal(extractLockPid(undefined), undefined)
  assert.equal(extractLockPid(''), undefined)
})

test('isProcessAlive returns true for the current process', () => {
  assert.equal(isProcessAlive(process.pid), true)
})

test('isProcessAlive returns false for a pid that does not exist', () => {
  // PIDs are 16-bit on most platforms; this is well past any real process.
  assert.equal(isProcessAlive(999999), false)
})

test('findCurrentWorkTree finds the worktree from one of its subfolders', async () => {
  const originalCwd = process.cwd()
  const dir = mkdtempSync(join(tmpdir(), 'worktrees-'))
  const git = (/** @type {string[]} */ ...args) => {
    const result = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: join(dir, 'main') })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  }
  try {
    mkdirSync(join(dir, 'main'))
    git('init', '-b', 'main')
    git('commit', '--allow-empty', '-m', 'base')
    git('worktree', 'add', join(dir, 'wt'), '-b', 'feat')
    mkdirSync(join(dir, 'wt', 'sub'))
    process.chdir(join(dir, 'wt', 'sub'))

    const workTrees = await listWorkTrees()
    const current = await findCurrentWorkTree(workTrees)

    assert.equal(current, workTrees[1])
    assert.equal(current?.branch, 'feat')
  } finally {
    process.chdir(originalCwd)
    rmSync(dir, { recursive: true, force: true })
  }
})
