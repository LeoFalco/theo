// @ts-check

import assert from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'bun:test'
import { NO_OWN_COMMITS, countUnmergedCommits, listFirstParents, listLocalBranches, pushRefs } from '../../src/commands/repo-clean/index.js'
import { isProtectedBranch } from '../../src/core/default-branch.js'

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

test('countUnmergedCommits never treats a branch without commits of its own as merged', async () => {
  commitFile('second.txt')
  git('branch', 'old', 'HEAD~1')
  git('branch', 'fresh')
  commitFile('later.txt')
  assert.equal(await countUnmergedCommits('fresh', 'main'), NO_OWN_COMMITS)
  assert.equal(await countUnmergedCommits('old', 'main'), NO_OWN_COMMITS)
})

test('countUnmergedCommits treats a branch merged with a merge commit as merged', async () => {
  git('branch', 'fresh')
  git('merge', '--no-ff', '-m', 'merge feat', 'feat')
  assert.equal(await countUnmergedCommits('feat', 'main'), 0)
  assert.equal(await countUnmergedCommits('fresh', 'main', await listFirstParents('main')), NO_OWN_COMMITS)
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
    assert.equal(branches.find((b) => b.name === 'feat')?.author, 't@t')
  } finally {
    rmSync(remote, { recursive: true, force: true })
  }
})

test('pushRefs reports a branch updated on the remote after the fetch as rejected, not overwritten', async () => {
  const remote = mkdtempSync(join(tmpdir(), 'repo-clean-remote-'))
  const colleague = mkdtempSync(join(tmpdir(), 'repo-clean-colleague-'))
  try {
    Bun.spawnSync(['git', 'init', '--bare', remote])
    git('remote', 'add', 'origin', remote)
    git('push', '-u', 'origin', 'feat', 'main')
    // a colleague's push from another clone: a push by url from this repo would update origin/feat too
    Bun.spawnSync(['git', 'clone', '-q', remote, colleague])
    const pushed = Bun.spawnSync(['git', 'push', '--force', 'origin', 'origin/main:refs/heads/feat'], { cwd: colleague })
    if (pushed.exitCode !== 0) throw new Error(pushed.stderr.toString())
    git('branch', '-f', 'feat', 'feat~1')
    git('branch', 'fresh', 'main')

    const rejected = await pushRefs(['--force-with-lease', 'feat', 'fresh'])

    assert.match(rejected.get('feat') ?? '', /stale info/)
    assert.equal(rejected.has('fresh'), false)
    const revParse = (/** @type {string[]} */ ...args) => Bun.spawnSync(['git', ...args], { cwd: dir }).stdout.toString().trim()
    assert.equal(revParse('--git-dir', remote, 'rev-parse', 'feat'), revParse('rev-parse', 'main'))
  } finally {
    rmSync(remote, { recursive: true, force: true })
    rmSync(colleague, { recursive: true, force: true })
  }
})

test('isProtectedBranch covers the shared branches and wiki/, not feature branches', () => {
  for (const branch of ['main', 'master', 'develop', 'qa', 'production', 'staging', 'homolog', 'preview', 'development', 'wiki/master']) {
    assert.equal(isProtectedBranch(branch), true, branch)
  }
  assert.equal(isProtectedBranch('feat/qa'), false)
})
