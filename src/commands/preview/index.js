import { $ } from '../../core/exec.js'
import { refuseSharedBranch, resolveDefaultBranch } from '../../core/git.js'
import { success } from '../../core/log.js'

const PREVIEW_BRANCH = 'preview'

export function install({ program }) {
  program
    .command('preview')
    .description('push current branch to preview environment')
    .argument('[preview_branch_name]', `branch to force-push HEAD to, defaults to ${PREVIEW_BRANCH}`)
    .action(action)
}

export async function action(branch = PREVIEW_BRANCH) {
  // preview is a shared branch too, but overwriting it is what this command is for
  if (branch !== PREVIEW_BRANCH) refuseSharedBranch(branch, await resolveDefaultBranch(), 'force-push to')

  await $(['git', 'push', 'origin', `HEAD:refs/heads/${branch}`, '-f', '--no-verify'])
  success(`Pushed HEAD to ${branch}`)
}
