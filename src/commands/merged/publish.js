// @ts-check

import chalk from 'chalk'
import { requireGithubOrg } from '../../core/env.js'
import { error, heading, info, success, warn } from '../../core/log.js'
import { getOctokit } from '../../core/octokit.js'
import { plural } from '../../utils/plural.js'

const DEPLOYED = ['success', 'skipped', 'neutral']

/**
 * Follows the deploy workflow of every repository that got a merge, until all of them finish.
 * @param {Array<{ repository: string, baseRefName: string, url: string }>} pulls - oldest first
 */
export async function watchPublish(pulls) {
  const owner = requireGithubOrg()
  const watched = [...Map.groupBy(pulls, pull => pull.repository).values()]
    .map(([oldest]) => ({
      ...oldest,
      isPublishing: true,
      run: /** @type {Awaited<ReturnType<typeof latestWorkflowRun>>} */ (undefined)
    }))
    .sort((a, b) => a.repository.localeCompare(b.repository))

  heading('Changed repositories')
  for (const { repository } of watched) {
    console.log(`  ${repository}`)
  }

  console.log('')
  info('Waiting for the deploys to finish...')

  const refresh = () =>
    Promise.all(
      watched
        .filter(pull => pull.isPublishing)
        .map(async pull => {
          pull.run = await latestWorkflowRun({ owner, repo: pull.repository, branch: pull.baseRefName })
          pull.isPublishing = pull.run !== undefined && pull.run.status !== 'completed'
        })
    )

  const deadline = Date.now() + 5 * 60 * 1000

  await refresh()
  while (true) {
    for (const pull of watched) {
      console.log(
        [coloredStatus(pull.run?.status ?? undefined), coloredConclusion(pull.run?.conclusion)].join(' '),
        pull.url,
        pull.run?.html_url
      )
    }

    if (watched.every(pull => !pull.isPublishing)) {
      const failed = watched.filter(({ run }) => run && !DEPLOYED.includes(String(run.conclusion))).length
      if (failed > 0) error(`${plural(failed, 'deploy')} failed`)
      else success('All deploys finished')
      break
    }
    if (Date.now() >= deadline) {
      warn('Gave up waiting for the deploys after 5 minutes')
      break
    }
    // every round costs one request per repository, out of the 5000 per hour of the user
    await Bun.sleep(3000)
    await refresh()

    // moveCursor and clearScreenDown only exist when stdout is a terminal
    process.stdout.moveCursor?.(0, -watched.length)
    process.stdout.clearScreenDown?.()
  }
}

/**
 * @param {{ owner: string, repo: string, branch: string }} params
 */
async function latestWorkflowRun({ owner, repo, branch }) {
  const octokit = await getOctokit()
  const { data } = await octokit.rest.actions.listWorkflowRunsForRepo({ owner, repo, branch, per_page: 2, page: 1 })
  // fieldney@ commits the version bump after each deploy, its run is not the deploy of the merge
  return data.workflow_runs.find(run => !run.head_commit?.committer?.email?.startsWith('fieldney@'))
}

/** @param {string | undefined} status */
function coloredStatus(status) {
  if (status === 'in_progress') return chalk.yellow(status)
  if (status === 'completed') return chalk.green(status)
  return chalk.blue(status)
}

/** @param {string | null | undefined} conclusion */
function coloredConclusion(conclusion) {
  if (conclusion === 'success') return chalk.green(conclusion)
  if (conclusion === 'skipped') return chalk.gray(conclusion)
  if (conclusion === null) return chalk.yellow('pending')
  if (conclusion === 'failure') return chalk.red(conclusion)
  return chalk.blue(conclusion)
}
