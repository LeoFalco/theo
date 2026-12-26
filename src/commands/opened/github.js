// @ts-check

import { QUALITY_TEAM } from '../../core/constants.js'
import { CHECKS_SELECTION, searchTeamPullRequests, summarizeChecks } from '../../core/github.js'
import { getOctokit } from '../../core/octokit.js'
import { ageInDays } from '../../utils/pulls.js'

const SELECTION = `
  url
  title
  isDraft
  mergeable
  createdAt
  reviewDecision
  author { login ... on User { name } }
  labels(first: 100) { nodes { name } }
  reviews(last: 100, states: [APPROVED]) { nodes { author { login } } }
  ${CHECKS_SELECTION}
`

/**
 * @param {{ members: string[] }} params
 * @returns {Promise<Array<import('./index.js').OpenedPull>>}
 */
export async function fetchOpenedPulls ({ members }) {
  const pulls = await searchTeamPullRequests({ members, qualifiers: 'is:open sort:created-desc', selection: SELECTION })

  return pulls
    .filter((pull) => !hasLabel(pull, 'freelance') && !hasLabel(pull, 'wait'))
    .map((pull) => ({
      url: pull.url,
      title: pull.title,
      author: { login: pull.author?.login, name: pull.author?.name },
      ready: !pull.isDraft,
      mergeable: pull.mergeable === 'MERGEABLE',
      ci: summarizeChecks(pull).status,
      approved: pull.reviewDecision === 'APPROVED',
      notRejected: pull.reviewDecision !== 'CHANGES_REQUESTED',
      quality: hasLabel(pull, 'publish') || pull.reviews.nodes.some((/** @type {{ author: { login: string } | null }} */ review) => QUALITY_TEAM.includes(review.author?.login)),
      age: ageInDays(pull.createdAt)
    }))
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
