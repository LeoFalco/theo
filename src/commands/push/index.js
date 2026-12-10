import { $ } from '../../core/exec.js'
import { isProtectedBranch, resolveDefaultBranch } from '../../core/default-branch.js'
import { error, info } from '../../core/patch-console-log.js'

class PushCommand {
  install ({ program }) {
    program
      .command('push')
      .description('push the current branch to origin')
      .action(this.action.bind(this))
  }

  async action () {
    const statusResult = await $('git status --porcelain')
    if (statusResult && statusResult.length) {
      error('Repo is dirty, please commit or stash changes before running this script')
      process.exit(1)
    }

    const currentBranchName = await $('git rev-parse --abbrev-ref HEAD')
    const defaultBranch = await resolveDefaultBranch()
    if (currentBranchName === defaultBranch || isProtectedBranch(currentBranchName)) {
      throw new Error(`Refusing to force-push the shared branch ${currentBranchName}`)
    }

    await $(`git push origin ${currentBranchName} -u --force-with-lease --no-verify`)
    info(`pushed branch ${currentBranchName}`)
  }
}

export default new PushCommand()
