// @ts-check

import { $ } from '../../core/exec.js'
import chalk from 'chalk'
import { promptConfirm } from '../../utils/prompt.js'
import { sleep } from '../../utils/sleep.js'
const { red, yellow, green, blue } = chalk

class PrMergeCommand {
  /**
   *
   * @param {Object} param
   * @param {import('commander').Command} param.program
   * @returns
   * */
  install ({ program }) {
    program
      .command('merge')
      .description('merge pull request')
      .action(this.action.bind(this))
      .option('--confirm', 'execute merge without confirmation')
      .option('--admin', 'use admin merge', false)
      .option('--wait', 'wait for merge to complete', false)
      .option('--approve', 'approve pull request before merging', false)
  }

  /**
   * @param {Object} options
   * @param {boolean} options.confirm
   * @param {boolean} options.admin
   * @param {boolean} options.wait
   * @param {boolean} options.approve
   */
  async action (options) {
    console.log(blue('Starting PR merge process...'))

    const [{ url: prUrl, headRefOid: prHead }, localHead, defaultBranch, currentBranch] = await Promise.all([
      $('gh pr view --json url,headRefOid', { json: true, loading: false, disableLog: true }),
      $('git rev-parse HEAD', { loading: false, disableLog: true }),
      $('gh repo view --json defaultBranchRef --jq .defaultBranchRef.name', { loading: false, disableLog: true }),
      $('git branch --show-current', { loading: false, disableLog: true })
    ])

    console.log(blue(`Pull request ${prUrl}`))

    // the merge deletes the local branch, so an unpushed commit would be lost
    if (prHead !== localHead) {
      throw new Error(`Local HEAD ${localHead} differs from the pull request head ${prHead}, push (or pull) first`)
    }

    console.log(blue(`Ready to merge branch ${currentBranch} into ${defaultBranch}`))

    const confirmMerge = await promptConfirm({
      confirm: options.confirm,
      message: `Você tem certeza que deseja prosseguir? ${currentBranch} -> ${defaultBranch}`
    })

    if (!confirmMerge) {
      console.log('Merge operation not confirmed')
      return
    }

    const runStatuses = ['in_progress', 'queued', 'pending']
    const runs = (
      await Promise.all(
        runStatuses.map(status =>
          $(`gh run list --branch ${currentBranch} --json databaseId,displayTitle,workflowName --status ${status}`, {
            json: true,
            loading: false
          }))
      )
    ).flat()

    if (options.approve) {
      await approve({ currentBranch })
    }

    const mergeStatus = await merge({ admin: options.admin })

    if (mergeStatus === 'failed') {
      console.log(red('Merge operation failed'))
      return
    }

    if (mergeStatus === 'pending') {
      console.log(yellow('Merge operation is pending'))

      if (!options.wait) return

      console.log(blue('Waiting for merge to complete...'))
      if (!await waitForMergeCompletion({ currentBranch })) return
    }

    console.log(green('Merge operation completed'))

    console.log(blue('Canceling runs'))
    // @ts-ignore
    await Promise.allSettled(runs.map(run => $(`gh run cancel ${run.databaseId}`, { loading: false })))

    console.log(blue('Local branch cleanup'))
    await $('git checkout ' + defaultBranch)
    await $('git pull --prune')
    if (currentBranch !== defaultBranch) {
      await $('git branch -D ' + currentBranch, { reject: false })
    }
  }
}

/**
 * @param {Object} options
 * @param {boolean} options.admin
 */
export async function merge ({ admin }) {
  const adminMerge = {
    name: 'admin',
    command: 'gh pr merge --admin --squash --delete-branch',
    message: 'Trying admin merge',
    failMessage: 'Admin merge failed',
    successMessage: 'Admin merge completed',
    mergeStatus: 'done'
  }
  const mergeTypes = [
    // admin skips failing checks and missing reviews, so it only runs when asked for
    ...(admin ? [adminMerge] : []),
    {
      name: 'normal',
      command: 'gh pr merge --squash --delete-branch',
      message: 'Trying normal merge',
      failMessage: 'Normal merge failed',
      successMessage: 'Normal merge completed',
      mergeStatus: 'done'
    },
    {
      name: 'auto',
      command: 'gh pr merge --squash --auto --delete-branch',
      message: 'Trying auto merge',
      failMessage: 'Auto merge failed',
      successMessage: 'Auto merge enabled',
      mergeStatus: 'pending'
    }
  ]

  for (const mergeType of mergeTypes) {
    console.log(blue(mergeType.message))
    const result = await $(mergeType.command, {
      stdio: 'pipe',
      reject: false,
      returnProperty: 'all',
      loading: false
    })

    // @ts-ignore
    if (result.exitCode !== 0) {
      console.log(yellow(mergeType.failMessage))
      // @ts-ignore
      console.log(red(result.stderr))
    }

    // @ts-ignore
    if (result.exitCode === 0) {
      console.log(green(mergeType.successMessage))
      // @ts-ignore
      console.log(result.stdout)
      return mergeType.mergeStatus
    }
  }

  console.log(yellow('All merge types failed'))

  return 'failed'
}

/**
 * Watches the checks, then waits for auto-merge to land the pull request.
 *
 * @param {Object} options
 * @param {string} options.currentBranch
 * @returns {Promise<boolean>} whether the pull request got merged
 */
async function waitForMergeCompletion ({ currentBranch }) {
  // exit 1 also covers "no checks reported yet" and network errors, which must not stop the wait
  for (let attempt = 0; attempt < 3; attempt++) {
    const watched = await $(['gh', 'pr', 'checks', currentBranch, '--watch', '--fail-fast'], { stdio: 'inherit', loading: false, reject: false, returnProperty: 'all' })
    if (watched.exitCode === 0) break

    const checks = await $(['gh', 'pr', 'checks', currentBranch, '--json', 'bucket', '--jq', 'any(.bucket == "fail")'], { loading: false, disableLog: true, reject: false, returnProperty: 'all' })
    if (checks.stdout.trim() === 'true') {
      console.log(red('A check failed, merge operation not completed'))
      return false
    }
    await sleep(10_000)
  }

  // auto-merge usually lands seconds after the checks pass, a merge queue can take minutes
  for (let attempt = 0; attempt < 100; attempt++) {
    const state = await $(['gh', 'pr', 'view', currentBranch, '--json', 'state', '--jq', '.state'], { loading: false, disableLog: true, reject: false, returnProperty: 'all' })
    if (state.stdout.trim() === 'MERGED') return true
    if (state.stdout.trim() === 'CLOSED') {
      console.log(red('Pull request was closed, merge operation not completed'))
      return false
    }
    await sleep(3000)
  }

  console.log(yellow('Pull request not merged yet, auto-merge is still enabled'))
  return false
}

/**
 * @param {Object} options
 * @param {string} options.currentBranch
 */
async function approve ({ currentBranch }) {
  console.log(blue('Approving pull request'))

  // @ts-ignore
  const { reviewDecision } = await $('gh pr view ' + currentBranch + ' --json reviewDecision', { json: true })

  if (reviewDecision === 'APPROVED') {
    console.log(green('Pull request already approved'))
    return
  }

  const { exitCode } = await $('gh pr review ' + currentBranch + ' --approve', { stdio: 'inherit', loading: false, reject: false, returnProperty: 'all' })
  if (exitCode !== 0) {
    console.log(yellow('Could not approve the pull request (see gh output above), merging anyway'))
    return
  }
  console.log(green('Pull request approved'))
}

export default new PrMergeCommand()
