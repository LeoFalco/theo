// @ts-check

import { parseISO } from 'date-fns/parseISO'
import { searchTeamPullRequests } from '../../core/github.js'
import { addDays, saoPauloDateTime } from './date.js'

/**
 * @param {{ members: string[], from: string, to: string }} params
 * @returns {Promise<Array<import('./index.js').MergedPull & { repository: string, baseRefName: string }>>}
 */
export async function fetchMergedPulls ({ members, from, to }) {
  // the search evaluates the range in UTC, where the last evening of Sao Paulo is the next day
  const pulls = await searchTeamPullRequests({
    members,
    qualifiers: `is:merged merged:${from}..${addDays(to, 1)} sort:merged-desc`,
    selection: 'url title mergedAt baseRefName repository { name }'
  })

  return pulls.map(pull => ({
    url: pull.url,
    title: pull.title,
    author: pull.author,
    mergedAt: saoPauloDateTime(parseISO(pull.mergedAt)),
    repository: pull.repository.name,
    baseRefName: pull.baseRefName
  }))
}
