import { UserError } from '../../core/errors.js'
import { $, run } from '../../core/exec.js'
import {
  assertCleanWorkingTree,
  currentBranch,
  forcePush,
  isSharedBranch,
  ownAuthorFilter,
  refuseSharedBranch,
  resolveDefaultBranch,
  updateBaseBranch
} from '../../core/git.js'
import { info, success, warn } from '../../core/log.js'
import { listWorkTrees } from '../../core/worktrees.js'

export function install({ program }) {
  program
    .command('rebase')
    .description('rebase the current branch on top of the default branch')
    .option('-p, --push', 'force-push the rebased branch')
    .option('-f, --force', 'push even when the last commit of the branch is not yours')
    .option('-b, --base-branch <branch>', 'specify the base branch')
    .action(action)
}

export async function action(options) {
  await assertCleanWorkingTree()

  const branch = await currentBranch()
  const defaultBranch = await resolveDefaultBranch()
  const baseBranch = options.baseBranch || defaultBranch

  if (options.push && branch !== baseBranch) refuseSharedBranch(branch, defaultBranch, 'rebase and force-push')

  // counted before any fetch: a branch just created from the base has 0 and must never be deleted as "merged"
  const ownCommits = await run(['git', 'rev-list', '--count', 'HEAD', '--not', baseBranch, `origin/${baseBranch}`])
  const hadOwnCommits = ownCommits.success && Number(ownCommits.stdout) > 0

  await $(['git', 'fetch', '--prune', 'origin'])

  await updateBaseBranch({ baseBranch, workTrees: await listWorkTrees(), initialBranch: branch })
  if (branch === baseBranch) return

  await $(['git', 'rebase', baseBranch])

  const isMerged = hadOwnCommits && Number(await $(['git', 'rev-list', '--count', `${baseBranch}..HEAD`])) === 0
  if (isMerged) {
    if (isSharedBranch(branch, defaultBranch)) return
    info(`${branch} is already merged, deleting it`)
    await $(['git', 'checkout', baseBranch])
    await $(['git', 'branch', '-D', branch])
    success(`Deleted local branch ${branch}`)
    return
  }

  success(`Rebased ${branch} onto ${baseBranch}`)
  if (options.push) await push(branch, options)
}

async function push(branch, { force }) {
  const isMine = await ownAuthorFilter()
  const author = await $(['git', 'log', '-1', '--pretty=format:%ae', 'HEAD'])

  if (!isMine(author)) {
    if (!force) {
      throw new UserError(
        `You are not the author of the last commit of ${branch}, not pushed: use --force to push anyway`
      )
    }
    warn(`You are not the author of the last commit of ${branch}, pushing anyway`)
  }

  await forcePush(branch)
  success(`Pushed branch ${branch}`)
}
