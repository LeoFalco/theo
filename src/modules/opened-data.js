// @ts-check

import { format } from 'date-fns/format'
import { QUALITY_TEAM } from '../core/constants.js'
import { requireGithubOrg } from '../core/env.js'
import { githubFacade } from '../core/githubFacade.js'
import { buildMemberStats, calcAge, hasPublishLabel, isApproved, isChecksPassed, isChecksInProgress, isMergeable, isNotFreelance, isNotWait, isQualityOk, isReady, isRejected } from '../utils/utils.js'

export async function fetchOpenedPRs (team, members) {
  const assignees = members

  const now = new Date()
  const from = format(now, 'yyyy-MM-dd')
  const tenYearsAgo = new Date(now)
  tenYearsAgo.setFullYear(tenYearsAgo.getFullYear() - 10)
  const to = format(tenYearsAgo, 'yyyy-MM-dd')

  const pulls = await githubFacade.listPullRequestsV2({
    assignees,
    organization: requireGithubOrg(),
    state: 'OPEN',
    from,
    to
  }).then((pulls) => {
    return pulls
      .filter(isNotFreelance)
      .filter(isNotWait)
      .map((pull) => {
        const approved = isApproved(pull)
        const notRejected = !isRejected(pull)
        const mergeable = isMergeable(pull)
        const checks = isChecksPassed(pull)
        const checksInProgress = isChecksInProgress(pull)
        const quality = isQualityOk(pull, QUALITY_TEAM) || hasPublishLabel(pull)
        const ready = isReady(pull)
        const age = calcAge(pull)

        pull.score = [approved, mergeable, checks, quality, ready].filter(Boolean).length
        pull.approved = approved
        pull.notRejected = notRejected
        pull.mergeable = mergeable
        pull.checks = checks
        pull.checksInProgress = checksInProgress
        pull.ready = ready
        pull.quality = quality
        pull.age = age
        return pull
      })
      .sort((a, b) => b.score - a.score)
  })

  return { pulls, memberStats: buildMemberStats(pulls) }
}
