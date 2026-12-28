// @ts-check

import { parseISO } from 'date-fns/parseISO'
import { createdByTeam, pullRequestAuthor, pullRequestUrl, searchPullRequests } from '../../core/azure.js'
import { withProgress } from '../../utils/progress.js'
import { saoPauloDateTime } from './date.js'

const FIELDS = ['pullRequestId', 'title', 'closedDate', 'createdBy']

/**
 * @param {{ remoteInfo: import('../../core/remote.js').RemoteInfo, members: string[], from: string }} params
 * @returns {Promise<Array<import('./index.js').MergedPull>>}
 */
export async function fetchMergedPulls({ remoteInfo, members, from }) {
  const pullRequests = await withProgress('Fetching pull requests from Azure DevOps...', () =>
    // a day of Sao Paulo starts after the UTC one, the caller drops the excess
    searchPullRequests(remoteInfo, { fields: FIELDS, status: 'completed', closedSince: from })
  )

  return pullRequests
    .filter(pullRequest => pullRequest.closedDate)
    .filter(createdByTeam(members))
    .map(pullRequest => ({
      url: pullRequestUrl(remoteInfo, pullRequest.pullRequestId),
      title: pullRequest.title,
      author: pullRequestAuthor(pullRequest.createdBy),
      mergedAt: saoPauloDateTime(parseISO(pullRequest.closedDate))
    }))
}
