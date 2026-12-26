// @ts-check

import { parseISO } from 'date-fns/parseISO'
import { listPullRequests, pullRequestAuthor, pullRequestUrl } from '../../core/azure.js'
import { saoPauloDateTime } from '../../utils/date.js'
import { withProgress } from '../../utils/progress.js'
import { teamFilter } from '../../utils/pulls.js'

const FIELDS = ['pullRequestId', 'title', 'closedDate', 'createdBy']

/**
 * @param {{ remoteInfo: import('../../core/remote.js').RemoteInfo, members: string[] }} params
 * @returns {Promise<Array<import('./index.js').MergedPull>>}
 */
export async function fetchMergedPulls ({ remoteInfo, members }) {
  const pullRequests = await withProgress('buscando pull requests no Azure DevOps...', () =>
    listPullRequests(remoteInfo, { fields: FIELDS, status: 'completed' }))

  return pullRequests
    .filter((pullRequest) => pullRequest.closedDate)
    .map((pullRequest) => ({
      url: pullRequestUrl(remoteInfo, pullRequest.pullRequestId),
      title: pullRequest.title,
      author: pullRequestAuthor(pullRequest.createdBy),
      mergedAt: saoPauloDateTime(parseISO(pullRequest.closedDate))
    }))
    .filter(teamFilter(members))
}
