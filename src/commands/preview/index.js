import { $ } from '../../core/exec.js'
import { info } from '../../core/patch-console-log.js'
import { isProtectedBranch, resolveDefaultBranch } from '../../core/default-branch.js'

class PreviewCommand {
  install ({ program }) {
    program
      .command('preview')
      .description('push current branch to preview environment')
      .argument('[preview_branch_name]', 'branch to force-push HEAD to, defaults to preview')
      .action(this.action.bind(this))
  }

  async action (previewBranchName) {
    previewBranchName = previewBranchName || 'preview'
    if (previewBranchName !== 'preview' && (isProtectedBranch(previewBranchName) || previewBranchName === await resolveDefaultBranch())) {
      throw new Error(`Refusing to force-push to the shared branch ${previewBranchName}`)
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
