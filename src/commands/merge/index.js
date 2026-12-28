// @ts-check

import { UserError } from '../../core/errors.js'
import { $, run } from '../../core/exec.js'
import { currentBranch, headCommit, isSharedBranch, resolveDefaultBranch } from '../../core/git.js'
import { error, info, success, warn } from '../../core/log.js'
import { plural } from '../../utils/plural.js'
import { promptConfirm } from '../../utils/prompt.js'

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
  info('Looking for the pull request...')

  const [pull, localHead, defaultBranch, branch] = await Promise.all([
    $(['gh', 'pr', 'view', '--json', 'url,headRefOid,baseRefName'], { json: true, log: 'none' }),
    headCommit(),
    resolveDefaultBranch(),
    currentBranch()
  ])

  info(`Pull request ${pull.url}`)

  // the merge deletes the local branch, so an unpushed commit would be lost
  if (pull.headRefOid !== localHead) {
    throw new UserError(
      `Local HEAD ${localHead} differs from the pull request head ${pull.headRefOid}, push (or pull) first`
    )
  }

  if (
    !options.confirm &&
    !(await promptConfirm(`Merge ${branch} into ${pull.baseRefName}?`, {
      default: true
    }))
  ) {
    info('Cancelled, nothing was merged')
    return
  }

  // listed before the merge: afterwards the branch may not exist anymore
  const runs = await listUnfinishedRuns(branch)

  if (options.approve) await approve(branch)

  // e.g. a release pull request, develop -> main
  const keepBranch = isSharedBranch(branch, defaultBranch)
  const mergeStatus = await merge({ admin: options.admin, keepBranch })

  if (mergeStatus === 'failed') {
    error('Could not merge the pull request')
    return
  }

  if (mergeStatus === 'pending') {
    info('Merge pending, it lands when the requirements are met')

    if (!options.wait) return

    info('Waiting for the merge to complete...')
    if (!(await waitForMergeCompletion(branch))) return
  }

  success('Pull request merged')

  if (runs.length > 0) info(`Cancelling ${plural(runs.length, 'unfinished run')}`)
  await Promise.all(runs.map(({ databaseId }) => run(['gh', 'run', 'cancel', String(databaseId)], { log: 'line' })))

  info('Cleaning up the local branch')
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
    ...(admin ? [{ name: 'admin', flags: ['--admin'], mergeStatus: /** @type {const} */ ('done') }] : []),
    { name: 'normal', flags: [], mergeStatus: 'done' },
    { name: 'auto', flags: ['--auto'], mergeStatus: 'pending' }
  ]

  for (const { name, flags, mergeStatus } of mergeTypes) {
    info(`Trying ${name} merge...`)
    const result = await run(['gh', 'pr', 'merge', ...flags, '--squash', ...(keepBranch ? [] : ['--delete-branch'])], {
      log: 'line'
    })

    if (result.success) {
      if (mergeStatus === 'pending') success('Auto-merge enabled')
      if (result.stdout) info(result.stdout)
      return mergeStatus
    }

    warn(`Could not do the ${name} merge\n${result.stderr}`)
  }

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
      error('A check failed, the pull request was not merged')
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
      error('The pull request was closed without being merged')
      return false
    }
    await Bun.sleep(3000)
  }

  warn('Pull request not merged yet, auto-merge is still enabled')
  process.exitCode = 1
  return false
}

/** @param {string} branch */
async function approve(branch) {
  info('Approving the pull request...')

  const { reviewDecision } = await $(['gh', 'pr', 'view', branch, '--json', 'reviewDecision'], { json: true })

  if (reviewDecision === 'APPROVED') {
    info('Pull request already approved')
    return
  }

  const review = await run(['gh', 'pr', 'review', branch, '--approve'], { stdio: 'inherit', log: 'line' })
  if (!review.success) {
    warn('Could not approve the pull request (see gh output above), merging anyway')
    return
  }
  success('Pull request approved')
}
