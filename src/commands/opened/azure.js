// @ts-check

import { listPullRequests, pullRequestAuthor, pullRequestUrl, resolveCiStatus, resolveMergeState, summarizeVotes, withPolicyEvaluations } from '../../core/azure.js'
import { withProgress } from '../../utils/progress.js'
import { ageInDays, teamFilter } from '../../utils/pulls.js'

export { currentUser } from '../../core/azure.js'

const FIELDS = ['pullRequestId', 'title', 'creationDate', 'mergeStatus', 'isDraft', 'createdBy', 'reviewers']

/**
 * @param {{ remoteInfo: import('../../core/remote.js').RemoteInfo, members: string[] }} params
 * @returns {Promise<Array<import('./index.js').OpenedPull>>}
 */
export function fetchOpenedPulls ({ remoteInfo, members }) {
  return withProgress('buscando pull requests no Azure DevOps...', async () => {
    const isMember = teamFilter(members)
    const pullRequests = (await listPullRequests(remoteInfo, { fields: FIELDS, status: 'active' }))
      .filter(({ createdBy }) => isMember({ author: pullRequestAuthor(createdBy) }))

    // the policy evaluations cost one az call per pull request: only for the team's ones
    const details = await withPolicyEvaluations(remoteInfo, pullRequests)

    return details.map((pullRequest) => toOpenedPull(pullRequest, remoteInfo))
  })
}

/**
 * The quality gate only exists on GitHub, so `quality` stays unset.
 *
 * @param {import('../../core/azure.js').AzurePullRequest} pullRequest
 * @param {import('../../core/remote.js').RemoteInfo} remoteInfo
 * @returns {import('./index.js').OpenedPull}
 */
function toOpenedPull (pullRequest, remoteInfo) {
  const reviews = summarizeVotes(pullRequest.reviewers)

  return {
    url: pullRequestUrl(remoteInfo, pullRequest.pullRequestId),
    title: pullRequest.title,
    author: pullRequestAuthor(pullRequest.createdBy),
    ready: !pullRequest.isDraft,
    mergeable: resolveMergeState(pullRequest.mergeStatus) === 'clean',
    ci: resolveCiStatus(pullRequest.policyEvaluations),
    approved: reviews.approved > 0,
    notRejected: reviews.waiting === 0 && reviews.rejected === 0,
    age: ageInDays(pullRequest.creationDate)
  }
}
