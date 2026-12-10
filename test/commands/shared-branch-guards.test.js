// @ts-check

import assert from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'bun:test'
import amend from '../../src/commands/amend/index.js'
import del from '../../src/commands/delete/index.js'
import preview from '../../src/commands/preview/index.js'
import push from '../../src/commands/push/index.js'

const originalCwd = process.cwd()
const root = mkdtempSync(join(tmpdir(), 'guards-'))
const remote = join(root, 'remote.git')
const dir = join(root, 'work')
/** @param {string[]} args */
const git = (...args) => {
  const result = Bun.spawnSync(['git', ...args], { cwd: dir })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

beforeAll(() => {
  Bun.spawnSync(['git', 'init', '--bare', '-b', 'trunk', remote])
  Bun.spawnSync(['git', 'init', '-b', 'trunk', dir])
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  writeFileSync(join(dir, 'file.txt'), 'base')
  git('add', 'file.txt')
  git('commit', '-m', 'base')
  git('remote', 'add', 'origin', remote)
  git('push', 'origin', 'trunk')
  git('checkout', '-b', 'develop')
  process.chdir(dir)
})

afterAll(() => {
  process.chdir(originalCwd)
  rmSync(root, { recursive: true, force: true })
})

test('preview should refuse to force-push to a shared branch', async () => {
  await assert.rejects(preview.action('develop'), /shared branch develop/)
  await assert.rejects(preview.action('main'), /shared branch main/)
  // trunk is not in the protected list: only the default branch check refuses it
  await assert.rejects(preview.action('trunk'), /shared branch trunk/)
  assert.equal(git('ls-remote', 'origin', 'refs/heads/develop'), '')
})

test('preview should still push to its own preview branch', async () => {
  await preview.action(undefined)
  assert.equal(git('ls-remote', 'origin', 'refs/heads/preview').split('\t')[0], git('rev-parse', 'HEAD'))
})

test('delete should refuse a shared branch', async () => {
  await assert.rejects(del.action('develop', {}), /shared branch develop/)
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'develop')
})

test('push should refuse a shared branch', async () => {
  await assert.rejects(push.action(), /shared branch develop/)
})

test('amend should refuse a shared branch', async () => {
  await assert.rejects(amend.action(), /shared branch develop/)
})
