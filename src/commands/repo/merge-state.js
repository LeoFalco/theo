// @ts-check

import { $, run } from '../../core/exec.js'
import { commitsNotIn } from '../../core/git.js'

/**
 * `unmerged`: `commits` ainda não estão na base.
 * `merged`: tudo que a branch tem já entrou na base.
 * `no-own-commits`: a ponta está na própria linha da base. Pode ser uma branch recém-criada ou uma
 * mergeada por fast-forward, o git não distingue as duas.
 * `unknown`: o git falhou, quem chama nunca deve tratar isso como mergeada.
 * @typedef {{ state: 'unmerged', commits: number } | { state: 'merged' | 'no-own-commits' | 'unknown' }} MergeState
 */

/** @type {{ log: 'none' }} */
const QUIET = { log: 'none' }

/**
 * @param {string} base
 * @returns {Promise<(ref: string) => Promise<MergeState>>}
 */
export async function mergeStateAgainst(base) {
  // a própria linha da base, sem o que entrou por merge
  const firstParents = await linesOf(['git', 'rev-list', '--first-parent', base])
  // commits, não nomes: uma branch que andou depois desta lista cai na comparação completa
  const contained = await linesOf([
    'git',
    'for-each-ref',
    '--merged',
    base,
    '--format=%(objectname)',
    'refs/heads',
    'refs/remotes'
  ])

  return async ref => {
    try {
      return await compare(ref, base, { firstParents, contained })
    } catch {
      return { state: 'unknown' }
    }
  }
}

/**
 * @param {string[]} command
 * @returns {Promise<Set<string>>}
 */
async function linesOf(command) {
  return new Set((await $(command, QUIET)).split('\n'))
}

/**
 * @param {string} ref
 * @param {string} base
 * @param {{ firstParents: Set<string>, contained: Set<string> }} line - of the base
 * @returns {Promise<MergeState>}
 */
async function compare(ref, base, { firstParents, contained }) {
  const tip = await $(['git', 'rev-parse', `${ref}^{commit}`], QUIET)
  if (firstParents.has(tip)) return { state: 'no-own-commits' }
  if (contained.has(tip)) return { state: 'merged' }

  const { length: commits } = await commitsNotIn(base, ref)
  if (commits === 0 || (commits > 1 && (await isSquashed(ref, base)))) return { state: 'merged' }
  return { state: 'unmerged', commits }
}

/**
 * Um squash de vários commits vira um patch só, que não bate com nenhum commit isolado: a branch
 * inteira é comparada como um commit único (objeto solto, nenhuma ref muda).
 * @param {string} ref
 * @param {string} base
 */
async function isSquashed(ref, base) {
  const mergeBase = await run(['git', 'merge-base', base, ref], QUIET)
  if (!mergeBase.success) return false

  // Identidade fixa: o commit é descartável e o git recusa criar um sem user.name/user.email.
  const squashed = await $(
    [
      'git',
      '-c',
      'user.name=theo',
      '-c',
      'user.email=theo@localhost',
      'commit-tree',
      `${ref}^{tree}`,
      '-p',
      mergeBase.stdout,
      '-m',
      'squash'
    ],
    QUIET
  )
  return (await commitsNotIn(base, squashed)).length === 0
}
