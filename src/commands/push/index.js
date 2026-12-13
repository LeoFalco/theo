import { UserError } from '../../core/errors.js'
import { $ } from '../../core/exec.js'
import { assertCleanWorkingTree, currentBranch, isSharedBranch, resolveDefaultBranch } from '../../core/git.js'
import { info } from '../../core/patch-console-log.js'

class PushCommand {
  install ({ program }) {
    program
      .command('push')
      .description('push the current branch to origin')
      .action(this.action.bind(this))
  }

  async action () {
    await assertCleanWorkingTree()

    const branch = await currentBranch()
    if (isSharedBranch(branch, await resolveDefaultBranch())) {
      throw new UserError(`Refusing to force-push the shared branch ${branch}`)
    }

    await $(`git push origin ${branch} -u --force-with-lease --no-verify`)
    info(`pushed branch ${branch}`)
  }
}

export default new PushCommand()
