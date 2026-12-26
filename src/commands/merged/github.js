// @ts-check

import { parseISO } from 'date-fns/parseISO'
import { requireGithubOrg } from '../../core/env.js'
import { searchTeamPullRequests } from '../../core/github.js'
import { getOctokit } from '../../core/octokit.js'
import { addDays, saoPauloDateTime } from '../../utils/date.js'
import chalk from 'chalk'

/**
 * @param {{ members: string[], from: string, to: string }} params
 * @returns {Promise<Array<import('./index.js').MergedPull & { repository: string, baseRefName: string }>>}
 */
export async function fetchMergedPulls ({ members, from, to }) {
  // the search evaluates the range in UTC, where the last evening of Sao Paulo is the next day
  const pulls = await searchTeamPullRequests({
    members,
    qualifiers: `is:merged merged:${from}..${addDays(to, 1)} sort:merged-desc`,
    selection: 'url title mergedAt baseRefName repository { name } author { login ... on User { name } }'
  })

  return pulls.map((pull) => ({
    url: pull.url,
    title: pull.title,
    author: { login: pull.author?.login, name: pull.author?.name },
    mergedAt: saoPauloDateTime(parseISO(pull.mergedAt)),
    repository: pull.repository.name,
    baseRefName: pull.baseRefName
  }))
}

/**
 * Follows the deploy workflow of every repository that got a merge, until all of them finish.
 * @param {Array<{ repository: string, baseRefName: string, url: string }>} pulls
 */
export async function watchPublish (pulls) {
  console.log('Iniciando pooling de publicação')
  console.log('')

  const owner = requireGithubOrg()
  // one line per repository, for its first merge of the range
  const watched = [...new Map(pulls.toReversed().map((pull) => [pull.repository, pull])).values()]
    .sort((a, b) => a.repository.localeCompare(b.repository))
    .map((pull) => ({ ...pull, isPublishing: true, status: undefined, conclusion: undefined, jobUrl: undefined }))

  console.log('Repositórios alterados:')
  for (const { repository } of watched) {
    console.log(' -', repository)
  }

  console.log('')

  const deadline = Date.now() + 5 * 60 * 1000

  while (true) {
    for (const pull of watched) {
      if (pull.isPublishing) {
        const run = await latestWorkflowRun({ owner, repo: pull.repository, branch: pull.baseRefName })
        pull.isPublishing = run ? run.status !== 'completed' : false
        pull.status = run?.status
        pull.conclusion = run?.conclusion
        pull.jobUrl = run?.html_url
      }

      console.log([coloredStatus(pull.status), coloredConclusion(pull.conclusion)].join(' '), pull.url, pull.jobUrl)
    }

    if (watched.every((pull) => !pull.isPublishing)) {
      console.log('')
      console.log(new Date().toISOString(), 'All jobs are completed!')
      console.log('')
      break
    }
    if (Date.now() >= deadline) {
      console.log('')
      console.log(new Date().toISOString(), 'Gave up waiting for the jobs after 5 minutes')
      console.log('')
      break
    }
    console.log(new Date().toISOString(), 'Some PRs are still being published waiting...')
    await Bun.sleep(1000)

    // moveCursor only exists when stdout is a terminal
    process.stdout.moveCursor?.(0, -(watched.length + 1))
  }
}

/**
 * @param {{ owner: string, repo: string, branch: string }} params
 */
async function latestWorkflowRun ({ owner, repo, branch }) {
  const { data } = await getOctokit().rest.actions.listWorkflowRunsForRepo({ owner, repo, branch, per_page: 2, page: 1 })
  // fieldney@ commits the version bump after each deploy, its run is not the deploy of the merge
  return data.workflow_runs.find((run) => !run.head_commit?.committer?.email?.startsWith('fieldney@'))
}

/** @param {string | undefined} status */
function coloredStatus (status) {
  if (status === 'in_progress') return chalk.yellow(status)
  if (status === 'completed') return chalk.green(status)
  return chalk.blue(status)
}

/** @param {string | null | undefined} conclusion */
function coloredConclusion (conclusion) {
  if (conclusion === 'success') return chalk.green(conclusion)
  if (conclusion === 'skipped') return chalk.gray(conclusion)
  if (conclusion === null) return chalk.yellow('pending')
  if (conclusion === 'failure') return chalk.red(conclusion)
  return chalk.blue(conclusion)
}
