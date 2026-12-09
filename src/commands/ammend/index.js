import { $ } from '../../core/exec.js'
import { resolveDefaultBranch } from '../../core/default-branch.js'

class RebaseCommand {
  install ({ program }) {
    program
      .command('amend')
      .description('git amend and push')
      .action(this.action.bind(this))
  }

  async action () {
    const currentBranch = await $('git rev-parse --abbrev-ref HEAD')
    const defaultBranch = await resolveDefaultBranch()
    if (currentBranch === defaultBranch) {
      throw new Error(`Refusing to amend and force-push the default branch ${defaultBranch}`)
    }

    await $('git add -A')
    await $('git commit --amend --no-verify --no-edit')
    await $(`git push --force-with-lease --no-verify --set-upstream origin ${currentBranch}`)
  }
}

export default new RebaseCommand()
