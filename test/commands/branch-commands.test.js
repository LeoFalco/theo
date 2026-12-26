// @ts-check

import assert from 'node:assert'
import { afterEach, beforeEach, test } from 'bun:test'
import { action as amend } from '../../src/commands/amend/index.js'
import { action as del } from '../../src/commands/delete/index.js'
import { action as homolog } from '../../src/commands/homolog/index.js'
import { action as push } from '../../src/commands/push/index.js'
import { action as rebase } from '../../src/commands/rebase/index.js'
import { createRepo } from '../helpers/repo.js'

/** @type {ReturnType<typeof createRepo>} */
let repo

beforeEach(() => {
  repo = createRepo()
  repo.git('checkout', '-b', 'feat')
})
afterEach(() => repo.cleanup())

/** Moves origin/main ahead of the local one. */
function advanceMain () {
  const colleague = repo.clone()
  colleague('commit', '--allow-empty', '-m', 'main moved')
  colleague('push', 'origin', 'main')
}

test('amend refuses a branch with no commit of its own', async () => {
  const head = repo.git('rev-parse', 'HEAD')
  await assert.rejects(amend(), /No commit of feat to amend/)
  assert.equal(repo.git('rev-parse', 'HEAD'), head)
})

test('amend adds the pending changes to the last commit and updates the remote', async () => {
  repo.commit('a.txt')
  await push()
  await Bun.write('b.txt', 'b')

  await amend()

  assert.equal(repo.git('rev-list', '--count', 'main..feat'), '1')
  assert.equal(repo.remoteGit('ls-tree', '--name-only', 'feat'), 'a.txt\nb.txt\nbase.txt')
})

test('push does not overwrite the commits a colleague pushed after the last fetch', async () => {
  repo.commit('a.txt')
  await push()
  const colleague = repo.clone()
  colleague('checkout', 'feat')
  colleague('commit', '--allow-empty', '-m', 'theirs')
  colleague('push', 'origin', 'feat')
  repo.git('commit', '--amend', '-m', 'mine')

  await assert.rejects(push(), /stale info/)
  // a fetch of the editor must not make the overwrite acceptable
  repo.git('fetch')
  await assert.rejects(push(), /remote ref updated since checkout/)
  assert.equal(repo.remoteGit('log', '-1', '--format=%s', 'feat'), 'theirs')
})

test('rebase --push updates the base and puts the branch on top of it', async () => {
  repo.commit('a.txt')
  advanceMain()

  await rebase({ push: true })

  assert.equal(repo.git('rev-parse', 'feat~1'), repo.remoteGit('rev-parse', 'main'))
  assert.equal(repo.git('rev-parse', 'main'), repo.remoteGit('rev-parse', 'main'))
  assert.equal(repo.remoteGit('rev-parse', 'feat'), repo.git('rev-parse', 'feat'))
})

test('rebase --push leaves the branch of someone else on the machine, unless forced', async () => {
  repo.commit('a.txt')
  repo.git('commit', '--amend', '--no-edit', '--author', 'Ana <ana@t>')

  await assert.rejects(rebase({ push: true }), /not the author/)
  assert.throws(() => repo.remoteGit('rev-parse', '--verify', 'feat'))

  await rebase({ push: true, force: true })
  assert.equal(repo.remoteGit('rev-parse', 'feat'), repo.git('rev-parse', 'feat'))
})

test('rebase deletes a branch already merged, whatever its name', async () => {
  repo.git('checkout', '-b', 'main-fix')
  repo.commit('a.txt')
  repo.git('push', 'origin', 'main-fix:main')
  // the base did not know the commit when the rebase started
  repo.git('update-ref', 'refs/remotes/origin/main', 'main')

  await rebase({})

  assert.equal(repo.git('rev-parse', '--abbrev-ref', 'HEAD'), 'main')
  assert.equal(repo.git('branch', '--list', 'main-fix'), '')
})

test('rebase keeps a branch just created from the base', async () => {
  advanceMain()
  await rebase({})
  assert.equal(repo.git('rev-parse', '--abbrev-ref', 'HEAD'), 'feat')
})

test('a detached HEAD is refused before anything changes', async () => {
  repo.git('checkout', '--detach')
  repo.commit('a.txt')
  const head = repo.git('rev-parse', 'HEAD')

  for (const command of [() => rebase({ push: true }), homolog, push, amend]) {
    await assert.rejects(command(), /HEAD is detached/)
  }

  assert.equal(repo.git('rev-parse', 'HEAD'), head)
  assert.equal(repo.remoteGit('for-each-ref', '--format=%(refname)'), 'refs/heads/main')
})

test('delete removes the local branch and tag, and the remote ones only with --remote', async () => {
  repo.git('tag', 'feat')
  repo.git('push', 'origin', 'refs/heads/feat', 'refs/tags/feat')

  await del('feat', {})
  assert.equal(repo.git('for-each-ref', 'refs/heads/feat', 'refs/tags/feat'), '')
  assert.equal(repo.remoteGit('for-each-ref', '--format=%(refname)', 'refs/heads/feat', 'refs/tags/feat'), 'refs/heads/feat\nrefs/tags/feat')

  await del('origin/feat', { remote: true })
  assert.equal(repo.remoteGit('for-each-ref', 'refs/heads/feat', 'refs/tags/feat'), '')
})
