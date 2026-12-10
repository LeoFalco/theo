// @ts-check

import { runAzureCommand } from '../commands/pr/azure.js'
import { resolveCiStatus, resolveMergeState, summarizeVotes } from '../commands/pr/list-format.js'
import { buildAzurePullRequestUrl } from '../commands/pr/remote.js'
import { mapWithConcurrency } from '../utils/concurrency.js'
import { buildMemberStats, calcAge, isMemberOfTeam, toLowercaseSet } from '../utils/utils.js'

// projecting the fields we use stops the azure cli from dropping every accented character of
// the response — it only does that when the command runs without --query
const LIST_QUERY = '[].{'
  + 'pullRequestId:pullRequestId,'
  + 'title:title,'
  + 'creationDate:creationDate,'
  + 'mergeStatus:mergeStatus,'
  + 'isDraft:isDraft,'
  + 'createdBy:createdBy,'
  + 'reviewers:reviewers'
  + '}'

const DETAIL_CONCURRENCY = 8
const PAGE_SIZE = 1000

/**
 * Runs `az repos pr list` page by page: without --top the cli stops at its default page size.
 *
 * @param {string[]} command - the `az repos pr list` command, without --top/--skip
 * @param {Parameters<typeof runAzureCommand>[1]} [options] - forwarded to every page
 * @returns {Promise<any[]>}
 */
export async function listAllAzurePullRequests (command, options) {
  const pullRequests = []

  for (let skip = 0; ; skip += PAGE_SIZE) {
    const page = await runAzureCommand([...command, '--top', String(PAGE_SIZE), '--skip', String(skip)], options)
    pullRequests.push(...page)
    if (page.length < PAGE_SIZE) return pullRequests
  }
}

/**
 * Fetches the open pull requests of the current Azure DevOps repository and normalizes
 * them into the same shape `theo opened` uses for GitHub pulls.
 *
 * @param {import('../commands/pr/remote.js').RemoteInfo} remoteInfo
 * @param {string[]} [members] - team member identifiers (uniqueName/displayName);
 *   leaves the listing unfiltered when absent or empty
 * @returns {Promise<{ pulls: any[], memberStats: any[] }>}
 */
export async function fetchAzureOpenedPRs (remoteInfo, members = []) {
  const memberSet = toLowercaseSet(members)
  const pullRequests = (await listAllAzurePullRequests([
    'az',
    'repos',
    'pr',
    'list',
    '--org',
    String(remoteInfo.organizationUrl),
    '--project',
    String(remoteInfo.project),
    '--repository',
    remoteInfo.repository,
    '--status',
    'active',
    '--query',
    LIST_QUERY,
    '--output',
    'json'
  ])).filter(({ createdBy = {} }) => memberSet.size === 0
    || isMemberOfTeam(createdBy.uniqueName || createdBy.displayName, createdBy.displayName, memberSet))

  const details = await mapWithConcurrency(pullRequests, DETAIL_CONCURRENCY, async (pullRequest) => {
    const policyEvaluations = await runAzureCommand([
      'az',
      'repos',
      'pr',
      'policy',
      'list',
      '--id',
      String(pullRequest.pullRequestId),
      '--org',
      String(remoteInfo.organizationUrl),
      '--output',
      'json'
    ], { fallback: [] })

    return { ...pullRequest, policyEvaluations }
  })

  const pulls = details
    .map((pullRequest) => normalizeAzurePull({ pullRequest, remoteInfo }))
    .sort((left, right) => (right.age ?? 0) - (left.age ?? 0))

  return { pulls, memberStats: buildMemberStats(pulls) }
}

/**
 * Maps an Azure pull request payload onto the shape consumed by `theo opened`.
 * `quality` is left unset: the quality gate only exists on GitHub.
 *
 * @param {{ pullRequest: Record<string, any>, remoteInfo: import('../commands/pr/remote.js').RemoteInfo }} params
 * @returns {Record<string, any>}
 */
export function normalizeAzurePull ({ pullRequest, remoteInfo }) {
  const reviews = summarizeVotes(pullRequest.reviewers)
  const ci = resolveCiStatus(pullRequest.policyEvaluations)
  const mergeState = resolveMergeState(pullRequest.mergeStatus)

  const createdBy = pullRequest.createdBy || {}

  return {
    url: buildAzurePullRequestUrl(remoteInfo, pullRequest.pullRequestId),
    title: String(pullRequest.title || ''),
    author: {
      login: createdBy.uniqueName || createdBy.displayName,
      name: createdBy.displayName
    },
    ready: !pullRequest.isDraft,
    mergeable: mergeState === 'clean',
    checks: ci === 'approved' || ci === 'none',
    checksInProgress: ci === 'running',
    approved: reviews.approved > 0,
    notRejected: reviews.waiting === 0 && reviews.rejected === 0,
    age: calcAge({ createdAt: pullRequest.creationDate })
  }
}
