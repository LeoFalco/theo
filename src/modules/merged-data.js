// @ts-check

import { differenceInBusinessDays } from 'date-fns/differenceInBusinessDays'
import { parseISO } from 'date-fns/parseISO'
import { requireGithubOrg } from '../core/env.js'
import { githubFacade } from '../core/githubFacade.js'
import { addDays, saoPauloDateTime, saoPauloDay } from '../utils/date.js'
import { authorLabel } from '../utils/utils.js'

export async function fetchMergedPRs (team, members, from, to) {
  const assignees = members

  const pulls = await githubFacade.listPullRequestsV2({
    assignees,
    state: 'MERGED',
    organization: requireGithubOrg(),
    from,
    // the search evaluates the range in UTC, where the last evening of Sao Paulo is the next day
    to: addDays(to, 1)
  }).then((pulls) => {
    return pulls.filter((pull) => {
      if (!pull.mergedAt) return false
      const mergedDate = saoPauloDay(parseISO(pull.mergedAt))
      return mergedDate >= from && mergedDate <= to
    })
  })

  for (const pull of pulls) {
    pull.title = pull.title.substring(0, 80) + (pull.title.length > 80 ? '...' : '')
    pull.createdAt = pull.createdAt && saoPauloDateTime(parseISO(pull.createdAt))
    pull.mergedAt = pull.mergedAt && saoPauloDateTime(parseISO(pull.mergedAt))
    pull.durationDays = pull.createdAt && pull.mergedAt
      ? Math.max(differenceInBusinessDays(parseISO(pull.mergedAt), parseISO(pull.createdAt)), 1)
      : null
    pull.team = team
  }

  const grouped = Object.groupBy(pulls, (pull) => pull.author?.login ?? 'unknown')
  const memberStats = Object.entries(grouped)
    .map(([author, memberPulls]) => ({
      author: authorLabel(memberPulls[0].author) || author,
      count: memberPulls.length
    }))
    .sort((a, b) => b.count - a.count)

  return { pulls, memberStats }
}
