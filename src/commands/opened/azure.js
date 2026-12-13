// @ts-check

import { currentUser, fetchPolicyEvaluations, listPullRequests, pullRequestAuthor, pullRequestUrl, resolveCiStatus, resolveMergeState, summarizeVotes } from '../../core/azure.js'
import ora from 'ora'
import { ageInDays, teamFilter } from '../../utils/pulls.js'

export { currentUser }

const FIELDS = ['pullRequestId', 'title', 'creationDate', 'mergeStatus', 'isDraft', 'createdBy', 'reviewers']

/**
 * @param {{ remoteInfo: import('../../core/remote.js').RemoteInfo, members: string[] }} params
 * @returns {Promise<Array<import('./index.js').OpenedPull>>}
 */
export async function fetchOpenedPulls ({ remoteInfo, members }) {
  const spinner = process.stdout.isTTY ? ora('buscando pull requests no Azure DevOps...').start() : null
  try {
    const isMember = teamFilter(members)
    const pullRequests = (await listPullRequests(remoteInfo, { fields: FIELDS, status: 'active' }))
      .filter(({ createdBy }) => isMember(pullRequestAuthor(createdBy)))

    // the policy evaluations cost one az call per pull request: only for the team's ones
    const details = await fetchPolicyEvaluations(remoteInfo, pullRequests)

    return details.map((pullRequest) => normalizeAzurePull({ pullRequest, remoteInfo }))
  } finally {
    spinner?.stop()
  }
}

/**
 * The quality gate only exists on GitHub, so `quality` stays unset.
 *
 * @param {{ pullRequest: Record<string, any>, remoteInfo: import('../../core/remote.js').RemoteInfo }} params
 * @returns {import('./index.js').OpenedPull}
 */
export function normalizeAzurePull ({ pullRequest, remoteInfo }) {
  const reviews = summarizeVotes(pullRequest.reviewers)
  const ci = resolveCiStatus(pullRequest.policyEvaluations)

  return {
    url: pullRequestUrl(remoteInfo, pullRequest.pullRequestId),
    title: String(pullRequest.title || ''),
    author: pullRequestAuthor(pullRequest.createdBy),
    ready: !pullRequest.isDraft,
    mergeable: resolveMergeState(pullRequest.mergeStatus) === 'clean',
    checks: ci === 'approved' || ci === 'none',
    checksInProgress: ci === 'running',
    approved: reviews.approved > 0,
    notRejected: reviews.waiting === 0 && reviews.rejected === 0,
    age: ageInDays(pullRequest.creationDate)
  }
}
