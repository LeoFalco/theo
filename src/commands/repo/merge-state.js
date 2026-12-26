// @ts-check

import { $, run } from '../../core/exec.js'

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
 * @returns {Promise<(branch: string) => Promise<MergeState>>}
 */
export async function mergeStateAgainst (base) {
  // a própria linha da base, sem o que entrou por merge
  const firstParents = new Set((await $(['git', 'rev-list', '--first-parent', base], QUIET)).split('\n'))

  return async (branch) => {
    const ahead = await run(['git', 'rev-list', '--count', `${base}..${branch}`], QUIET)
    if (!ahead.success) return { state: 'unknown' }

    if (Number(ahead.stdout) === 0) {
      const tip = await run(['git', 'rev-parse', `${branch}^{commit}`], QUIET)
      if (!tip.success) return { state: 'unknown' }
      return { state: firstParents.has(tip.stdout) ? 'no-own-commits' : 'merged' }
    }

    // compara por patch-id, então reconhece o commit que entrou por squash ou rebase
    const cherry = await run(['git', 'cherry', base, branch], QUIET)
    if (!cherry.success) return { state: 'unknown' }

    const commits = cherry.stdout.split('\n').filter((line) => line.startsWith('+')).length
    if (commits === 0 || (commits > 1 && await isSquashed(branch, base))) return { state: 'merged' }
    return { state: 'unmerged', commits }
  }
}

/**
 * Um squash de vários commits vira um patch só, que não bate com nenhum commit isolado: a branch
 * inteira é comparada como um commit único (objeto solto, nenhuma ref muda).
 * @param {string} branch
 * @param {string} base
 */
async function isSquashed (branch, base) {
  const mergeBase = await run(['git', 'merge-base', base, branch], QUIET)
  if (!mergeBase.success) return false

  // Identidade fixa: o commit é descartável e o git recusa criar um sem user.name/user.email.
  const squashed = await run(['git', '-c', 'user.name=theo', '-c', 'user.email=theo@localhost', 'commit-tree', `${branch}^{tree}`, '-p', mergeBase.stdout, '-m', 'squash'], QUIET)
  if (!squashed.success) return false

  const cherry = await run(['git', 'cherry', base, squashed.stdout], QUIET)
  return cherry.success && cherry.stdout.startsWith('-')
}
