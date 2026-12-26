// @ts-check

import { UserError } from './errors.js'
import { $, run } from './exec.js'

/** @type {{ log: 'none' }} */
const QUIET = { log: 'none' }

/**
 * Branch default do origin. Pergunta ao servidor porque `refs/remotes/origin/HEAD` local fica
 * velho quando a default muda depois do clone, e o resultado decide o que é protegido de deleção.
 * `ls-remote --symref origin HEAD` traz só o HEAD, bem menos que `git remote show origin`.
 * @returns {Promise<string>}
 */
export async function resolveDefaultBranch () {
  const remote = await run(['git', 'ls-remote', '--symref', 'origin', 'HEAD'], QUIET)
  const match = remote.stdout.match(/^ref: refs\/heads\/(\S+)\s+HEAD/m)
  if (match) return match[1]

  const originHead = await run(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], QUIET)
  if (originHead.stdout.startsWith('origin/')) return originHead.stdout.slice('origin/'.length)

  return 'master'
}

/** Branches compartilhadas que nenhum comando rebaseia, sobrescreve ou deleta, além da default do remote. */
const SHARED_BRANCHES = ['master', 'main', 'develop', 'staging', 'homolog', 'production', 'qa', 'development', 'preview']

/**
 * @param {string} branch
 * @param {string} defaultBranch - from resolveDefaultBranch
 */
export function isSharedBranch (branch, defaultBranch) {
  return branch === defaultBranch || SHARED_BRANCHES.includes(branch) || branch.startsWith('wiki/')
}

/**
 * The guard of every command that rewrites, force-pushes or deletes a single branch.
 * @param {string} branch
 * @param {string} operation - what is being refused, e.g. `force-push`
 * @returns {Promise<string>} the default branch
 */
export async function refuseSharedBranch (branch, operation) {
  const defaultBranch = await resolveDefaultBranch()
  if (isSharedBranch(branch, defaultBranch)) {
    throw new UserError(`Refusing to ${operation} the shared branch ${branch}`)
  }
  return defaultBranch
}

/** @returns {Promise<string>} the checked out branch */
export async function currentBranch () {
  const branch = await $(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], QUIET)
  if (branch === 'HEAD') throw new UserError('HEAD is detached, check out a branch first')
  return branch
}

/** @returns {Promise<string>} */
export function headCommit () {
  return $(['git', 'rev-parse', 'HEAD'], QUIET)
}

/** @param {string} ref - e.g. `refs/heads/main`, `refs/remotes/origin/main` */
export async function refExists (ref) {
  return (await run(['git', 'rev-parse', '--verify', '--quiet', ref], QUIET)).success
}

/** @returns {Promise<string>} `user.email`, empty when unset */
export async function userEmail () {
  return (await run(['git', 'config', 'user.email'], QUIET)).stdout
}

export async function assertCleanWorkingTree () {
  if (await $(['git', 'status', '--porcelain'], QUIET)) {
    throw new UserError('Repo is dirty, please commit or stash changes before running this script')
  }
}

/**
 * Moves a local branch to its fetched `origin/<branch>` without a checkout. Fails when the branch
 * has local commits or is checked out in a worktree.
 * @param {string} branch
 */
export function fastForward (branch) {
  return run(['git', 'fetch', '.', `origin/${branch}:${branch}`])
}

/**
 * Any fetch, even one of the editor, refreshes the lease: --force-if-includes still notices the
 * commits of others that were fetched but never integrated.
 * @param {string} branch
 */
export function forcePush (branch) {
  return $(['git', 'push', '-u', 'origin', branch, '--force-with-lease', '--force-if-includes', '--no-verify'])
}

/**
 * @param {string} field - e.g. `objectname`, `authoremail:trim`
 * @returns {Promise<Map<string, string>>}
 */
export async function listRemoteBranches (field = 'objectname') {
  const output = await $(['git', 'for-each-ref', `--format=%(refname:lstrip=3)%09%(${field})`, 'refs/remotes/origin'], QUIET)
  return new Map(output.split('\n')
    .filter(Boolean)
    .map((/** @type {string} */ line) => /** @type {[string, string]} */ (line.split('\t')))
    .filter((/** @type {[string, string]} */ [branch]) => branch !== 'HEAD'))
}

/**
 * @param {string[]} branches
 * @returns {Promise<Map<string, string>>} motivo de cada branch rejeitada
 */
export function deleteRemoteBranches (branches) {
  return pushBranches(['--delete'], branches)
}

/**
 * @param {Map<string, string>} expected - por branch, o sha que o remote deve ter; vazio se ela ainda não existe lá
 * @returns {Promise<Map<string, string>>} motivo de cada branch rejeitada
 */
export function forcePushBranches (expected) {
  return pushBranches([...expected].map(([branch, sha]) => `--force-with-lease=${branch}:${sha}`), [...expected.keys()])
}

/**
 * Sem --atomic cada ref é independente: uma branch sem permissão não impede as outras.
 * @param {string[]} flags
 * @param {string[]} branches
 * @returns {Promise<Map<string, string>>}
 */
async function pushBranches (flags, branches) {
  const result = await run(['git', 'push', '--porcelain', '--no-verify', ...flags, 'origin', ...branches])
  /** @type {Map<string, string>} */
  const rejected = new Map()
  // --porcelain traz uma linha `!\t<src>:<dst>\t<motivo>` por ref rejeitada
  for (const line of result.stdout.split('\n')) {
    const [status, refs, reason] = line.split('\t')
    if (status !== '!' || !refs) continue
    rejected.set(refs.slice(refs.indexOf(':') + 1).replace('refs/heads/', ''), reason || 'rejeitada')
  }
  // Falha sem ref rejeitada (rede, auth): todas contam como não enviadas.
  if (!result.success && rejected.size === 0) {
    const reason = summarizeGitError(result.stderr)
    for (const branch of branches) rejected.set(branch, reason)
  }
  return rejected
}

/** @param {string} stderr */
export function summarizeGitError (stderr) {
  const lines = stderr.split('\n').map((line) => line.trim()).filter(Boolean)
  return lines.find((line) => line.includes('[remote rejected]')) || lines[0] || 'erro desconhecido'
}
