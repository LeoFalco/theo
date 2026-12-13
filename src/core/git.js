// @ts-check

import { UserError } from './errors.js'
import { $ } from './exec.js'

const QUIET = { disableLog: true, loading: false }

/**
 * Branch default do origin. Pergunta ao servidor porque `refs/remotes/origin/HEAD` local fica
 * velho quando a default muda depois do clone, e o resultado decide o que é protegido de deleção.
 * `ls-remote --symref origin HEAD` traz só o HEAD, bem menos que `git remote show origin`.
 * Sem rede, cai no origin/HEAD local e, por fim, em `master`.
 * @returns {Promise<string>}
 */
export async function resolveDefaultBranch () {
  const remote = await $('git ls-remote --symref origin HEAD', { ...QUIET, reject: false })
  const match = remote.match(/^ref: refs\/heads\/(\S+)\s+HEAD/m)
  if (match) return match[1]

  const originHead = await $('git symbolic-ref --short refs/remotes/origin/HEAD', { ...QUIET, reject: false })
  if (originHead.startsWith('origin/')) return originHead.slice('origin/'.length)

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

/** @returns {Promise<string>} the checked out branch, `HEAD` when detached */
export function currentBranch () {
  return $('git rev-parse --abbrev-ref HEAD', QUIET)
}

/** @param {string} ref - e.g. `refs/heads/main`, `refs/remotes/origin/main` */
export async function refExists (ref) {
  return await $(['git', 'rev-parse', '--verify', '--quiet', ref], { ...QUIET, reject: false, returnProperty: 'exitCode' }) === 0
}

/** @returns {Promise<string>} `user.email`, empty when unset */
export function userEmail () {
  return $('git config user.email', { ...QUIET, reject: false })
}

export async function assertCleanWorkingTree () {
  if (await $('git status --porcelain', QUIET)) {
    throw new UserError('Repo is dirty, please commit or stash changes before running this script')
  }
}

/**
 * @param {string} field - e.g. `objectname`, `authoremail:trim`
 * @returns {Promise<Map<string, string>>}
 */
export async function listRemoteBranches (field = 'objectname') {
  const output = await $(['git', 'for-each-ref', `--format=%(refname:lstrip=3)%09%(${field})`, 'refs/remotes/origin'], QUIET)
  return new Map(output.split('\n')
    .filter(Boolean)
    .map((line) => /** @type {[string, string]} */ (line.split('\t')))
    .filter(([branch]) => branch !== 'HEAD'))
}

/**
 * Sem --atomic cada ref é independente: uma branch sem permissão não impede as outras.
 * Lê o `--porcelain`, que traz uma linha `!\t<src>:<dst>\t<motivo>` por ref rejeitada.
 * @param {string[]} args
 * @returns {Promise<Map<string, string>>}
 */
export async function pushRefs (args) {
  const result = await $(['git', 'push', '--porcelain', '--no-verify', 'origin', ...args], { reject: false, returnProperty: 'all' })
  /** @type {Map<string, string>} */
  const rejected = new Map()
  for (const line of (result.stdout || '').split('\n')) {
    const [flag, refs, reason] = line.split('\t')
    if (flag !== '!' || !refs) continue
    rejected.set(refs.slice(refs.indexOf(':') + 1).replace('refs/heads/', ''), reason || 'rejeitada')
  }
  // Falha sem ref rejeitada (rede, auth): todas contam como não enviadas.
  if (!result.success && rejected.size === 0) {
    const reason = summarizeGitError(result.stderr)
    for (const arg of args) if (!arg.startsWith('--')) rejected.set(arg, reason)
  }
  return rejected
}

/**
 * @param {string | undefined} stderr
 */
export function summarizeGitError (stderr) {
  const lines = (stderr || '').split('\n').map((line) => line.trim()).filter(Boolean)
  return lines.find((line) => line.includes('[remote rejected]')) || lines[0] || 'erro desconhecido'
}
