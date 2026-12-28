import { $, run } from '../../core/exec.js'
import { currentBranch, refuseSharedBranch, resolveDefaultBranch, resolveRef } from '../../core/git.js'
import { info, success, warn } from '../../core/log.js'

export function install({ program }) {
  program
    .command('delete')
    .description('delete a branch or tag')
    .argument('[branch_or_tag_name]', 'branch or tag to delete, defaults to current branch')
    .option('-r, --remote', 'also delete remote branch or tag')
    .action(action)
}

/**
 * @param {string | undefined} branchOrTagName
 * @param {{ remote?: boolean }} options
 */
export async function action(branchOrTagName, { remote }) {
  const name = (branchOrTagName || '').trim().replace(/^origin\//, '') || (await currentBranch())

  const defaultBranch = await resolveDefaultBranch()
  refuseSharedBranch(name, defaultBranch, 'delete')

  // git does not delete the branch it is on
  await $(['git', 'checkout', defaultBranch])

  await deleteLocal('branch', await resolveRef(`refs/heads/${name}`), ['git', 'branch', '-D', name])
  await deleteLocal('tag', await resolveRef(`refs/tags/${name}`), ['git', 'tag', '-d', name])
  await deleteRemote('branch', await resolveRef(`refs/remotes/origin/${name}`), `refs/heads/${name}`, remote)
  await deleteRemote('tag', await remoteTagExists(name), `refs/tags/${name}`, remote)

  await $(['git', 'remote', 'prune', 'origin'])
}

async function deleteLocal(kind, exists, command) {
  if (!exists) {
    warn(`Local ${kind} does not exist`)
    return
  }

  await $(command)
  success(`Deleted local ${kind}`)
}

async function deleteRemote(kind, exists, ref, requested) {
  if (!requested) {
    if (exists) info(`Remote ${kind} kept, use --remote to delete it too`)
    return
  }

  if (!exists) {
    warn(`Remote ${kind} does not exist`)
    return
  }

  await $(['git', 'push', 'origin', `:${ref}`, '--no-verify'])
  success(`Deleted remote ${kind}`)
}

async function remoteTagExists(name) {
  return (await run(['git', 'ls-remote', '--exit-code', '--tags', 'origin', `refs/tags/${name}`], { log: 'none' }))
    .success
}
