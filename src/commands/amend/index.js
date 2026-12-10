import { $ } from '../../core/exec.js'
import { isProtectedBranch, resolveDefaultBranch } from '../../core/default-branch.js'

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
    if (currentBranch === defaultBranch || isProtectedBranch(currentBranch)) {
      throw new Error(`Refusing to amend and force-push the shared branch ${currentBranch}`)
    }

    // on a branch fresh from the default one, HEAD is someone else's commit
    const ownCommits = await $(['git', 'rev-list', '--count', `origin/${defaultBranch}..HEAD`])
    if (Number(ownCommits) === 0) {
      throw new Error(`No commit of ${currentBranch} to amend, commit first`)
    }

    await $('git add -A')
    await $('git commit --amend --no-verify --no-edit')
    await $(`git push --force-with-lease --no-verify --set-upstream origin ${currentBranch}`)
  }
}

export default new RebaseCommand()
