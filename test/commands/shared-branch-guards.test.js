// @ts-check

import assert from 'node:assert'
import { afterEach, beforeEach, test } from 'bun:test'
import { action as amend } from '../../src/commands/amend/index.js'
import { action as del } from '../../src/commands/delete/index.js'
import { action as preview } from '../../src/commands/preview/index.js'
import { action as push } from '../../src/commands/push/index.js'
import { action as rebase } from '../../src/commands/rebase/index.js'
import { createRepo } from '../helpers/repo.js'

/** @type {ReturnType<typeof createRepo>} */
let repo

beforeEach(() => {
  repo = createRepo('trunk')
  repo.git('checkout', '-b', 'develop')
})
afterEach(() => repo.cleanup())

test('no command rewrites, force-pushes or deletes a shared branch', async () => {
  repo.commit('local.txt')
  const head = repo.git('rev-parse', 'HEAD')

  await assert.rejects(amend(), /shared branch develop/)
  await assert.rejects(push(), /shared branch develop/)
  await assert.rejects(rebase({ push: true }), /shared branch develop/)
  await assert.rejects(del('develop', { remote: true }), /shared branch develop/)
  await assert.rejects(preview('develop'), /shared branch develop/)

  assert.equal(repo.git('rev-parse', 'develop'), head)
  assert.equal(repo.git('ls-remote', 'origin', 'refs/heads/develop'), '')
})

test('the default branch is shared whatever its name', async () => {
  await assert.rejects(preview('trunk'), /shared branch trunk/)
  await assert.rejects(del('trunk', {}), /shared branch trunk/)
})

test('wiki branches are shared, a feature branch named after a shared one is not', async () => {
  await assert.rejects(preview('wiki/home'), /shared branch wiki\/home/)
  await preview('feat/qa')
  assert.equal(repo.remoteGit('rev-parse', 'feat/qa'), repo.git('rev-parse', 'HEAD'))
})

test('preview overwrites its own branch', async () => {
  repo.git('tag', '--no-sign', 'preview')
  repo.git('push', 'origin', 'refs/tags/preview')
  const tagged = repo.git('rev-parse', 'HEAD')
  await preview()
  repo.git('commit', '--amend', '-m', 'rewritten')
  await preview()
  assert.equal(repo.remoteGit('rev-parse', 'refs/heads/preview'), repo.git('rev-parse', 'HEAD'))
  assert.equal(repo.remoteGit('rev-parse', 'refs/tags/preview'), tagged, 'a tag of the same name is not touched')
})
