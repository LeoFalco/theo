import { assertCleanWorkingTree, currentBranch, forcePush, refuseSharedBranch } from '../../core/git.js'
import { info } from '../../core/log.js'

export function install ({ program }) {
  program
    .command('push')
    .description('push the current branch to origin')
    .action(action)
}

export async function action () {
  await assertCleanWorkingTree()

  const branch = await currentBranch()
  await refuseSharedBranch(branch, 'force-push')

  await forcePush(branch)
  info(`pushed branch ${branch}`)
}
