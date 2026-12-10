import { $ } from '../../core/exec.js'
import { resolveDefaultBranch } from '../../core/default-branch.js'

// `git cherry` marks with "+" the commits whose patch is not on the upstream yet
export function pendingCommits (cherryOutput) {
  return cherryOutput.split('\n')
    .filter(line => line.startsWith('+ '))
    .map(line => line.slice(2).trim())
}

class PreviewCommand {
  install ({ program }) {
    program
      .command('homolog')
      .description('push current branch to homolog environment')
      .action(this.action.bind(this))
  }

  async action () {
    const initialBranch = await $('git rev-parse --abbrev-ref HEAD').then(result => result.trim())
    const defaultBranch = await resolveDefaultBranch()

    // checkout default branch
    await $(`git checkout ${defaultBranch}`)

    // update default branch
    await $(`git pull origin ${defaultBranch}`)

    // delete local homolog branch
    await $('git branch -D homolog', { reject: false })

    const homologBranchExistsOnRemote = await $('git ls-remote --exit-code --heads origin homolog', { returnProperty: 'exitCode', reject: false }).then(result => result === 0)

    // the lease expects the remote homolog we rebase on, or none at all ("homolog:" with an empty value)
    let leaseSha = ''
    if (homologBranchExistsOnRemote) {
      await $('git fetch origin homolog:homolog')
      leaseSha = await $('git rev-parse homolog').then(result => result.trim())
      await $('git checkout homolog')
    } else {
      await $('git checkout -b homolog')
    }

    // rebase homolog branch on top of default branch
    const rebased = await $(`git rebase ${defaultBranch}`, { reject: false, returnProperty: 'all' })
    if (!rebased.success) {
      await $('git rebase --abort', { reject: false })
      await $(`git checkout ${initialBranch}`)
      throw new Error(`Could not rebase homolog onto ${defaultBranch}, nothing was pushed\n\n${rebased.stderr}`)
    }

    const commitHashes = pendingCommits(await $(`git cherry homolog ${initialBranch}`))

    for (const commitHash of commitHashes) {
      const picked = await $(`git cherry-pick ${commitHash}`, { reject: false, returnProperty: 'all' })
      if (!picked.success) {
        await $('git cherry-pick --abort', { reject: false })
        await $(`git checkout ${initialBranch}`)
        throw new Error(`Could not cherry-pick ${commitHash} onto homolog, nothing was pushed\n\n${picked.stderr}`)
      }
    }

    const pushed = await $(`git push origin homolog --force-with-lease=homolog:${leaseSha} --no-verify`, { reject: false, returnProperty: 'all' })
    if (!pushed.success) {
      await $(`git checkout ${initialBranch}`)
      if (/stale info/.test(pushed.stderr)) {
        throw new Error(`Someone else pushed homolog while it was being rebuilt, nothing was pushed: run theo homolog again\n\n${pushed.stderr}`)
      }
      throw new Error(`Could not push homolog\n\n${pushed.stderr}`)
    }

    await $(`git checkout ${initialBranch}`)
  }
}

export default new PreviewCommand()
