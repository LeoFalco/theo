// @ts-check

import chalk from 'chalk'
import inquirer from 'inquirer'
import { $, run } from '../../core/exec.js'
import { UserError } from '../../core/errors.js'
import { assertCleanWorkingTree, currentBranch, deleteRemoteBranches, fastForward, forcePushBranches, isSharedBranch, listRemoteBranches, refExists, resolveDefaultBranch, summarizeGitError, userEmail } from '../../core/git.js'
import { info, warn } from '../../core/log.js'
import { listWorkTrees, removableWorkTrees, workTreeLabel } from '../../core/worktrees.js'
import { mapWithConcurrency } from '../../utils/concurrency.js'
import { promptConfirm } from '../../utils/prompt.js'
import { GIT_CONCURRENCY, listLocalBranches } from './local-branches.js'
import { mergeStateAgainst } from './merge-state.js'
import { planBranches, printPlan } from './plan.js'

/**
 * @typedef {import('../../core/worktrees.js').WorkTree} WorkTree
 * @typedef {(branch: string) => boolean} IsProtected
 */

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install ({ program }) {
  program
    .command('repo')
    .description('repo commands')
    .command('clean')
    .description('clean repo branches')
    .option('-b, --base-branch <branch>', 'specify the base branch')
    .option('-y, --yes', 'skip the confirmation prompt')
    .action(clean)
}

/** @param {{ baseBranch?: string, yes?: boolean }} options */
export async function clean (options) {
  await assertCleanWorkingTree()

  const initialBranch = await currentBranch()
  await $(['git', 'fetch', '--all', '--prune'])

  // A branch default do remote é a de produção: serve de referência, mas nunca é
  // rebaseada nem deletada. Quando existe `develop`, é ela que agrega o time.
  const defaultBranch = await resolveDefaultBranch()
  const baseBranch = options.baseBranch || (await refExists('refs/remotes/origin/develop') ? 'develop' : defaultBranch)
  /** @type {IsProtected} */
  const isProtected = (branch) => branch === baseBranch || isSharedBranch(branch, defaultBranch)

  const me = await userEmail()
  const workTrees = await listWorkTrees()

  if (defaultBranch !== baseBranch) await updateDefaultBranch({ defaultBranch, workTrees })
  await updateBaseBranch({ baseBranch, workTrees, initialBranch })

  const mergeStateOf = await mergeStateAgainst(baseBranch)
  const branches = await mapWithConcurrency(await listCandidates({ isProtected, workTrees }), GIT_CONCURRENCY, async (branch) => ({ ...branch, merge: await mergeStateOf(branch.name) }))
  const plan = { ...planBranches({ branches, baseBranch, me }), worktrees: removableWorkTrees(workTrees) }

  if (plan.rebase.length === 0 && plan.delete.length === 0 && plan.worktrees.length === 0) {
    info(`Nenhuma branch local para rebasear ou deletar em relação a ${baseBranch}`)
  } else {
    printPlan({ plan, baseBranch, defaultBranch })
    if (!options.yes && !await promptConfirm('Aplicar esse plano?', { default: false })) {
      info('Cancelado — nada foi alterado.')
      return
    }
  }

  const skipped = await rebaseAndPush(plan.rebase, baseBranch)

  // a base pode estar em uso na worktree principal
  if (!workTrees.some((workTree) => workTree.isCurrent && !workTree.isMain)) {
    await $(['git', 'checkout', baseBranch])
  }

  const freed = await removeWorkTrees({ workTrees: plan.worktrees, isProtected, mergeStateOf })
  const toDelete = [...plan.delete, ...freed]
  await deleteLocalBranches(toDelete)

  if (!toDelete.includes(initialBranch)) await run(['git', 'checkout', initialBranch])

  if (skipped.length > 0) {
    warn(`Branches puladas por conflito ou checkout falho (resolva na mão): ${skipped.join(', ')}`)
  }

  await deleteMergedRemoteBranches({ baseBranch, isProtected, me })
}

/**
 * Branches presas em outra worktree não podem ser checked out aqui, só a da worktree atual.
 * @param {{ isProtected: IsProtected, workTrees: WorkTree[] }} params
 */
async function listCandidates ({ isProtected, workTrees }) {
  const elsewhere = workTrees.filter((workTree) => !workTree.isCurrent).map((workTree) => workTree.branch)
  return (await listLocalBranches()).filter(({ name }) => !isProtected(name) && !elsewhere.includes(name))
}

/**
 * Mantém a branch de produção em dia sem nunca reescrevê-la: só fast-forward.
 * @param {{ defaultBranch: string, workTrees: WorkTree[] }} params
 */
async function updateDefaultBranch ({ defaultBranch, workTrees }) {
  if (!await refExists(`refs/heads/${defaultBranch}`)) return

  const workTree = workTrees.find(({ branch }) => branch === defaultBranch)
  if (workTree && !workTree.isCurrent) return

  const result = workTree
    ? await run(['git', 'merge', '--ff-only', `origin/${defaultBranch}`])
    : await fastForward(defaultBranch)

  if (!result.success) {
    warn(`Não foi possível atualizar ${defaultBranch} por fast-forward — deixando como está`)
  }
}

/**
 * Deixa a base em dia antes de calcular o plano: é ela que decide o que já foi mergeado e é
 * sobre ela que todo mundo é rebaseado. Commits locais da base são rebaseados, nunca viram merge commit.
 * @param {{ baseBranch: string, workTrees: WorkTree[], initialBranch: string }} params
 */
async function updateBaseBranch ({ baseBranch, workTrees, initialBranch }) {
  const workTree = workTrees.find(({ branch }) => branch === baseBranch)
  if (workTree) {
    await rebaseOnRemote(baseBranch, workTree.path)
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
async function rebaseOnRemote (baseBranch, cwd) {
  // `--fork-point` mantém o comportamento do `pull --rebase`
  const rebase = await run(['git', 'rebase', '--fork-point', `origin/${baseBranch}`], { cwd })
  if (rebase.success) return

  await run(['git', 'rebase', '--abort'], { cwd })
  throw baseUpdateError(baseBranch, rebase.stderr)
}

/**
 * @param {string} baseBranch
 * @param {string} stderr
 */
function baseUpdateError (baseBranch, stderr) {
  return new UserError(`Não foi possível atualizar ${baseBranch}: ${stderr || 'conflito no rebase'}. Resolva antes de rodar repo clean.`)
}

/**
 * @param {import('./plan.js').RebaseItem[]} items
 * @param {string} baseBranch
 * @returns {Promise<string[]>} branches que não puderam ser rebaseadas
 */
async function rebaseAndPush (items, baseBranch) {
  const skipped = []
  const toPush = []
  for (const item of items) {
    const checkout = await run(['git', 'checkout', item.name])
    if (!checkout.success) {
      warn(`PULADA ${item.name}: não foi possível fazer checkout — branch mantida como estava`)
      skipped.push(item.name)
      continue
    }

    const rebase = await run(['git', 'rebase', baseBranch])
    if (!rebase.success) {
      await run(['git', 'rebase', '--abort'])
      warn(`PULADA ${item.name}: conflito no rebase sobre ${baseBranch} — rebase abortado, branch mantida como estava`)
      skipped.push(item.name)
      continue
    }

    if (item.push.skipped) info(`${item.name}: rebaseada em ${baseBranch}; push pulado porque ${item.push.skipped}`)
    else toPush.push(item)
  }

  if (toPush.length === 0) return skipped

  // Lease: entre o fetch e a confirmação alguém pode ter feito push, e esse trabalho não pode ser sobrescrito.
  const rejected = await forcePushBranches(new Map(toPush.map((item) => [item.name, item.remoteSha])))
  for (const { name, push } of toPush) {
    if (rejected.has(name)) warn(`${name}: rebaseada em ${baseBranch}, mas o push falhou: ${rejected.get(name)}`)
    else info(`${name}: rebaseada em ${baseBranch} e ${push.pushed}`)
  }
  return skipped
}

/**
 * @param {{ workTrees: WorkTree[], isProtected: IsProtected, mergeStateOf: (branch: string) => Promise<import('./merge-state.js').MergeState> }} params
 * @returns {Promise<string[]>} branches já mergeadas que as worktrees removidas prendiam
 */
async function removeWorkTrees ({ workTrees, isProtected, mergeStateOf }) {
  const merged = []
  for (const workTree of workTrees) {
    info(`Removendo worktree ${workTreeLabel(workTree)}`)
    const removed = await run(['git', 'worktree', 'remove', workTree.path])
    if (!removed.success) {
      // Uma worktree suja não pode interromper a limpeza: ela e sua branch ficam como estão.
      warn(`Não foi possível remover a worktree ${workTree.path}: ${summarizeGitError(removed.stderr)}`)
      continue
    }

    const { branch } = workTree
    if (!branch || isProtected(branch)) continue

    const { state } = await mergeStateOf(branch)
    if (state === 'merged') merged.push(branch)
    else if (state !== 'no-own-commits') warn(`${branch}: estava presa em uma worktree e não foi rebaseada — rode repo clean de novo`)
  }
  return merged
}

/** @param {string[]} branches */
async function deleteLocalBranches (branches) {
  if (branches.length === 0) info('Nenhuma branch local para deletar')

  for (const branch of branches) {
    info(`Deletando branch local ${branch}`)
    const deleted = await run(['git', 'branch', '-D', branch])
    if (!deleted.success) warn(`Não foi possível deletar ${branch}: ${deleted.stderr}`)
  }
}

/** @param {{ baseBranch: string, isProtected: IsProtected, me: string }} params */
async function deleteMergedRemoteBranches ({ baseBranch, isProtected, me }) {
  const mergeStateOf = await mergeStateAgainst(`origin/${baseBranch}`)
  const authors = [...await listRemoteBranches('authoremail:trim')].filter(([branch]) => !isProtected(branch))
  const entries = await mapWithConcurrency(authors, GIT_CONCURRENCY, async ([branch, author]) =>
    ({ branch, author, mine: Boolean(me) && author === me, state: (await mergeStateOf(`origin/${branch}`)).state }))

  const merged = entries
    .filter(({ state }) => state === 'merged')
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.branch.localeCompare(b.branch))

  if (merged.length === 0) {
    info('Nenhuma branch remota para deletar')
    return
  }

  // No Azure DevOps só dá para deletar branch que você criou: o autor evita escolher às cegas.
  const { selected } = await inquirer.prompt([{
    type: 'checkbox',
    name: 'selected',
    message: 'Selecione as branches remotas para deletar (as suas vêm primeiro)',
    choices: merged.map(({ branch, author, mine }) => ({ value: branch, name: mine ? branch : `${branch} ${chalk.dim(`(${author})`)}` }))
  }])
  if (selected.length === 0) return

  const rejected = await deleteRemoteBranches(selected)
  for (const branch of selected) {
    if (rejected.has(branch)) warn(`Não foi possível deletar ${branch}: ${rejected.get(branch)}`)
    else info(`Branch remota ${branch} deletada`)
  }

  if (rejected.size > 0) {
    warn(`Branches remotas não deletadas: ${[...rejected.keys()].join(', ')}`)
    info('No Azure DevOps deletar branch exige a permissão \'Force Push\', concedida só a quem criou a branch. Peça a quem abriu o PR para deletar.')
  }
}
