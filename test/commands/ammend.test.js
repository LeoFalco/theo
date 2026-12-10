// @ts-check

import assert from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'bun:test'
import amend from '../../src/commands/ammend/index.js'

test('should refuse to amend a branch with no commit of its own', async () => {
  const originalCwd = process.cwd()
  const root = mkdtempSync(join(tmpdir(), 'amend-'))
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
    const head = git('rev-parse', 'HEAD')
    process.chdir(dir)

    await assert.rejects(amend.action(), /No commit of feat to amend/)

    assert.equal(git('rev-parse', 'HEAD'), head)
  } finally {
    process.chdir(originalCwd)
    rmSync(root, { recursive: true, force: true })
  }
})
