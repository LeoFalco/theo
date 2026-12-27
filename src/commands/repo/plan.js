// @ts-check

import chalk from 'chalk'
import { heading, info, warn } from '../../core/log.js'
import { workTreeLabel } from '../../core/worktrees.js'
import { plural } from '../../utils/plural.js'

const { cyan, dim, green, red, yellow } = chalk

/**
 * O que acontece com a branch remota depois do rebase: `pushed` ou `skipped` é a mensagem de cada caso.
 * @typedef {{ title: string, color: (text: string) => string, pushed?: string, skipped?: string }} PushMode
 * @typedef {{ name: string, commits: number, remoteSha: string, push: PushMode }} RebaseItem
 * @typedef {{ rebase: RebaseItem[], delete: string[], worktrees: import('../../core/worktrees.js').WorkTree[] }} Plan
 */

/** @type {Record<'update' | 'create' | 'gone' | 'foreign', PushMode>} */
const PUSH_MODES = {
  update: { title: 'Rebase + force-push', color: cyan, pushed: 'force-pushed' },
  create: { title: 'Rebase + push (creates the remote branch)', color: green, pushed: 'remote branch created' },
  // foi deletada no remote de propósito, recriá-la ressuscitaria uma branch já mergeada
  gone: {
    title: 'Local rebase, no push (the remote branch was deleted)',
    color: yellow,
    skipped: 'the remote branch was deleted'
  },
  foreign: {
    title: 'Local rebase, no push (last commit by someone else)',
    color: yellow,
    skipped: 'the last commit is by someone else'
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
      warn(`${branch.name}: behind origin/${branch.name}, kept as it was`)
    } else if (merge.state === 'unknown') {
      warn(`${branch.name}: could not be compared with ${baseBranch}, kept as it was`)
    } else if (merge.state === 'unmerged') {
      plan.rebase.push({
        name: branch.name,
        commits: merge.commits,
        remoteSha: branch.remoteSha,
        push: resolvePushMode(branch, isMine)
      })
    } else if (merge.state === 'no-own-commits' && !branch.gone) {
      // Só o upstream `gone` separa uma branch mergeada por fast-forward de uma recém-criada.
      info(`${branch.name}: no commit outside ${baseBranch}, kept as it was`)
    } else {
      plan.delete.push(branch.name)
    }
  }

  return plan
}

/** @param {{ plan: Plan, baseBranch: string, defaultBranch: string }} params */
export function printPlan({ plan, baseBranch, defaultBranch }) {
  heading(`Cleanup plan, base: ${baseBranch} ${dim(`(protected production branch: ${defaultBranch})`)}`)

  for (const mode of Object.values(PUSH_MODES)) {
    const items = plan.rebase.filter(item => item.push === mode)
    printGroup(
      mode.color(mode.title),
      items.map(({ name, commits }) => `${name} ${dim(`(${plural(commits, 'commit')} outside ${baseBranch})`)}`)
    )
  }
  printGroup(red(`Delete local (no commit outside ${baseBranch})`), plan.delete)
  printGroup(red('Remove worktree'), plan.worktrees.map(workTreeLabel))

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
