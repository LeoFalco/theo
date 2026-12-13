// @ts-check

import { QUALITY_TEAM } from '../../core/constants.js'
import { searchPullRequests } from '../../core/github.js'
import { getOctokit } from '../../core/octokit.js'
import { ageInDays } from '../../utils/pulls.js'

/**
 * @param {{ members: string[] }} params
 * @returns {Promise<Array<import('./index.js').OpenedPull>>}
 */
export async function fetchOpenedPulls ({ members }) {
  const pulls = await searchPullRequests({ authors: members, qualifiers: 'is:open sort:created-desc' })

  return pulls
    .filter((pull) => !hasLabel(pull, 'freelance') && !hasLabel(pull, 'wait'))
    .map((pull) => {
      const checks = checkRuns(pull)
      return {
        url: pull.url,
        title: pull.title,
        author: { login: pull.author?.login, name: pull.author?.name },
        ready: !pull.isDraft,
        mergeable: pull.mergeable === 'MERGEABLE',
        checks: isChecksPassed(pull, checks),
        checksInProgress: isChecksInProgress(pull, checks),
        approved: pull.reviewDecision === 'APPROVED',
        notRejected: pull.reviewDecision !== 'CHANGES_REQUESTED',
        quality: hasLabel(pull, 'publish') || pull.reviews.nodes.some((review) => review.state === 'APPROVED' && QUALITY_TEAM.includes(review.author?.login)),
        age: ageInDays(pull.createdAt)
      }
    })
}

export async function currentUser () {
  return (await getOctokit().rest.users.getAuthenticated()).data.login
}

/**
 * @param {Record<string, any>} pull
 * @param {string} name - matched as a substring, ignoring case
 */
function hasLabel (pull, name) {
  return pull.labels.nodes.some((/** @type {{ name: string }} */ label) => label.name.toLowerCase().includes(name))
}

// the PR Pattern check only lints the title and never blocks a merge
const IGNORED_CHECK = 'PR Pattern'

/**
 * Check runs of the head commit, REST shaped: lowercase conclusion, null while running.
 * StatusContext nodes come back empty: commit statuses are read from `commit.status.state`.
 * @param {Record<string, any>} pull
 * @returns {Array<{ name: string, conclusion: string | null }>}
 */
export function checkRuns (pull) {
  const contexts = pull.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts.nodes ?? []
  return contexts
    .filter((/** @type {any} */ context) => context.name && context.name !== IGNORED_CHECK)
    .map((/** @type {any} */ context) => ({ name: context.name, conclusion: context.conclusion?.toLowerCase() ?? null }))
}

/** @param {Record<string, any>} pull - commit statuses (external CI) only show up in the combined status of the head commit */
function commitStatusState (pull) {
  return pull.commits?.nodes?.[0]?.commit?.status?.state
}

/**
 * @param {Record<string, any>} pull
 * @param {ReturnType<typeof checkRuns>} checks
 */
export function isChecksInProgress (pull, checks) {
  return ['PENDING', 'EXPECTED'].includes(commitStatusState(pull))
    || checks.some((check) => !check.conclusion || ['in_progress', 'queued', 'pending'].includes(check.conclusion))
}

/**
 * A rerun leaves the failed run next to the new one, so a check passes when any run of its name did.
 * @param {Record<string, any>} pull
 * @param {ReturnType<typeof checkRuns>} checks
 */
export function isChecksPassed (pull, checks) {
  const passedByName = Map.groupBy(checks, (check) => check.name)
  const status = commitStatusState(pull)
  return (!status || status === 'SUCCESS')
    && [...passedByName.values()].every((runs) => runs.some((check) => ['success', 'skipped', 'neutral'].includes(String(check.conclusion))))
}
