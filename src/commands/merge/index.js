// @ts-check

import { $ } from '../../core/exec.js'
import { padEnd } from '../../utils/utils.js'
import chalk from 'chalk'
import { promptConfirm } from '../../utils/prompt.js'
import { sleep } from '../../utils/sleep.js'
import ora from 'ora'
const { red, yellow, green, gray, blue } = chalk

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

    const [prUrl, defaultBranch, currentBranch] = await Promise.all([
      $('gh pr view --json url --jq .url', { loading: false, disableLog: true }),
      $('gh repo view --json defaultBranchRef --jq .defaultBranchRef.name', { loading: false, disableLog: true }),
      $('git branch --show-current', { loading: false, disableLog: true })
    ])

    console.log(blue(`Pull request ${prUrl}`))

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
          })
        )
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

      if (options.wait) {
        console.log(blue('Waiting for merge to complete...'))
        await waitForMergeCompletion({ currentBranch })
      }

      return
    }

    if (mergeStatus === 'done') {
      console.log(green('Merge operation completed'))
    }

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
async function merge ({ admin }) {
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
 * @param {Object} options
 * @param {string} options.currentBranch
 */
async function waitForMergeCompletion ({ currentBranch }) {
  const maxRetries = 300
  let retries = 0

  const loading = ora({ text: 'Waiting for merge completion' })
    .start()

  while (retries < maxRetries) {
    await sleep(1000)

    const result = await $(`gh pr view ${currentBranch} --json state,statusCheckRollup`, { loading: false, disableLog: true, reject: false, returnProperty: 'all' })
    if (result.exitCode !== 0) {
      loading.text = 'Failed to query the pull request, retrying'
      retries++
      continue
    }
    const prData = JSON.parse(result.stdout)

    // @ts-ignore
    const state = prData.state
    // @ts-ignore
    const statusCheckRollup = (prData.statusCheckRollup || [])
      .map((item) => ({
        // commit statuses (external CI) carry context/state/targetUrl instead of the check run fields
        name: item.name || item.context,
        status: (item.status || item.state || '').toLowerCase(),
        conclusion: (item.conclusion || '').toLowerCase(),
        detailsUrl: item.detailsUrl || item.targetUrl,
        // read here because status and conclusion are padded for display below
        failed: String(item.conclusion).toLowerCase() === 'failure' || ['failure', 'error'].includes(String(item.state).toLowerCase())
      }))
      .sort((a, b) => a.name.localeCompare(b.name))

    // @ts-ignore
    const statusMaxWidth = Math.max(...statusCheckRollup.map((item) => item.status.length))
    // @ts-ignore
    const conclusionMaxWidth = Math.max(...statusCheckRollup.map((item) => item.conclusion.length))
    // @ts-ignore
    statusCheckRollup.forEach((item) => {
      item.status = padEnd(item.status, statusMaxWidth)
      item.conclusion = padEnd(item.conclusion, conclusionMaxWidth)
    })

    const text = ['Waiting for merge completion state is ' + blue(state), '']

    statusCheckRollup.forEach((/** @type {{ name: string; conclusion: string; status: string; detailsUrl: string; }} */ item) => {
      const status = item.status || 'pending'
      const color = status.includes('success') || status.includes('completed') ? green : status.includes('failure') ? red : yellow
      text.push('- ' + color(status) + ' ' + item.name + ' ' + gray(item.detailsUrl))
    })

    loading.text = text.join('\n')

    const someCheckFailed = statusCheckRollup.some((/** @type {{ failed: boolean; }} */ item) => item.failed)
    if (someCheckFailed) {
      console.log(text.join('\n'))
      loading.stopAndPersist({
        symbol: '⚠',
        text: red('Merge operation failed')
      })
      break
    }

    if (state === 'MERGED') {
      console.log(text.join('\n'))
      loading.stopAndPersist({
        symbol: '✔',
        text: green('Merge operation completed')
      })
      break
    }

    if (state !== 'OPEN') {
      console.log(text.join('\n'))
      loading.stopAndPersist({
        symbol: '⚠',
        text: red('Merge operation not completed')
      })
      break
    }

    retries++
  }

  if (retries === maxRetries) {
    loading.warn('Merge operation not completed after 5 minutes')
  }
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
