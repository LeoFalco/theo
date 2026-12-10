import { Chalk } from 'chalk'
import { differenceInDays } from 'date-fns/differenceInDays'
import { parseISO } from 'date-fns/parseISO'

const chalk = new Chalk()

export function isReady (pull) {
  return !pull.isDraft && isNotWait(pull)
}

export function isApproved (pull) {
  return pull.reviewDecision === 'APPROVED' || pull.state === 'MERGED'
}

export function isRejected (pull) {
  return pull.reviewDecision === 'CHANGES_REQUESTED'
}

export function isMergeable (pull) {
  return pull.mergeable === 'MERGEABLE' || pull.state === 'MERGED'
}

/**
 * Normalizes a list of team members (logins / unique names) into a lowercase set
 * for fast membership checks.
 * @param {Array<string>} [members]
 * @returns {Set<string>}
 */
export function toLowercaseSet (members) {
  return new Set((members || []).map((member) => String(member || '').toLowerCase()))
}

/**
 * @param {string | undefined} login
 * @param {string | undefined} name
 * @param {Set<string>} members - lowercase set of team member identifiers
 * @returns {boolean}
 */
export function isMemberOfTeam (login, name, members) {
  return members.has(String(login || '').toLowerCase()) || members.has(String(name || '').toLowerCase())
}

/**
 * Label shown in the Author/Membro columns. Azure identifies an author by e-mail
 * (`createdBy.uniqueName`) and GitHub by login, so the display name is preferred whenever
 * the provider gives us one; the identifier stays as the fallback.
 *
 * @param {{ name?: string, login?: string } | undefined} author
 * @returns {string}
 */
export function authorLabel (author) {
  return String(author?.name || author?.login || '')
}

export function isQualityOk (pull, qualityUsers) {
  return pull.reviews.nodes.some((review) => {
    return review.author && qualityUsers.includes(review.author?.login) && review.state === 'APPROVED'
  })
}

export function hasPublishLabel (pull) {
  return pull.labels.nodes.some((label) => label.name.toLowerCase().includes('publish'))
}

export function isNotFreelance (pull) {
  return !pull.labels.nodes.find((label) => label.name.toLowerCase().includes('freelance'))
}

export function isNotWait (pull) {
  return !pull.labels.nodes.some((label) => label.name.toLowerCase().includes('wait'))
}

// check runs come from the statusCheckRollup of the head commit; commit statuses (external CI) only show up in the combined status of the head commit
function commitStatusState (pull) {
  return pull.commits?.nodes?.[0]?.commit?.status?.state
}

export function isChecksInProgress (pull) {
  return ['PENDING', 'EXPECTED'].includes(commitStatusState(pull)) || pull.checks
    .filter((check) => check.name !== 'PR Pattern')
    .some((check) => !check.conclusion || ['in_progress', 'queued', 'pending'].includes(check.conclusion))
}

export function isChecksPassed (pull) {
  const checksByName = pull.checks
    .filter((check) => check.name !== 'PR Pattern')
    .reduce((acc, check) => {
      acc[check.name] = acc[check.name] || []
      acc[check.name].push(check)
      return acc
    }, {})

  Object.keys(checksByName).forEach((name) => {
    checksByName[name] = checksByName[name].filter((check) => ['success', 'skipped', 'neutral'].includes(check.conclusion))
  })

  const status = commitStatusState(pull)
  return (!status || status === 'SUCCESS') && Object.values(checksByName).every((checks) => checks.length > 0)
}

/**
 * PRs por autor, do que tem mais para o que tem menos, com a idade do mais velho.
 * @param {Array<Record<string, any>>} pulls
 */
export function buildMemberStats (pulls) {
  return Object.entries(Object.groupBy(pulls, (pull) => pull.author?.login ?? 'unknown'))
    .map(([author, memberPulls]) => ({
      author: authorLabel(memberPulls[0].author) || author,
      count: memberPulls.length,
      oldestAge: Math.max(...memberPulls.map((pull) => pull.age ?? 0))
    }))
    .sort((left, right) => right.count - left.count)
}

export const calcAge = (pull, now = Date.now()) => {
  // an unparseable date yields NaN, which Math.max would propagate
  return Math.max(differenceInDays(now, parseISO(String(pull.createdAt || ''))) || 0, 1)
}

export function padEnd (value, length) {
  return String(value || '')
    .padEnd(length, ' ')
    .substring(0, length)
}

export function coloredStatus (status) {
  switch (status) {
    case 'in_progress':
      return chalk.yellow(status)
    case 'completed':
      return chalk.green(status)
    default:
      return chalk.blue(status)
  }
}

export function coloredConclusion (conclusion) {
  switch (conclusion) {
    case 'success':
      return chalk.green(conclusion)
    case 'skipped':
      return chalk.gray(conclusion)
    case null:
      return chalk.yellow('pending')
    case 'failure':
      return chalk.red(conclusion)
    default:
      return chalk.blue(conclusion)
  }
}
