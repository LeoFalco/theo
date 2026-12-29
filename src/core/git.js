// @ts-check

import { UserError } from './errors.js'
import { $, run } from './exec.js'
import { success, warn } from './log.js'

/** @typedef {import('./worktrees.js').WorkTree} WorkTree */

/** @type {{ log: 'none' }} */
const QUIET = { log: 'none' }

export const GIT_CONCURRENCY = 8

/**
 * Branch default do origin. Pergunta ao servidor porque `refs/remotes/origin/HEAD` local fica
 * velho quando a default muda depois do clone, e o resultado decide o que é protegido de deleção.
 * `ls-remote --symref origin HEAD` traz só o HEAD, bem menos que `git remote show origin`.
 * @returns {Promise<string>}
 */
export async function resolveDefaultBranch() {
  const remote = await run(['git', 'ls-remote', '--symref', 'origin', 'HEAD'], QUIET)
  const match = remote.stdout.match(/^ref: refs\/heads\/(\S+)\s+HEAD/m)
  if (match) return match[1]

  const originHead = await run(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], QUIET)
  if (originHead.stdout.startsWith('origin/')) return originHead.stdout.slice('origin/'.length)

  return 'master'
}

/** Branches compartilhadas que nenhum comando rebaseia, sobrescreve ou deleta, além da default do remote. */
const SHARED_BRANCHES = [
  'master',
  'main',
  'develop',
  'staging',
  'homolog',
  'production',
  'qa',
  'development',
  'preview'
]

/**
 * @param {string} branch
 * @param {string} defaultBranch - from resolveDefaultBranch
 */
export function isSharedBranch(branch, defaultBranch) {
  return branch === defaultBranch || SHARED_BRANCHES.includes(branch) || branch.startsWith('wiki/')
}

/**
 * The guard of every command that rewrites, force-pushes or deletes a single branch.
 * @param {string} branch
 * @param {string} defaultBranch - from resolveDefaultBranch
 * @param {string} operation - what is being refused, e.g. `force-push`
 */
export function refuseSharedBranch(branch, defaultBranch, operation) {
  if (isSharedBranch(branch, defaultBranch)) {
    throw new UserError(`Refusing to ${operation} the shared branch ${branch}`)
  }
}

/** @returns {Promise<string>} the checked out branch */
export async function currentBranch() {
  // not `rev-parse --abbrev-ref`: it prints `heads/<branch>` when a tag has the same name
  const branch = await $(['git', 'branch', '--show-current'], QUIET)
  if (!branch) throw new UserError('HEAD is detached, check out a branch first')
  return branch
}

/** @returns {Promise<string>} */
export function headCommit() {
  return $(['git', 'rev-parse', 'HEAD'], QUIET)
}

/**
 * @param {string} ref - e.g. `refs/heads/main`, `refs/remotes/origin/main`
 * @returns {Promise<string>} its sha, empty when the ref does not exist
 */
export async function resolveRef(ref) {
  return (await run(['git', 'rev-parse', '--verify', '--quiet', ref], QUIET)).stdout
}

/**
 * Whether an author e-mail is the `user.email` of this machine. Without one nothing is: a branch of
 * unknown owner is never pushed.
 * @returns {Promise<(email: string) => boolean>}
 */
export async function ownAuthorFilter() {
  const me = (await run(['git', 'config', 'user.email'], QUIET)).stdout
  return email => me !== '' && email === me
}

/**
 * `git cherry` compares by patch-id, so a commit that got upstream by a squash or a rebase does not count.
 * @param {string} upstream
 * @param {string} head
 * @returns {Promise<string[]>} the commits of `head` whose patch is not on `upstream` yet, oldest first
 */
export async function commitsNotIn(upstream, head) {
  const cherry = await $(['git', 'cherry', upstream, head], QUIET)
  return cherry
    .split('\n')
    .filter((/** @type {string} */ line) => line.startsWith('+ '))
    .map((/** @type {string} */ line) => line.slice(2))
}

export async function assertCleanWorkingTree() {
  if (await $(['git', 'status', '--porcelain'], QUIET)) {
    throw new UserError('The working tree has uncommitted changes, commit or stash them first')
  }
}

/**
 * Moves a local branch to its fetched `origin/<branch>` without a checkout. Fails when the branch
 * has local commits or is checked out in a worktree.
 * @param {string} branch
 */
export function fastForward(branch) {
  return run(['git', 'fetch', '.', `origin/${branch}:${branch}`])
}

/**
 * Runs a git operation that stops half way on a conflict, undoing it when it fails.
 * @param {string[]} command - e.g. `['rebase', 'main']`
 * @param {{ cwd?: string }} [options]
 */
export async function applyOrAbort([operation, ...args], options) {
  const result = await run(['git', operation, ...args], options)
  if (!result.success) await run(['git', operation, '--abort'], options)
  return result
}

/**
 * Deixa a base igual ao que foi buscado do origin, esteja ela solta ou em uso em alguma worktree.
 * Commits locais da base são rebaseados, nunca viram merge commit.
 * @param {{ baseBranch: string, workTrees: WorkTree[], initialBranch: string }} params
 */
export async function updateBaseBranch({ baseBranch, workTrees, initialBranch }) {
  const workTree = workTrees.find(({ branch }) => branch === baseBranch)
  if (workTree) {
    // with --separate-git-dir git lists the git dir as the path of the main worktree
    await rebaseOnRemote(baseBranch, baseBranch === initialBranch ? undefined : workTree.path)
    return
  }

  if ((await fastForward(baseBranch)).success) return

  const checkout = await run(['git', 'checkout', baseBranch])
  if (!checkout.success) throw baseUpdateError(baseBranch, checkout.stderr)
  try {
    await rebaseOnRemote(baseBranch)
  } finally {
    await run(['git', 'checkout', initialBranch])
  }
}

/**
 * @param {string} baseBranch
 * @param {string} [cwd]
 */
async function rebaseOnRemote(baseBranch, cwd) {
  const local = `refs/heads/${baseBranch}`
  const remote = `refs/remotes/origin/${baseBranch}`
  // sem novidade no origin não há o que rebasear, e um merge local ainda não enviado seria desfeito
  if ((await run(['git', 'merge-base', '--is-ancestor', remote, local], QUIET)).success) return

  const before = await resolveRef(local)
  // `--fork-point` mantém o comportamento do `pull --rebase`
  const rebase = await applyOrAbort(['rebase', '--fork-point', `origin/${baseBranch}`], { cwd })
  if (!rebase.success) throw baseUpdateError(baseBranch, rebase.stderr)

  // o fork-point descarta os commits que já estiveram no origin e foram removidos de lá
  const dropped = await commitsNotIn(local, before)
  if (dropped.length > 0)
    warn(`${baseBranch} was rewritten on origin and lost local commits, its previous version is ${before}`)
}

/**
 * @param {string} baseBranch
 * @param {string} stderr
 */
function baseUpdateError(baseBranch, stderr) {
  return new UserError(
    `Could not update ${baseBranch}, fix it and run the command again\n${stderr || 'rebase conflict'}`
  )
}

/**
 * Any fetch, even one of the editor, refreshes the lease: --force-if-includes still notices the
 * commits of others that were fetched but never integrated.
 * @param {string} branch
 */
export function forcePush(branch) {
  return $([
    'git',
    'push',
    '-u',
    'origin',
    `refs/heads/${branch}`,
    '--force-with-lease',
    '--force-if-includes',
    '--no-verify'
  ])
}

/**
 * @param {string} pattern - e.g. `refs/heads`
 * @param {string[]} fields - of `git for-each-ref`, e.g. `objectname`, `authoremail:trim`
 * @returns {Promise<string[][]>} the values of the fields, one row per ref
 */
export async function listRefs(pattern, fields) {
  // %1f, unlike a tab, survives the trim of the output when the last fields are empty and cannot show up in a subject
  const format = fields.map(field => `%(${field})`).join('%1f')
  const output = await $(['git', 'for-each-ref', `--format=${format}`, pattern], QUIET)
  return output
    .split('\n')
    .filter(Boolean)
    .map((/** @type {string} */ line) => line.split('\x1f'))
}

/**
 * @param {string} field - of `git for-each-ref`
 * @returns {Promise<Map<string, string>>} the field of each branch of origin
 */
export async function listRemoteBranches(field = 'objectname') {
  const rows = await listRefs('refs/remotes/origin', ['refname:lstrip=3', field])
  return new Map(rows.filter(([branch]) => branch !== 'HEAD').map(([branch, value]) => [branch, value]))
}

/**
 * @param {string[]} branches
 * @returns {Promise<Map<string, string>>} motivo de cada branch rejeitada
 */
export async function deleteRemoteBranches(branches) {
  const rejected = await pushBranches(['--delete'], branches)
  for (const branch of branches) {
    if (rejected.has(branch)) warn(`Could not delete remote branch ${branch}: ${rejected.get(branch)}`)
    else success(`Deleted remote branch ${branch}`)
  }
  if (rejected.size > 0) process.exitCode = 1
  return rejected
}

/** @param {string} branch */
export async function deleteLocalBranch(branch) {
  const deleted = await run(['git', 'branch', '-D', branch])
  if (deleted.success) {
    success(`Deleted local branch ${branch}`)
  } else {
    warn(`Could not delete local branch ${branch}: ${deleted.stderr}`)
    process.exitCode = 1
  }
}

/**
 * @param {Map<string, string>} expected - por branch, o sha que o remote deve ter; vazio se ela ainda não existe lá
 * @returns {Promise<Map<string, string>>} motivo de cada branch rejeitada
 */
export function forcePushBranches(expected) {
  return pushBranches(
    [...expected].map(([branch, sha]) => `--force-with-lease=refs/heads/${branch}:${sha}`),
    [...expected.keys()]
  )
}

/**
 * Sem --atomic cada ref é independente: uma branch sem permissão não impede as outras. O nome curto
 * seria recusado quando existe uma tag homônima.
 * @param {string[]} flags
 * @param {string[]} branches
 * @returns {Promise<Map<string, string>>}
 */
async function pushBranches(flags, branches) {
  const result = await run([
    'git',
    'push',
    '--porcelain',
    '--no-verify',
    ...flags,
    'origin',
    ...branches.map(branch => `refs/heads/${branch}`)
  ])
  /** @type {Map<string, string>} */
  const rejected = new Map()
  // --porcelain traz uma linha `!\t<src>:<dst>\t<motivo>` por ref rejeitada
  for (const line of result.stdout.split('\n')) {
    const [status, refs, reason] = line.split('\t')
    if (status !== '!' || !refs) continue
    rejected.set(refs.slice(refs.indexOf(':') + 1).replace('refs/heads/', ''), reason || 'rejected')
  }
  // Falha sem ref rejeitada (rede, auth): todas contam como não enviadas.
  if (!result.success && rejected.size === 0) {
    const reason = summarizeGitError(result.stderr)
    for (const branch of branches) rejected.set(branch, reason)
  }
  return rejected
}

/** @param {string} stderr */
export function summarizeGitError(stderr) {
  const lines = stderr
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
  return lines.find(line => line.includes('[remote rejected]')) || lines[0] || 'unknown error'
}
