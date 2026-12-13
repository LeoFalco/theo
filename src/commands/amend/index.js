import { UserError } from '../../core/errors.js'
import { $ } from '../../core/exec.js'
import { currentBranch, isSharedBranch, resolveDefaultBranch } from '../../core/git.js'

class AmendCommand {
  install ({ program }) {
    program
      .command('amend')
      .description('git amend and push')
      .action(this.action.bind(this))
  }

  async action () {
    const branch = await currentBranch()
    const defaultBranch = await resolveDefaultBranch()
    if (isSharedBranch(branch, defaultBranch)) {
      throw new UserError(`Refusing to amend and force-push the shared branch ${branch}`)
    }

    // on a branch fresh from the default one, HEAD is someone else's commit
    const ownCommits = await $(['git', 'rev-list', '--count', `origin/${defaultBranch}..HEAD`])
    if (Number(ownCommits) === 0) {
      throw new UserError(`No commit of ${branch} to amend, commit first`)
    }

    await $('git add -A')
    await $('git commit --amend --no-verify --no-edit')
    await $(`git push --force-with-lease --no-verify --set-upstream origin ${branch}`)
  }
}

export default new AmendCommand()
