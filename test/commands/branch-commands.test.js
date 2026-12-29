// @ts-check

import assert from 'node:assert'
import { join } from 'node:path'
import { afterEach, beforeEach, spyOn, test } from 'bun:test'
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

function advanceMain() {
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

test('a tag named after the branch does not get in the way', async () => {
  repo.git('tag', 'feat')
  repo.commit('a.txt')
  await push()
  assert.equal(repo.remoteGit('rev-parse', 'refs/heads/feat'), repo.git('rev-parse', 'HEAD'))

  await homolog()
  assert.equal(repo.remoteGit('log', '--format=%s', 'main..homolog'), 'a.txt')
  assert.equal(repo.git('symbolic-ref', 'HEAD'), 'refs/heads/feat')
})

test('rebase --push updates the base and puts the branch on top of it', async () => {
  repo.commit('a.txt')
  repo.git('checkout', 'main')
  repo.commit('unpushed.txt')
  repo.git('checkout', 'feat')
  advanceMain()

  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await rebase({ push: true })
    assert.ok(!warn.mock.calls.some(([message]) => /lost local commits/.test(message)), 'no commit was lost')
  } finally {
    warn.mockRestore()
  }

  assert.equal(repo.git('rev-parse', 'feat~1'), repo.git('rev-parse', 'main'))
  assert.equal(repo.git('rev-parse', 'main~1'), repo.remoteGit('rev-parse', 'main'))
  assert.equal(repo.remoteGit('rev-parse', 'feat'), repo.git('rev-parse', 'feat'))
})

test('rebase updates a base checked out in another worktree', async () => {
  repo.git('worktree', 'add', join(repo.root, 'wt'), 'main')
  repo.commit('a.txt')
  advanceMain()

  await rebase({})

  assert.equal(repo.git('rev-parse', 'main'), repo.remoteGit('rev-parse', 'main'))
  assert.equal(repo.git('rev-parse', 'feat~1'), repo.git('rev-parse', 'main'))
})

test('rebase keeps an unpushed merge of the base when origin has nothing new', async () => {
  repo.commit('a.txt')
  repo.git('checkout', 'main')
  repo.git('merge', '--no-ff', '-m', 'merge', 'feat')
  const main = repo.git('rev-parse', 'main')

  await rebase({})

  assert.equal(repo.git('rev-parse', 'main'), main)
})

test('rebase tells where the base was when origin rewrote it', async () => {
  repo.git('checkout', 'main')
  repo.commit('mine.txt')
  repo.git('push', 'origin', 'main')
  const main = repo.git('rev-parse', 'main')
  const colleague = repo.clone()
  colleague('reset', '--hard', 'HEAD~1')
  colleague('commit', '--allow-empty', '-m', 'rewritten')
  colleague('push', '--force', 'origin', 'main')
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await rebase({})
    assert.match(warn.mock.calls.flat().join(' '), new RegExp(main))
  } finally {
    warn.mockRestore()
  }
  assert.equal(repo.git('rev-parse', 'main'), repo.remoteGit('rev-parse', 'main'))
})

test('a base that conflicts with origin is left as it was, on the same branch', async () => {
  repo.commit('a.txt')
  repo.git('checkout', 'main')
  repo.commit('shared.txt', 'theirs')
  repo.git('push', 'origin', 'main')
  repo.git('reset', '--hard', 'HEAD~1')
  repo.git('update-ref', '-d', 'refs/remotes/origin/main')
  repo.git('reflog', 'expire', '--expire=now', '--all')
  repo.commit('shared.txt', 'ours')
  const main = repo.git('rev-parse', 'main')
  repo.git('checkout', 'feat')

  await assert.rejects(rebase({}), /Could not update main/)

  assert.equal(repo.git('rev-parse', 'main'), main)
  assert.equal(repo.git('status', '--porcelain', '--branch'), '## feat')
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
  assert.equal(
    repo.remoteGit('for-each-ref', '--format=%(refname)', 'refs/heads/feat', 'refs/tags/feat'),
    'refs/heads/feat\nrefs/tags/feat'
  )

  await del('origin/feat', { remote: true })
  assert.equal(repo.remoteGit('for-each-ref', 'refs/heads/feat', 'refs/tags/feat'), '')
})
