import { UserError } from '../../core/errors.js'
import { $, run } from '../../core/exec.js'
import { currentBranch, resolveDefaultBranch } from '../../core/git.js'

export function install ({ program }) {
  program
    .command('homolog')
    .description('push current branch to homolog environment')
    .action(action)
}

export async function action () {
  const initialBranch = await currentBranch()
  const defaultBranch = await resolveDefaultBranch()

  try {
    await rebuildHomolog({ initialBranch, defaultBranch })
  } finally {
    // must not hide the error that interrupted the rebuild
    await run(['git', 'checkout', initialBranch])
  }
}

/** Works on a detached HEAD, so the commits of a local homolog are never at risk. */
async function rebuildHomolog ({ initialBranch, defaultBranch }) {
  // explicit refspec: a --single-branch clone does not fetch homolog by default
  await $(['git', 'fetch', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*'])

  const remoteHomolog = await run(['git', 'rev-parse', '--verify', '--quiet', 'refs/remotes/origin/homolog'])
  await $(['git', 'checkout', '--detach', remoteHomolog.success ? 'origin/homolog' : `origin/${defaultBranch}`])
  await applyOrAbort(['git', 'rebase', `origin/${defaultBranch}`], `rebase homolog onto ${defaultBranch}`)

  for (const commit of pendingCommits(await $(['git', 'cherry', 'HEAD', initialBranch]))) {
    await applyOrAbort(['git', 'cherry-pick', commit], `cherry-pick ${commit} onto homolog`)
  }

  // the lease expects the homolog that was rebased, or none at all ("homolog:" with an empty value)
  const lease = `--force-with-lease=homolog:${remoteHomolog.stdout}`
  const pushed = await run(['git', 'push', 'origin', 'HEAD:refs/heads/homolog', lease, '--no-verify'])
  if (!pushed.success) {
    throw new UserError(pushed.stderr.includes('stale info')
      ? `Someone else pushed homolog while it was being rebuilt, nothing was pushed: run theo homolog again\n\n${pushed.stderr}`
      : `Could not push homolog\n\n${pushed.stderr}`)
  }
}

/**
 * @param {string[]} command - a git operation that stops half way on a conflict
 * @param {string} description
 */
async function applyOrAbort (command, description) {
  const { success, stderr } = await run(command)
  if (success) return

  const [git, operation] = command
  await run([git, operation, '--abort'])
  throw new UserError(`Could not ${description}, nothing was pushed\n\n${stderr}`)
}

// `git cherry` marks with "+" the commits whose patch is not on the upstream yet
function pendingCommits (cherryOutput) {
  return cherryOutput.split('\n')
    .filter(line => line.startsWith('+ '))
    .map(line => line.slice(2))
}
