import { UserError } from '../../core/errors.js'
import { $, run } from '../../core/exec.js'
import { assertCleanWorkingTree, currentBranch, fastForward, forcePush, isSharedBranch, resolveDefaultBranch, userEmail } from '../../core/git.js'
import { info, warn } from '../../core/log.js'

export function install ({ program }) {
  program
    .command('rebase')
    .description('rebase the current branch on top of the default branch')
    .option('-p, --push', 'force-push the rebased branch')
    .option('-f, --force', 'push even when the last commit of the branch is not yours')
    .option('-b, --base-branch <branch>', 'specify the base branch')
    .action(action)
}

export async function action (options) {
  await assertCleanWorkingTree()

  const branch = await currentBranch()
  const defaultBranch = await resolveDefaultBranch()
  const baseBranch = options.baseBranch || defaultBranch

  const isShared = isSharedBranch(branch, defaultBranch)

  if (options.push && isShared && branch !== baseBranch) {
    throw new UserError(`Refusing to rebase and force-push the shared branch ${branch}`)
  }

  // counted before any fetch: a branch just created from the base has 0 and must never be deleted as "merged"
  const ownCommits = await run(['git', 'rev-list', '--count', 'HEAD', '--not', baseBranch, `origin/${baseBranch}`])
  const hadOwnCommits = ownCommits.success && Number(ownCommits.stdout) > 0

  await $(['git', 'fetch', '--prune'])

  if (branch === baseBranch || !(await fastForward(baseBranch)).success) {
    await $(['git', 'checkout', baseBranch])
    await $(['git', 'pull', 'origin', baseBranch])
    await $(['git', 'checkout', branch])
  }

  await $(['git', 'rebase', baseBranch])

  if (branch === baseBranch) return

  const isMerged = hadOwnCommits && Number(await $(['git', 'rev-list', '--count', `${baseBranch}..HEAD`])) === 0
  if (isMerged) {
    if (isShared) return
    info('Current branch is already merged, deleting it')
    await $(['git', 'checkout', baseBranch])
    await $(['git', 'branch', '-D', branch])
    return
  }

  if (options.push) await push(branch, options)
}

async function push (branch, { force }) {
  const me = await userEmail()
  const author = await $(['git', 'log', '-1', '--pretty=format:%ae', branch])

  if (!me || me !== author) {
    if (!force) {
      throw new UserError(`You are not the author of the branch ${branch}, skipping push, use --force to override`)
    }
    warn(`You are not the author of the branch ${branch}, but pushing anyway`)
  }

  await forcePush(branch)
}
