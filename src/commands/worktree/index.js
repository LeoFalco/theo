// @ts-check

import { $, run } from '../../core/exec.js'
import { info, warn } from '../../core/log.js'
import { listWorkTrees, removableWorkTrees, workTreeLabel } from '../../core/worktrees.js'
import { promptConfirm } from '../../utils/prompt.js'
import { extractLockPid, isProcessAlive } from './lock.js'

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install ({ program }) {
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
export async function action (options) {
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

  if (!options.yes && !await promptConfirm(`Remover ${removable.length} worktree${removable.length === 1 ? '' : 's'}?`, { default: false })) {
    info('Cancelado — nada foi removido.')
    return
  }

  const failed = []
  for (const workTree of removable) {
    info(`Removendo worktree ${workTreeLabel(workTree)}`)

    let forceRemove = Boolean(options.force)

    if (workTree.locked) {
      const pid = extractLockPid(workTree.lockReason)
      const alive = pid !== undefined ? isProcessAlive(pid) : undefined

      if (alive === false) {
        info(`Lock obsoleto detectado em ${workTree.path} (pid ${pid} não está mais em execução) — desbloqueando`)
      } else {
        const reason = alive
          ? `está em uso por um processo ativo (pid ${pid})`
          : `está bloqueada (${workTree.lockReason || 'sem motivo informado'}) e não foi possível identificar o processo dono`

        if (!options.yes && !await promptConfirm(`Worktree ${workTree.path} ${reason}. Remover mesmo assim?`, { default: false })) {
          warn(`Worktree ${workTree.path} ${reason} — não removida.`)
          failed.push(workTree.path)
          continue
        }

        info(`Removendo ${workTree.path} mesmo com o lock ativo, a pedido do usuário`)
        forceRemove = true
      }

      const unlockResult = await run(['git', 'worktree', 'unlock', workTree.path])
      if (!unlockResult.success) {
        warn(`Não foi possível desbloquear ${workTree.path}: ${unlockResult.stderr}`)
        failed.push(workTree.path)
        continue
      }
    }

    const result = await run(['git', 'worktree', 'remove', workTree.path, ...(forceRemove ? ['--force'] : [])])
    if (!result.success) {
      warn(`Não foi possível remover ${workTree.path}: ${result.stderr}`)
      failed.push(workTree.path)
    }
  }

  await $(['git', 'worktree', 'prune'])

  const current = workTrees.find((workTree) => workTree.isCurrent)
  if (current && !current.isMain) {
    warn(`O diretório atual (${current.path}) também é uma worktree e não foi removido — saia dele e rode o comando de novo.`)
  }

  if (failed.length > 0) {
    warn(`Worktrees não removidas (use --force se houver alterações não commitadas): ${failed.join(', ')}`)
    process.exitCode = 1
  }
}
