import { UserError } from '../../core/errors.js'
import { $ } from '../../core/exec.js'
import { currentBranch, forcePush, refuseSharedBranch, resolveDefaultBranch } from '../../core/git.js'

export function install ({ program }) {
  program
    .command('amend')
    .description('git amend and push')
    .action(action)
}

export async function action () {
  const branch = await currentBranch()
  const defaultBranch = await resolveDefaultBranch()
  refuseSharedBranch(branch, defaultBranch, 'amend and force-push')

  // on a branch fresh from the default one, HEAD is someone else's commit
  const ownCommits = await $(['git', 'rev-list', '--count', `origin/${defaultBranch}..HEAD`])
  if (Number(ownCommits) === 0) {
    throw new UserError(`No commit of ${branch} to amend, commit first`)
  }

  await $(['git', 'add', '-A'])
  await $(['git', 'commit', '--amend', '--no-verify', '--no-edit'])
  await forcePush(branch)
}
