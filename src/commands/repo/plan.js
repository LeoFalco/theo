// @ts-check

import chalk from 'chalk'
import { info, warn } from '../../core/log.js'
import { workTreeLabel } from '../../core/worktrees.js'

const { bold, cyan, dim, green, red, yellow } = chalk

/**
 * O que acontece com a branch remota depois do rebase: `pushed` ou `skipped` é a mensagem de cada caso.
 * @typedef {{ title: string, color: (text: string) => string, pushed?: string, skipped?: string }} PushMode
 * @typedef {{ name: string, commits: number, remoteSha: string, push: PushMode }} RebaseItem
 * @typedef {{ rebase: RebaseItem[], delete: string[], worktrees: import('../../core/worktrees.js').WorkTree[] }} Plan
 */

/** @type {Record<'update' | 'create' | 'gone' | 'foreign', PushMode>} */
const PUSH_MODES = {
  update: { title: 'Rebase + force-push', color: cyan, pushed: 'force-push feito' },
  create: { title: 'Rebase + push (cria a branch remota)', color: green, pushed: 'branch remota criada' },
  // foi deletada no remote de propósito, recriá-la ressuscitaria uma branch já mergeada
  gone: {
    title: 'Rebase local, sem push (branch remota foi deletada)',
    color: yellow,
    skipped: 'a branch remota foi deletada'
  },
  foreign: {
    title: 'Rebase local, sem push (último commit de outra pessoa)',
    color: yellow,
    skipped: 'o último commit é de outra pessoa'
  }
}

/**
 * @param {import('./local-branches.js').LocalBranch} branch
 * @param {(author: string) => boolean} isMine
 */
function resolvePushMode(branch, isMine) {
  if (branch.gone) return PUSH_MODES.gone
  if (!isMine(branch.author)) return PUSH_MODES.foreign
  return branch.remoteSha ? PUSH_MODES.update : PUSH_MODES.create
}

/**
 * Decide o destino de cada branch. As que ficam como estão são avisadas aqui.
 * @param {Object} params
 * @param {Array<import('./local-branches.js').LocalBranch & { merge: import('./merge-state.js').MergeState }>} params.branches
 * @param {string} params.baseBranch
 * @param {(author: string) => boolean} params.isMine
 * @returns {Pick<Plan, 'rebase' | 'delete'>}
 */
export function planBranches({ branches, baseBranch, isMine }) {
  /** @type {Pick<Plan, 'rebase' | 'delete'>} */
  const plan = { rebase: [], delete: [] }

  for (const { merge, ...branch } of branches) {
    if (branch.behind) {
      // O force-push apagaria os commits que só existem no remote.
      warn(`${branch.name}: está atrás de origin/${branch.name} — branch mantida como estava`)
    } else if (merge.state === 'unknown') {
      warn(`${branch.name}: não foi possível comparar com ${baseBranch} — branch mantida como estava`)
    } else if (merge.state === 'unmerged') {
      plan.rebase.push({
        name: branch.name,
        commits: merge.commits,
        remoteSha: branch.remoteSha,
        push: resolvePushMode(branch, isMine)
      })
    } else if (merge.state === 'no-own-commits' && !branch.gone) {
      // Só o upstream `gone` separa uma branch mergeada por fast-forward de uma recém-criada.
      info(`${branch.name}: nenhum commit fora de ${baseBranch} — branch mantida como estava`)
    } else {
      plan.delete.push(branch.name)
    }
  }

  return plan
}

/** @param {{ plan: Plan, baseBranch: string, defaultBranch: string }} params */
export function printPlan({ plan, baseBranch, defaultBranch }) {
  console.log('')
  console.log(bold(`Plano de limpeza — base: ${baseBranch}`), dim(`(branch de produção protegida: ${defaultBranch})`))

  for (const mode of Object.values(PUSH_MODES)) {
    const items = plan.rebase.filter(item => item.push === mode)
    printGroup(
      mode.color(mode.title),
      items.map(
        ({ name, commits }) => `${name} ${dim(`(${commits} commit${commits === 1 ? '' : 's'} fora de ${baseBranch})`)}`
      )
    )
  }
  printGroup(red(`Deletar local (nenhum commit fora de ${baseBranch})`), plan.delete)
  printGroup(red('Remover worktree'), plan.worktrees.map(workTreeLabel))

  console.log('')
}

/**
 * @param {string} title
 * @param {string[]} lines
 */
function printGroup(title, lines) {
  if (lines.length === 0) return
  console.log('')
  console.log(`  ${title}`)
  for (const line of lines) console.log(`    ${line}`)
}
