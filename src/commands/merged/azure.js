// @ts-check

import ora from 'ora'
import { parseISO } from 'date-fns/parseISO'
import { listPullRequests, pullRequestAuthor, pullRequestUrl } from '../../core/azure.js'
import { saoPauloDateTime } from '../../utils/date.js'
import { teamFilter } from '../../utils/pulls.js'

const FIELDS = ['pullRequestId', 'title', 'closedDate', 'createdBy']

/**
 * @param {{ remoteInfo: import('../../core/remote.js').RemoteInfo, members: string[] }} params
 * @returns {Promise<Array<import('./index.js').MergedPull>>}
 */
export async function fetchMergedPulls ({ remoteInfo, members }) {
  const spinner = process.stdout.isTTY ? ora('buscando pull requests no Azure DevOps...').start() : null
  const pullRequests = await listPullRequests(remoteInfo, { fields: FIELDS, status: 'completed' }).finally(() => spinner?.stop())

  const isMember = teamFilter(members)
  return pullRequests
    .filter((pullRequest) => pullRequest.closedDate && isMember(pullRequestAuthor(pullRequest.createdBy)))
    .map((pullRequest) => normalizeMergedPull({ pullRequest, remoteInfo }))
}

/**
 * @param {{ pullRequest: Record<string, any>, remoteInfo: import('../../core/remote.js').RemoteInfo }} params
 * @returns {import('./index.js').MergedPull}
 */
export function normalizeMergedPull ({ pullRequest, remoteInfo }) {
  return {
    url: pullRequestUrl(remoteInfo, pullRequest.pullRequestId),
    title: String(pullRequest.title || ''),
    author: pullRequestAuthor(pullRequest.createdBy),
    mergedAt: saoPauloDateTime(parseISO(pullRequest.closedDate))
  }
}
