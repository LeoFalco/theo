// @ts-check

import assert from 'node:assert'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'bun:test'
import { action as homolog } from '../../src/commands/homolog/index.js'
import { createRepo } from '../helpers/repo.js'
import { fakeSpawn } from '../helpers/spawn.js'

/** @type {ReturnType<typeof createRepo>} */
let repo

beforeEach(() => {
  repo = createRepo()
})
afterEach(() => repo.cleanup())

test('should abort a conflicting rebase of homolog and return to the initial branch', async () => {
  repo.git('checkout', '-b', 'homolog')
  repo.commit('file.txt', 'homolog')
  repo.git('push', 'origin', 'homolog')
  const pushed = repo.git('rev-parse', 'homolog')
  repo.git('checkout', 'main')
  repo.commit('file.txt', 'main')
  repo.git('push', 'origin', 'main')
  repo.git('checkout', '-b', 'feat')

  await assert.rejects(homolog(), /nothing was pushed/)

  assert.equal(repo.git('rev-parse', '--abbrev-ref', 'HEAD'), 'feat')
  assert.equal(existsSync(join(repo.dir, '.git', 'rebase-merge')), false)
  assert.equal(repo.remoteGit('rev-parse', 'homolog'), pushed)
})

test('should find homolog from a clone of a single branch', async () => {
  repo.git('push', 'origin', 'main:homolog')
  repo.git('config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main')
  repo.git('update-ref', '-d', 'refs/remotes/origin/homolog')
  repo.git('checkout', '-b', 'feat')
  repo.commit('a.txt')

  await homolog()

  assert.equal(repo.remoteGit('log', '--format=%s', 'main..homolog'), 'a.txt')
})

test('should create homolog, then add to it only the commits it does not have', async () => {
  repo.git('checkout', '-b', 'feat')
  repo.commit('a.txt')
  await homolog()
  repo.commit('b.txt')
  repo.commit('c.txt')

  await homolog()

  assert.equal(repo.git('rev-parse', '--abbrev-ref', 'HEAD'), 'feat')
  assert.equal(repo.remoteGit('log', '--reverse', '--format=%s', 'main..homolog'), 'a.txt\nb.txt\nc.txt')
})

test('should leave the commits of a local homolog alone', async () => {
  repo.git('checkout', '-b', 'homolog')
  repo.commit('local.txt')
  const local = repo.git('rev-parse', 'homolog')
  repo.git('checkout', '-b', 'feat', 'main')
  repo.commit('a.txt')

  await homolog()

  assert.equal(repo.git('rev-parse', 'homolog'), local)
  assert.equal(repo.remoteGit('log', '--format=%s', 'main..homolog'), 'a.txt')
})

test('does not overwrite a homolog pushed while it was being rebuilt', async () => {
  repo.git('push', 'origin', 'main:homolog')
  const colleague = repo.clone()
  colleague('commit', '--allow-empty', '-m', 'theirs')
  repo.git('checkout', '-b', 'feat')
  repo.commit('a.txt')
  const { restore } = fakeSpawn((command) => {
    if (command[1] === 'push') colleague('push', 'origin', 'HEAD:homolog')
    return undefined
  })
  try {
    await assert.rejects(homolog(), /Someone else pushed homolog/)
  } finally {
    restore()
  }
  assert.equal(repo.remoteGit('log', '-1', '--format=%s', 'homolog'), 'theirs')
})
