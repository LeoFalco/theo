// @ts-check

import chalk from 'chalk'
import { $, run } from '../../core/exec.js'
import {
  GIT_CONCURRENCY,
  applyOrAbort,
  assertCleanWorkingTree,
  currentBranch,
  deleteRemoteBranches,
  fastForward,
  forcePushBranches,
  isSharedBranch,
  listRemoteBranches,
  ownAuthorFilter,
  resolveDefaultBranch,
  resolveRef,
  summarizeGitError,
  updateBaseBranch
} from '../../core/git.js'
import { info, success, warn } from '../../core/log.js'
import { listWorkTrees, removableWorkTrees, workTreeLabel } from '../../core/worktrees.js'
import { mapWithConcurrency } from '../../utils/concurrency.js'
import { promptCheckbox, promptConfirm } from '../../utils/prompt.js'
import { listLocalBranches } from './local-branches.js'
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
export function install({ program }) {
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
export async function clean(options) {
  await assertCleanWorkingTree()

  const initialBranch = await currentBranch()

  // A branch default do remote é a de produção: serve de referência, mas nunca é
  // rebaseada nem deletada. Quando existe `develop`, é ela que agrega o time.
  const [defaultBranch] = await Promise.all([resolveDefaultBranch(), $(['git', 'fetch', '--all', '--prune'])])
  const baseBranch =
    options.baseBranch || ((await resolveRef('refs/remotes/origin/develop')) ? 'develop' : defaultBranch)
  /** @type {IsProtected} */
  const isProtected = branch => branch === baseBranch || isSharedBranch(branch, defaultBranch)

  const isMine = await ownAuthorFilter()
  const workTrees = await listWorkTrees()

  if (defaultBranch !== baseBranch) await updateDefaultBranch({ defaultBranch, workTrees })
  await updateBaseBranch({ baseBranch, workTrees, initialBranch })

  const mergeStateOfRef = await mergeStateAgainst(baseBranch)
  // só o nome apontaria para uma tag homônima, e a branch seria deletada pelo estado da tag
  const mergeStateOf = (/** @type {string} */ branch) => mergeStateOfRef(`refs/heads/${branch}`)
  const branches = await mapWithConcurrency(
    await listCandidates({ isProtected, workTrees }),
    GIT_CONCURRENCY,
    async branch => ({ ...branch, merge: await mergeStateOf(branch.name) })
  )
  const plan = { ...planBranches({ branches, baseBranch, isMine }), worktrees: removableWorkTrees(workTrees) }

  if (plan.rebase.length === 0 && plan.delete.length === 0 && plan.worktrees.length === 0) {
    info(`No local branch to rebase or delete against ${baseBranch}`)
  } else {
    printPlan({ plan, baseBranch, defaultBranch })
    if (!options.yes && !(await promptConfirm('Apply this plan?', { default: false }))) {
      info('Cancelled, nothing was changed')
      return
    }
  }

  const skipped = await rebaseAndPush(plan.rebase, baseBranch)

  // a base pode estar em uso na worktree principal
  if (!workTrees.some(workTree => workTree.isCurrent && !workTree.isMain)) {
    await $(['git', 'checkout', baseBranch])
  }

  const freed = await removeWorkTrees({ workTrees: plan.worktrees, isProtected, mergeStateOf })
  const toDelete = [...plan.delete, ...freed]
  await deleteLocalBranches(toDelete)

  if (!toDelete.includes(initialBranch)) await run(['git', 'checkout', initialBranch])

  if (skipped.length > 0) {
    warn(`Branches skipped by a conflict or failed checkout (fix them by hand): ${skipped.join(', ')}`)
    process.exitCode = 1
  }

  await deleteMergedRemoteBranches({ baseBranch, isProtected, isMine })
}

/**
 * Branches presas em outra worktree não podem ser checked out aqui, só a da worktree atual.
 * @param {{ isProtected: IsProtected, workTrees: WorkTree[] }} params
 */
async function listCandidates({ isProtected, workTrees }) {
  const elsewhere = workTrees.filter(workTree => !workTree.isCurrent).map(workTree => workTree.branch)
  return (await listLocalBranches()).filter(({ name }) => !isProtected(name) && !elsewhere.includes(name))
}

/**
 * Mantém a branch de produção em dia sem nunca reescrevê-la: só fast-forward.
 * @param {{ defaultBranch: string, workTrees: WorkTree[] }} params
 */
async function updateDefaultBranch({ defaultBranch, workTrees }) {
  if (!(await resolveRef(`refs/heads/${defaultBranch}`))) return

  const workTree = workTrees.find(({ branch }) => branch === defaultBranch)
  if (workTree && !workTree.isCurrent) return

  const result = workTree
    ? await run(['git', 'merge', '--ff-only', `origin/${defaultBranch}`])
    : await fastForward(defaultBranch)

  if (!result.success) {
    warn(`Could not fast-forward ${defaultBranch}, kept as it was`)
  }
}

/**
 * @param {import('./plan.js').RebaseItem[]} items
 * @param {string} baseBranch
 * @returns {Promise<string[]>} branches que não puderam ser rebaseadas
 */
async function rebaseAndPush(items, baseBranch) {
  const skipped = []
  const toPush = []
  for (const item of items) {
    const checkout = await run(['git', 'checkout', item.name])
    if (!checkout.success) {
      warn(`${item.name}: skipped, could not check it out, kept as it was`)
      skipped.push(item.name)
      continue
    }

    const rebase = await applyOrAbort(['rebase', baseBranch])
    if (!rebase.success) {
      warn(`${item.name}: skipped, conflict when rebasing onto ${baseBranch}, kept as it was`)
      skipped.push(item.name)
      continue
    }

    if (item.push.skipped) success(`${item.name}: rebased onto ${baseBranch}, not pushed because ${item.push.skipped}`)
    else toPush.push(item)
  }

  if (toPush.length === 0) return skipped

  // Lease: entre o fetch e a confirmação alguém pode ter feito push, e esse trabalho não pode ser sobrescrito.
  const rejected = await forcePushBranches(new Map(toPush.map(item => [item.name, item.remoteSha])))
  for (const { name, push } of toPush) {
    if (rejected.has(name)) warn(`${name}: rebased onto ${baseBranch}, but the push failed: ${rejected.get(name)}`)
    else success(`${name}: rebased onto ${baseBranch} and ${push.pushed}`)
  }
  if (rejected.size > 0) process.exitCode = 1
  return skipped
}

/**
 * @param {{ workTrees: WorkTree[], isProtected: IsProtected, mergeStateOf: (branch: string) => Promise<import('./merge-state.js').MergeState> }} params
 * @returns {Promise<string[]>} branches já mergeadas que as worktrees removidas prendiam
 */
async function removeWorkTrees({ workTrees, isProtected, mergeStateOf }) {
  const merged = []
  for (const workTree of workTrees) {
    const removed = await run(['git', 'worktree', 'remove', workTree.path])
    if (!removed.success) {
      warn(`Could not remove worktree ${workTree.path}: ${summarizeGitError(removed.stderr)}`)
      process.exitCode = 1
      continue
    }
    success(`Removed worktree ${workTreeLabel(workTree)}`)

    const { branch } = workTree
    if (!branch || isProtected(branch)) continue

    const { state } = await mergeStateOf(branch)
    if (state === 'merged') merged.push(branch)
    else if (state !== 'no-own-commits')
      warn(`${branch}: was held by a worktree and was not rebased, run theo repo clean again`)
  }
  return merged
}

/** @param {string[]} branches */
async function deleteLocalBranches(branches) {
  if (branches.length === 0) info('No local branch to delete')

  for (const branch of branches) {
    const deleted = await run(['git', 'branch', '-D', branch])
    if (deleted.success) {
      success(`Deleted local branch ${branch}`)
    } else {
      warn(`Could not delete local branch ${branch}: ${deleted.stderr}`)
      process.exitCode = 1
    }
  }
}

/** @param {{ baseBranch: string, isProtected: IsProtected, isMine: (author: string) => boolean }} params */
async function deleteMergedRemoteBranches({ baseBranch, isProtected, isMine }) {
  const mergeStateOf = await mergeStateAgainst(`origin/${baseBranch}`)
  const authors = [...(await listRemoteBranches('authoremail:trim'))].filter(([branch]) => !isProtected(branch))
  const entries = await mapWithConcurrency(authors, GIT_CONCURRENCY, async ([branch, author]) => ({
    branch,
    author,
    mine: isMine(author),
    state: (await mergeStateOf(`origin/${branch}`)).state
  }))

  const merged = entries
    .filter(({ state }) => state === 'merged')
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.branch.localeCompare(b.branch))

  if (merged.length === 0) {
    info('No remote branch to delete')
    return
  }

  // No Azure DevOps só dá para deletar branch que você criou: o autor evita escolher às cegas.
  const selected = await promptCheckbox(
    'Select remote branches to delete (yours come first)',
    merged.map(({ branch, author, mine }) => ({
      value: branch,
      name: mine ? branch : `${branch} ${chalk.dim(`(${author})`)}`
    }))
  )
  if (selected.length === 0) return

  const rejected = await deleteRemoteBranches(selected)
  for (const branch of selected) {
    if (rejected.has(branch)) warn(`Could not delete remote branch ${branch}: ${rejected.get(branch)}`)
    else success(`Deleted remote branch ${branch}`)
  }

  if (rejected.size > 0) {
    process.exitCode = 1
    info(
      "On Azure DevOps deleting a branch takes the 'Force Push' permission, given only to who created it: ask the author of the pull request"
    )
  }
}
