// @ts-check

import { $, run } from '../../core/exec.js'
import { heading, info, success, warn } from '../../core/log.js'
import { listWorkTrees, removableWorkTrees, workTreeLabel } from '../../core/worktrees.js'
import { plural } from '../../utils/plural.js'
import { promptConfirm } from '../../utils/prompt.js'
import { extractLockPid, isProcessAlive } from './lock.js'

/** @typedef {import('../../core/worktrees.js').WorkTree} WorkTree */

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install({ program }) {
  program
    .command('worktree')
    .description('worktree commands')
    .command('clean')
    .description('remove all worktrees of the current git project')
    .option('-f, --force', 'remove worktrees even with uncommitted changes')
    .option('-y, --yes', 'skip all confirmation prompts, including forcing removal of locked worktrees')
    .action(action)
}

/** @param {{ force?: boolean, yes?: boolean }} options */
export async function action(options) {
  const workTrees = await listWorkTrees()
  const removable = removableWorkTrees(workTrees)

  if (removable.length === 0) {
    info('No worktree to remove')
    return
  }

  heading('Worktrees to remove')
  for (const workTree of removable) {
    console.log(`  ${workTreeLabel(workTree)}`)
  }
  console.log('')

  if (
    !options.yes &&
    !(await promptConfirm(`Remove ${plural(removable.length, 'worktree')}?`, {
      default: false
    }))
  ) {
    info('Cancelled, nothing was removed')
    return
  }

  const failed = []
  for (const workTree of removable) {
    if (!(await removeWorkTree(workTree, options))) failed.push(workTree.path)
  }

  await $(['git', 'worktree', 'prune'])

  const current = workTrees.find(workTree => workTree.isCurrent)
  if (current && !current.isMain) {
    warn(
      `The current directory (${current.path}) is a worktree too and was not removed, leave it and run the command again`
    )
  }

  if (failed.length > 0) {
    warn(`Worktrees not removed (use --force if they have uncommitted changes): ${failed.join(', ')}`)
    process.exitCode = 1
  }
}

/**
 * @param {WorkTree} workTree
 * @param {{ force?: boolean, yes?: boolean }} options
 * @returns {Promise<boolean>} whether it was removed
 */
async function removeWorkTree(workTree, { force, yes }) {
  const holder = workTree.locked ? lockHolder(workTree) : null
  if (holder) {
    if (!yes && !(await promptConfirm(`Worktree ${workTree.path} ${holder}. Remove it anyway?`, { default: false }))) {
      warn(`Worktree ${workTree.path} ${holder}, not removed`)
      return false
    }
    info(`Removing ${workTree.path} despite its active lock, as requested`)
  }

  if (workTree.locked) {
    const unlocked = await run(['git', 'worktree', 'unlock', workTree.path])
    if (!unlocked.success) {
      warn(`Could not unlock ${workTree.path}: ${unlocked.stderr}`)
      return false
    }
  }

  const removed = await run(['git', 'worktree', 'remove', workTree.path, ...(force || holder ? ['--force'] : [])])
  if (removed.success) success(`Removed worktree ${workTreeLabel(workTree)}`)
  else warn(`Could not remove ${workTree.path}: ${removed.stderr}`)
  return removed.success
}

/**
 * @param {WorkTree} workTree - a locked one
 * @returns {string | null} what holds the lock, null when the process that took it is gone
 */
function lockHolder({ path, lockReason }) {
  const pid = extractLockPid(lockReason)
  if (pid === undefined)
    return `is locked (${lockReason || 'no reason given'}) and the process that owns it could not be identified`
  if (isProcessAlive(pid)) return `is in use by a running process (pid ${pid})`

  info(`Unlocking ${path}, its lock is stale (pid ${pid} is not running anymore)`)
  return null
}
