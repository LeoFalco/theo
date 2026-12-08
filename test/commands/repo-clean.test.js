// @ts-check

import assert from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'bun:test'
import { countUnmergedCommits, listLocalBranches } from '../../src/commands/repo-clean/index.js'

const originalCwd = process.cwd()
let dir = ''

/** @param {string[]} args */
function git (...args) {
  const result = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
}

/** @param {string} name */
function commitFile (name) {
  writeFileSync(join(dir, name), name)
  git('add', name)
  git('commit', '-m', name)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'repo-clean-'))
  git('init', '-b', 'main')
  commitFile('base.txt')
  git('checkout', '-b', 'feat')
  commitFile('a.txt')
  commitFile('b.txt')
  git('checkout', 'main')
  process.chdir(dir)
})

afterEach(() => {
  process.chdir(originalCwd)
  rmSync(dir, { recursive: true, force: true })
})

test('countUnmergedCommits counts the commits of a branch not merged yet', async () => {
  assert.equal(await countUnmergedCommits('feat', 'main'), 2)
})

test('countUnmergedCommits treats a squash merge of several commits as merged', async () => {
  git('merge', '--squash', 'feat')
  git('commit', '-m', 'feat (#1)')
  commitFile('later.txt')
  assert.equal(await countUnmergedCommits('feat', 'main'), 0)
})

test('countUnmergedCommits keeps a branch with commits after the squash merge', async () => {
  git('merge', '--squash', 'feat')
  git('commit', '-m', 'feat (#1)')
  git('checkout', 'feat')
  commitFile('c.txt')
  git('checkout', 'main')
  assert.equal(await countUnmergedCommits('feat', 'main'), 3)
})

test('countUnmergedCommits returns null when git fails, never 0', async () => {
  assert.equal(await countUnmergedCommits('missing', 'main'), null)
})

test('listLocalBranches flags a branch that is behind its own remote', async () => {
  const remote = mkdtempSync(join(tmpdir(), 'repo-clean-remote-'))
  try {
    Bun.spawnSync(['git', 'init', '--bare', remote])
    git('remote', 'add', 'origin', remote)
    git('push', '-u', 'origin', 'feat', 'main')
    git('branch', '-f', 'feat', 'feat~1')
    git('push', 'origin', 'refs/remotes/origin/feat:refs/heads/no-upstream')
    git('branch', 'no-upstream', 'feat')

    const branches = await listLocalBranches()

    assert.equal(branches.find((b) => b.name === 'feat')?.behind, true)
    assert.equal(branches.find((b) => b.name === 'no-upstream')?.behind, true)
    assert.equal(branches.find((b) => b.name === 'main')?.behind, false)
  } finally {
    rmSync(remote, { recursive: true, force: true })
  }
})
