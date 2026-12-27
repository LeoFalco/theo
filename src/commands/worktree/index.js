// @ts-check

import { $, run } from '../../core/exec.js'
import { info, warn } from '../../core/log.js'
import { listWorkTrees, removableWorkTrees, workTreeLabel } from '../../core/worktrees.js'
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
    info('Nenhuma worktree para remover.')
    return
  }

  console.log('')
  console.log('Worktrees a remover:')
  for (const workTree of removable) {
    console.log(`  ${workTreeLabel(workTree)}`)
  }
  console.log('')

  if (
    !options.yes &&
    !(await promptConfirm(`Remover ${removable.length} worktree${removable.length === 1 ? '' : 's'}?`, {
      default: false
    }))
  ) {
    info('Cancelado — nada foi removido.')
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
      `O diretório atual (${current.path}) também é uma worktree e não foi removido — saia dele e rode o comando de novo.`
    )
  }

  if (failed.length > 0) {
    warn(`Worktrees não removidas (use --force se houver alterações não commitadas): ${failed.join(', ')}`)
    process.exitCode = 1
  }
}

/**
 * @param {WorkTree} workTree
 * @param {{ force?: boolean, yes?: boolean }} options
 * @returns {Promise<boolean>} whether it was removed
 */
async function removeWorkTree(workTree, { force, yes }) {
  info(`Removendo worktree ${workTreeLabel(workTree)}`)

  const holder = workTree.locked ? lockHolder(workTree) : null
  if (holder) {
    if (
      !yes &&
      !(await promptConfirm(`Worktree ${workTree.path} ${holder}. Remover mesmo assim?`, { default: false }))
    ) {
      warn(`Worktree ${workTree.path} ${holder} — não removida.`)
      return false
    }
    info(`Removendo ${workTree.path} mesmo com o lock ativo, a pedido do usuário`)
  }

  if (workTree.locked) {
    const unlocked = await run(['git', 'worktree', 'unlock', workTree.path])
    if (!unlocked.success) {
      warn(`Não foi possível desbloquear ${workTree.path}: ${unlocked.stderr}`)
      return false
    }
  }

  const removed = await run(['git', 'worktree', 'remove', workTree.path, ...(force || holder ? ['--force'] : [])])
  if (!removed.success) warn(`Não foi possível remover ${workTree.path}: ${removed.stderr}`)
  return removed.success
}

/**
 * @param {WorkTree} workTree - a locked one
 * @returns {string | null} what holds the lock, null when the process that took it is gone
 */
function lockHolder({ path, lockReason }) {
  const pid = extractLockPid(lockReason)
  if (pid === undefined)
    return `está bloqueada (${lockReason || 'sem motivo informado'}) e não foi possível identificar o processo dono`
  if (isProcessAlive(pid)) return `está em uso por um processo ativo (pid ${pid})`

  info(`Lock obsoleto detectado em ${path} (pid ${pid} não está mais em execução) — desbloqueando`)
  return null
}
