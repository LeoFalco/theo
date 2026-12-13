import { $ } from '../../core/exec.js'
import { UserError } from '../../core/errors.js'
import { currentBranch, isSharedBranch, refExists, resolveDefaultBranch } from '../../core/git.js'
import { info, warn } from '../../core/patch-console-log.js'

class DeleteCommand {
  install ({ program }) {
    program
      .command('delete')
      .description('delete a branch or tag')
      .argument('[branch_or_tag_name]', 'branch or tag to delete, defaults to current branch')
      .option('-r, --remote', 'also delete remote branch or tag')
      .action(this.action.bind(this))
  }

  async action (branchOrTagName, { remote }) {
    branchOrTagName = (branchOrTagName || '').trim().replace(/^origin\//, '') || await currentBranch()

    const defaultBranch = await resolveDefaultBranch()

    if (isSharedBranch(branchOrTagName, defaultBranch)) {
      throw new UserError(`Refusing to delete the shared branch ${branchOrTagName}`)
    }

    await $(`git checkout ${defaultBranch}`)

    const [hasLocalBranch, hasTag, hasRemoteBranch, hasRemoteTag] = await Promise.all([
      refExists(`refs/heads/${branchOrTagName}`),
      refExists(`refs/tags/${branchOrTagName}`),
      refExists(`refs/remotes/origin/${branchOrTagName}`),
      this.remoteTagExists(branchOrTagName)
    ])

    const promises = []

    if (hasLocalBranch) {
      promises.push(this.deleteLocalBranch(branchOrTagName))
    } else {
      warn('Local branch does not exist')
    }

    if (hasTag) {
      promises.push(this.deleteLocalTag(branchOrTagName))
    } else {
      warn('Local tag does not exist')
    }

    if (hasRemoteBranch && !remote) {
      info('Remote branch exists, but not deleting because --remote flag was not set')
    }

    if (hasRemoteTag && !remote) {
      info('Remote tag exists, but not deleting because --remote flag was not set')
    }

    if (!hasRemoteBranch && remote) {
      warn('Remote branch does not exist')
    }

    if (!hasRemoteTag && remote) {
      warn('Remote tag does not exist')
    }

    if (hasRemoteBranch && remote) {
      promises.push(this.deleteRemoteBranch(branchOrTagName))
    }

    if (hasRemoteTag && remote) {
      promises.push(this.deleteRemoteTag(branchOrTagName))
    }

    await Promise.all(promises)

    await $('git remote prune origin')
  }

  async deleteLocalTag (branchOrTagName) {
    await $(`git tag -d ${branchOrTagName}`)
    info('Deleted local tag')
  }

  async deleteLocalBranch (branchOrTagName) {
    await $(`git branch -D ${branchOrTagName}`)
    info('Deleted local branch')
  }

  async deleteRemoteBranch (branchOrTagName) {
    await $(`git push origin :refs/heads/${branchOrTagName} --no-verify`)
    info('Deleted remote branch')
  }

  async deleteRemoteTag (branchOrTagName) {
    await $(`git push origin :refs/tags/${branchOrTagName} --no-verify`)
    info('Deleted remote tag')
  }

  async remoteTagExists (branchOrTagName) {
    return await $(['git', 'ls-remote', '--exit-code', '--tags', 'origin', `refs/tags/${branchOrTagName}`], { reject: false, returnProperty: 'exitCode' }) === 0
  }
}

export default new DeleteCommand()
