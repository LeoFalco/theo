// @ts-check

import assert from 'node:assert'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'bun:test'
import homolog, { pendingCommits } from '../../src/commands/homolog/index.js'

test('should keep only the commits not yet applied, in order', () => {
  assert.deepEqual(pendingCommits('- aaa\n+ bbb\n- ccc\n+ ddd'), ['bbb', 'ddd'])
})

test('should return nothing when every commit is already applied', () => {
  assert.deepEqual(pendingCommits('- aaa'), [])
  assert.deepEqual(pendingCommits(''), [])
})

test('should abort a conflicting rebase of homolog and return to the initial branch', async () => {
  const originalCwd = process.cwd()
  const root = mkdtempSync(join(tmpdir(), 'homolog-'))
  const remote = join(root, 'remote.git')
  const dir = join(root, 'work')
  /** @param {string[]} args */
  const git = (...args) => {
    const result = Bun.spawnSync(['git', ...args], { cwd: dir })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    return result.stdout.toString().trim()
  }
  /** @param {string} content */
  const commit = (content) => {
    writeFileSync(join(dir, 'file.txt'), content)
    git('commit', '-am', content)
  }

  try {
    Bun.spawnSync(['git', 'init', '--bare', '-b', 'main', remote])
    Bun.spawnSync(['git', 'init', '-b', 'main', dir])
    git('config', 'user.name', 't')
    git('config', 'user.email', 't@t')
    writeFileSync(join(dir, 'file.txt'), 'base')
    git('add', 'file.txt')
    git('commit', '-m', 'base')
    git('remote', 'add', 'origin', remote)
    git('checkout', '-b', 'homolog')
    commit('homolog')
    git('push', 'origin', 'main', 'homolog')
    git('checkout', 'main')
    commit('main')
    git('push', 'origin', 'main')
    git('checkout', '-b', 'feat')
    git('branch', '-D', 'homolog')
    process.chdir(dir)

    await assert.rejects(homolog.action(), /nothing was pushed/)

    assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'feat')
    assert.equal(existsSync(join(dir, '.git', 'rebase-merge')), false)
    assert.equal(git('--git-dir', remote, 'rev-parse', 'homolog'), git('rev-parse', 'homolog'))
  } finally {
    process.chdir(originalCwd)
    rmSync(root, { recursive: true, force: true })
  }
})

test('should create homolog on the remote when it does not exist yet', async () => {
  const originalCwd = process.cwd()
  const root = mkdtempSync(join(tmpdir(), 'homolog-'))
  const remote = join(root, 'remote.git')
  const dir = join(root, 'work')
  /** @param {string[]} args */
  const git = (...args) => {
    const result = Bun.spawnSync(['git', ...args], { cwd: dir })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    return result.stdout.toString().trim()
  }

  try {
    Bun.spawnSync(['git', 'init', '--bare', '-b', 'main', remote])
    Bun.spawnSync(['git', 'init', '-b', 'main', dir])
    git('config', 'user.name', 't')
    git('config', 'user.email', 't@t')
    writeFileSync(join(dir, 'file.txt'), 'base')
    git('add', 'file.txt')
    git('commit', '-m', 'base')
    git('remote', 'add', 'origin', remote)
    git('push', 'origin', 'main')
    git('checkout', '-b', 'feat')
    writeFileSync(join(dir, 'file.txt'), 'feat')
    git('commit', '-am', 'feat')
    process.chdir(dir)

    await homolog.action()

    assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'feat')
    assert.equal(git('--git-dir', remote, 'log', '-1', '--format=%s', 'homolog'), 'feat')
  } finally {
    process.chdir(originalCwd)
    rmSync(root, { recursive: true, force: true })
  }
})
