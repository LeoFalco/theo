import { UserError } from '../../core/errors.js'
import { $ } from '../../core/exec.js'
import { info } from '../../core/patch-console-log.js'
import { isSharedBranch, resolveDefaultBranch } from '../../core/git.js'

const PREVIEW_BRANCH = 'preview'

class PreviewCommand {
  install ({ program }) {
    program
      .command('preview')
      .description('push current branch to preview environment')
      .argument('[preview_branch_name]', `branch to force-push HEAD to, defaults to ${PREVIEW_BRANCH}`)
      .action(this.action.bind(this))
  }

  async action (previewBranchName = PREVIEW_BRANCH) {
    // preview is a shared branch too, but overwriting it is what this command is for
    if (previewBranchName !== PREVIEW_BRANCH && isSharedBranch(previewBranchName, await resolveDefaultBranch())) {
      throw new UserError(`Refusing to force-push to the shared branch ${previewBranchName}`)
    }
    const previewTagExitCode = await $(`git rev-parse --verify ${previewBranchName}`, { returnProperty: 'exitCode', reject: false })
    if (previewTagExitCode === 0) {
      await $(`git tag -d ${previewBranchName}`, { reject: false })
    }

    await $(`git push origin HEAD:refs/heads/${previewBranchName} -f --no-verify`)
    info(`branch "${previewBranchName}" pushed`)
  }
}

export default new PreviewCommand()
