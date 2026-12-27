// @ts-check

import { UserError } from '../../core/errors.js'
import { $, run } from '../../core/exec.js'
import { currentBranch, headCommit, isSharedBranch, resolveDefaultBranch } from '../../core/git.js'
import chalk from 'chalk'
import { promptConfirm } from '../../utils/prompt.js'
const { red, yellow, green, blue } = chalk

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install({ program }) {
  program
    .command('merge')
    .description('merge pull request')
    .option('--confirm', 'execute merge without confirmation')
    .option('--admin', 'use admin merge', false)
    .option('--wait', 'wait for merge to complete', false)
    .option('--approve', 'approve pull request before merging', false)
    .action(action)
}

/**
 * @param {Object} options
 * @param {boolean} [options.confirm]
 * @param {boolean} options.admin
 * @param {boolean} options.wait
 * @param {boolean} options.approve
 */
export async function action(options) {
  console.log(blue('Starting PR merge process...'))

  const [pull, localHead, defaultBranch, branch] = await Promise.all([
    $(['gh', 'pr', 'view', '--json', 'url,headRefOid,baseRefName'], { json: true, log: 'none' }),
    headCommit(),
    resolveDefaultBranch(),
    currentBranch()
  ])

  console.log(blue(`Pull request ${pull.url}`))

  // the merge deletes the local branch, so an unpushed commit would be lost
  if (pull.headRefOid !== localHead) {
    throw new UserError(
      `Local HEAD ${localHead} differs from the pull request head ${pull.headRefOid}, push (or pull) first`
    )
  }

  console.log(blue(`Ready to merge branch ${branch} into ${pull.baseRefName}`))

  if (
    !options.confirm &&
    !(await promptConfirm(`Você tem certeza que deseja prosseguir? ${branch} -> ${pull.baseRefName}`, {
      default: true
    }))
  ) {
    console.log('Merge operation not confirmed')
    return
  }

  // listed before the merge: afterwards the branch may not exist anymore
  const runs = await listUnfinishedRuns(branch)

  if (options.approve) await approve(branch)

  // e.g. a release pull request, develop -> main
  const keepBranch = isSharedBranch(branch, defaultBranch)
  const mergeStatus = await merge({ admin: options.admin, keepBranch })

  if (mergeStatus === 'failed') {
    console.log(red('Merge operation failed'))
    return
  }

  if (mergeStatus === 'pending') {
    console.log(yellow('Merge operation is pending'))

    if (!options.wait) return

    console.log(blue('Waiting for merge to complete...'))
    if (!(await waitForMergeCompletion(branch))) return
  }

  console.log(green('Merge operation completed'))

  console.log(blue('Canceling runs'))
  await Promise.all(runs.map(({ databaseId }) => run(['gh', 'run', 'cancel', String(databaseId)], { log: 'line' })))

  console.log(blue('Local branch cleanup'))
  await $(['git', 'checkout', defaultBranch])
  await $(['git', 'pull', '--prune'])
  if (!keepBranch) await run(['git', 'branch', '-D', branch])
}

/**
 * @param {string} branch
 * @returns {Promise<Array<{ databaseId: number }>>}
 */
async function listUnfinishedRuns(branch) {
  const runs = await Promise.all(
    ['in_progress', 'queued', 'pending'].map(status =>
      $(['gh', 'run', 'list', '--branch', branch, '--json', 'databaseId', '--status', status], {
        json: true,
        log: 'line'
      })
    )
  )
  return runs.flat()
}

/**
 * @param {Object} options
 * @param {boolean} options.admin
 * @param {boolean} options.keepBranch
 * @returns {Promise<'done' | 'pending' | 'failed'>}
 */
async function merge({ admin, keepBranch }) {
  /** @type {Array<{ name: string, flags: string[], mergeStatus: 'done' | 'pending' }>} */
  const mergeTypes = [
    // admin skips failing checks and missing reviews, so it only runs when asked for
    ...(admin ? [{ name: 'admin', flags: ['--admin'], mergeStatus: 'done' }] : []),
    { name: 'normal', flags: [], mergeStatus: 'done' },
    { name: 'auto', flags: ['--auto'], mergeStatus: 'pending' }
  ]

  for (const { name, flags, mergeStatus } of mergeTypes) {
    console.log(blue(`Trying ${name} merge`))
    const result = await run(['gh', 'pr', 'merge', ...flags, '--squash', ...(keepBranch ? [] : ['--delete-branch'])], {
      log: 'line'
    })

    if (result.success) {
      console.log(green(mergeStatus === 'pending' ? 'Auto merge enabled' : `${name} merge completed`))
      console.log(result.stdout)
      return mergeStatus
    }

    console.log(yellow(`${name} merge failed`))
    console.log(red(result.stderr))
  }

  console.log(yellow('All merge types failed'))

  return 'failed'
}

/**
 * @param {string} branch
 * @returns {Promise<boolean>} whether the pull request got merged
 */
async function waitForMergeCompletion(branch) {
  // exit 1 also covers "no checks reported yet" and network errors, which must not stop the wait
  for (let attempt = 0; attempt < 3; attempt++) {
    const watched = await run(['gh', 'pr', 'checks', branch, '--watch', '--fail-fast'], {
      stdio: 'inherit',
      log: 'line'
    })
    if (watched.success) break

    const anyFailed = await run(['gh', 'pr', 'checks', branch, '--json', 'bucket', '--jq', 'any(.bucket == "fail")'], {
      log: 'none'
    })
    if (anyFailed.stdout === 'true') {
      console.log(red('A check failed, merge operation not completed'))
      return false
    }
    await Bun.sleep(10_000)
  }

  // auto-merge usually lands seconds after the checks pass, a merge queue can take minutes
  for (let attempt = 0; attempt < 100; attempt++) {
    const { stdout: state } = await run(['gh', 'pr', 'view', branch, '--json', 'state', '--jq', '.state'], {
      log: 'none'
    })
    if (state === 'MERGED') return true
    if (state === 'CLOSED') {
      console.log(red('Pull request was closed, merge operation not completed'))
      return false
    }
    await Bun.sleep(3000)
  }

  console.log(yellow('Pull request not merged yet, auto-merge is still enabled'))
  return false
}

/** @param {string} branch */
async function approve(branch) {
  console.log(blue('Approving pull request'))

  const { reviewDecision } = await $(['gh', 'pr', 'view', branch, '--json', 'reviewDecision'], { json: true })

  if (reviewDecision === 'APPROVED') {
    console.log(green('Pull request already approved'))
    return
  }

  const review = await run(['gh', 'pr', 'review', branch, '--approve'], { stdio: 'inherit', log: 'line' })
  if (!review.success) {
    console.log(yellow('Could not approve the pull request (see gh output above), merging anyway'))
    return
  }
  console.log(green('Pull request approved'))
}
