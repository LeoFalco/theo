// @ts-check

import assert from 'node:assert'
import { join } from 'node:path'
import { afterEach, beforeEach, mock, test } from 'bun:test'
import { clean } from '../../src/commands/repo/index.js'
import { listLocalBranches } from '../../src/commands/repo/local-branches.js'
import { mergeStateAgainst } from '../../src/commands/repo/merge-state.js'
import { deleteRemoteBranches, forcePushBranches } from '../../src/core/git.js'
import { answerPrompts } from '../helpers/prompt.js'
import { createRepo } from '../helpers/repo.js'
import { fakeSpawn } from '../helpers/spawn.js'

/** @type {ReturnType<typeof createRepo>} */
let repo

beforeEach(() => {
  repo = createRepo()
  repo.git('checkout', '-b', 'feat')
  repo.commit('a.txt')
  repo.commit('b.txt')
  repo.git('checkout', 'main')
})
afterEach(() => {
  mock.restore()
  repo.cleanup()
  process.exitCode = 0
})

const mergeState = async (/** @type {string} */ branch) => (await mergeStateAgainst('main'))(branch)

test('a squash merge of several commits is merged', async () => {
  repo.git('merge', '--squash', 'feat')
  repo.git('commit', '-m', 'feat (#1)')
  repo.commit('later.txt')
  assert.deepEqual(await mergeState('feat'), { state: 'merged' })
})

test('a branch with commits after the squash merge is not merged', async () => {
  repo.git('merge', '--squash', 'feat')
  repo.git('commit', '-m', 'feat (#1)')
  repo.git('checkout', 'feat')
  repo.commit('c.txt')
  assert.deepEqual(await mergeState('feat'), { state: 'unmerged', commits: 3 })
})

test('a branch without commits of its own is never merged', async () => {
  repo.git('branch', 'old')
  repo.commit('second.txt')
  repo.git('branch', 'fresh')
  repo.git('merge', '--no-ff', '-m', 'merge feat', 'feat')
  assert.deepEqual(await mergeState('fresh'), { state: 'no-own-commits' })
  assert.deepEqual(await mergeState('old'), { state: 'no-own-commits' })
  assert.deepEqual(await mergeState('feat'), { state: 'merged' })
})

test('a merged branch that gets a commit after the base was read is not merged', async () => {
  repo.git('merge', '--no-ff', '-m', 'merge feat', 'feat')
  const mergeStateOf = await mergeStateAgainst('main')
  assert.deepEqual(await mergeStateOf('feat'), { state: 'merged' })

  repo.git('checkout', 'feat')
  repo.commit('late.txt')
  assert.deepEqual(await mergeStateOf('feat'), { state: 'unmerged', commits: 1 })
})

test('a git failure is unknown, never merged', async () => {
  assert.deepEqual(await mergeState('missing'), { state: 'unknown' })

  fakeSpawn(command => (command[1] === 'cherry' ? { exitCode: 1 } : undefined))
  assert.deepEqual(await mergeState('feat'), { state: 'unknown' })
})

test('listLocalBranches flags a branch that is behind its own remote, with or without upstream', async () => {
  repo.git('push', '-u', 'origin', 'feat')
  repo.git('push', 'origin', 'feat:no-upstream')
  repo.git('branch', '-f', 'feat', 'feat~1')
  repo.git('branch', '--no-track', 'no-upstream', 'feat')

  const branches = new Map((await listLocalBranches()).map(branch => [branch.name, branch]))

  assert.equal(branches.get('feat')?.behind, true)
  assert.equal(branches.get('no-upstream')?.behind, true)
  assert.equal(branches.get('main')?.behind, false)
  assert.equal(branches.get('feat')?.author, 't@t')
})

test('listLocalBranches reads a commit whose author has no e-mail', async () => {
  repo.git('checkout', '-b', 'zz')
  repo.git('commit', '--allow-empty', '-m', 'x', '--author', 'Ana <>')
  assert.equal((await listLocalBranches()).find(({ name }) => name === 'zz')?.author, '')
})

test('forcePushBranches reports a branch updated on the remote after the fetch as rejected, not overwritten', async () => {
  repo.git('push', '-u', 'origin', 'feat')
  const planned = repo.git('rev-parse', 'feat')
  const colleague = repo.clone()
  colleague('push', '--force', 'origin', 'origin/main:refs/heads/feat')
  repo.git('branch', '-f', 'feat', 'feat~1')
  repo.git('branch', 'fresh', 'main')

  // a fetch after the plan must not make the overwrite acceptable
  repo.git('fetch')

  const rejected = await forcePushBranches(
    new Map([
      ['feat', planned],
      ['fresh', '']
    ])
  )

  assert.match(rejected.get('feat') ?? '', /stale info/)
  assert.equal(rejected.has('fresh'), false)
  assert.equal(repo.remoteGit('rev-parse', 'feat'), repo.git('rev-parse', 'main'))
})

test('deleteRemoteBranches rejects every branch when the remote cannot be reached', async () => {
  repo.git('remote', 'set-url', 'origin', join(repo.root, 'missing.git'))
  assert.deepEqual([...(await deleteRemoteBranches(['feat', 'main'])).keys()], ['feat', 'main'])
})

test('repo clean does not take the state of a branch from a tag of the same name', async () => {
  repo.git('checkout', '-b', 'tagged')
  repo.commit('merged.txt')
  repo.git('checkout', 'main')
  repo.git('merge', '--no-ff', '-m', 'merge', 'tagged')
  repo.git('push', 'origin', 'main')
  repo.git('tag', 'feat', 'tagged')

  await clean({ yes: true })

  assert.equal(repo.git('log', '-1', '--format=%s', 'refs/heads/feat'), 'b.txt')
  assert.equal(repo.remoteGit('rev-parse', 'refs/heads/feat'), repo.git('rev-parse', 'refs/heads/feat'))
})

test('repo clean rebases, deletes what was merged and keeps the rest', async () => {
  const { git, commit, remoteGit } = repo
  const branchFrom = (/** @type {string} */ name, /** @type {string} */ file, content = file) => {
    git('checkout', '-b', name, 'main')
    commit(file, content)
  }
  branchFrom('conflicting', 'shared.txt', 'theirs')
  branchFrom('foreign', 'foreign.txt')
  git('commit', '--amend', '--no-edit', '--author', 'Ana <ana@t>')
  branchFrom('behind', 'behind.txt')
  commit('behind-2.txt')
  git('push', 'origin', 'behind')
  git('reset', '--hard', 'HEAD~1')
  branchFrom('develop', 'develop.txt')
  git('worktree', 'add', join(repo.root, 'wt'), '-b', 'in-worktree', 'foreign')
  git('worktree', 'add', join(repo.root, 'dirty'), '-b', 'in-dirty', 'main')
  await Bun.write(join(repo.root, 'dirty', 'new.txt'), 'x')
  git('checkout', '-b', 'squashed', 'main')
  commit('s.txt')
  git('checkout', 'main')
  const before = new Map(
    ['conflicting', 'behind', 'develop', 'in-worktree'].map(name => [name, git('rev-parse', name)])
  )
  git('merge', '--squash', 'squashed')
  git('commit', '-m', 'squashed (#1)')
  commit('shared.txt', 'ours')
  git('push', 'origin', 'main')
  git('checkout', 'feat')

  await clean({ yes: true })

  assert.equal(process.exitCode, 1, 'a branch conflicted and a worktree is dirty')
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'feat')
  assert.equal(git('rev-parse', 'feat~2'), git('rev-parse', 'main'))
  assert.equal(remoteGit('rev-parse', 'feat'), git('rev-parse', 'feat'))
  assert.equal(git('rev-parse', 'foreign~1'), git('rev-parse', 'main'))
  assert.throws(() => remoteGit('rev-parse', '--verify', 'foreign'))
  assert.equal(git('branch', '--list', 'squashed'), '')
  for (const [name, sha] of before) assert.equal(git('rev-parse', name), sha, name)
  assert.equal(git('worktree', 'list').split('\n').length, 2, 'only the dirty worktree stays')
})

test('repo clean offers the merged remote branches that are not shared and deletes the picked ones', async () => {
  for (const name of ['develop', 'done', 'kept']) {
    repo.git('checkout', '-b', name, 'main')
    repo.commit(`${name}.txt`)
    repo.git('push', 'origin', name)
  }
  repo.git('checkout', 'main')
  for (const name of ['develop', 'done', 'kept']) repo.git('merge', '--no-ff', '-m', name, name)
  repo.git('push', 'origin', 'main')
  /** @type {string[]} */
  let offered = []
  answerPrompts(({ choices }) => {
    offered = choices.map((/** @type {{ value: string }} */ { value }) => value)
    return ['done']
  })

  await clean({ yes: true, baseBranch: 'main' })

  assert.equal(process.exitCode || 0, 0)
  assert.deepEqual(offered, ['done', 'kept'])
  assert.equal(repo.remoteGit('branch', '--list', 'done'), '')
  assert.notEqual(repo.remoteGit('branch', '--list', 'kept'), '')
})
