// @ts-check

import { UserError } from '../../core/errors.js'
import chalk from 'chalk'
import { warn } from '../../core/log.js'
import {
  pullRequestUrl,
  pullRequestsUrl,
  resolveCiStatus,
  resolveMergeState,
  searchPullRequests,
  shortRefName,
  summarizeVotes,
  withPolicyEvaluations
} from '../../core/azure.js'
import { ageInDays, pullLink } from '../../core/pulls.js'
import { requireRemoteInfo } from '../../core/remote.js'
import { hyperlink } from '../../utils/hyperlink.js'
import { plural } from '../../utils/plural.js'
import { withProgress } from '../../utils/progress.js'
import { table, truncate } from '../../utils/table.js'

const { dim, green, red, yellow } = chalk

/**
 * @typedef {import('../../core/remote.js').RemoteInfo} RemoteInfo
 * @typedef {import('../../core/azure.js').AzurePullRequest} AzurePullRequest
 */

const TITLE_LIMIT = 50
// completed/all can hold thousands of pull requests and each row costs one more az call
const CLOSED_LIMIT = 100

const FIELDS = [
  'pullRequestId',
  'title',
  'creationDate',
  'sourceRefName',
  'mergeStatus',
  'isDraft',
  'createdBy',
  'labels',
  'reviewers'
]

// every cell is a single code unit so chalk-table, which pads by string length, stays aligned
const MERGE_STATE_CELLS = {
  clean: '✅',
  conflict: '❌',
  checking: '⏳',
  unknown: '➖'
}

const CI_STATUS_CELLS = {
  approved: '✅',
  rejected: '❌',
  running: '⏳',
  none: '➖'
}

/**
 * @param {Object} options
 * @param {string} options.status
 * @param {string | undefined} options.author
 * @param {boolean | undefined} options.json
 */
export async function listAction(options) {
  const remoteInfo = await requireRemoteInfo()

  if (remoteInfo.provider !== 'azure') {
    throw new UserError('pr list only supports Azure DevOps repositories, for GitHub use: gh pr list')
  }

  const isActive = options.status === 'active'

  const progress = { enabled: !options.json }

  const pullRequests = await withProgress(
    'Fetching pull requests...',
    () =>
      searchPullRequests(remoteInfo, {
        fields: FIELDS,
        status: options.status,
        top: isActive ? undefined : CLOSED_LIMIT
      }),
    progress
  )
  const truncated = !isActive && pullRequests.length === CLOSED_LIMIT

  const filtered = pullRequests
    .filter(pullRequest => matchesAuthor(pullRequest, options.author))
    .sort((left, right) => right.pullRequestId - left.pullRequestId)
    // null when there is none
    .map(pullRequest => ({ ...pullRequest, labels: pullRequest.labels ?? [] }))

  if (!filtered.length) {
    warn(`No ${options.status} pull request found in ${remoteInfo.project}/${remoteInfo.repository}`)
    if (truncated) warn(`Only the ${CLOSED_LIMIT} most recent ${options.status} pull requests were searched`)
    return
  }

  if (truncated) warn(`Showing only the ${CLOSED_LIMIT} most recent ${options.status} pull requests`)

  const progressLabel = (/** @type {number} */ done) => `Fetching CI... ${done}/${filtered.length}`
  const details = await withProgress(
    progressLabel(0),
    update => withPolicyEvaluations(remoteInfo, filtered, done => update(progressLabel(done))),
    progress
  )

  if (options.json) {
    console.log(JSON.stringify(details, null, 2))
    return
  }

  printTable({ details, remoteInfo })
}

/**
 * @param {AzurePullRequest} pullRequest
 * @param {string | undefined} term
 * @returns {boolean}
 */
function matchesAuthor(pullRequest, term) {
  const search = String(term || '')
    .trim()
    .toLowerCase()
  const { displayName, uniqueName } = pullRequest.createdBy

  return `${displayName} ${uniqueName}`.toLowerCase().includes(search)
}

/** @param {Array<{ name: string, active?: boolean }>} labels */
function formatLabels(labels) {
  return labels
    .filter(label => label.active !== false)
    .map(label => label.name)
    .join(', ')
}

/**
 * @param {{ details: AzurePullRequest[], remoteInfo: RemoteInfo }} params
 */
function printTable({ details, remoteInfo }) {
  console.log('')
  console.log(
    table(
      [
        ['#', ({ pullRequestId }) => pullLink(pullRequestId, pullRequestUrl(remoteInfo, pullRequestId))],
        ['Title', formatTitle],
        ['Author', ({ createdBy }) => createdBy.displayName],
        ['Branch', ({ sourceRefName }) => shortRefName(sourceRefName)],
        ['Age', ({ creationDate }) => `${ageInDays(creationDate)}d`],
        ['Labels', ({ labels }) => formatLabels(labels) || dim('-')],
        ['Merge', ({ mergeStatus }) => MERGE_STATE_CELLS[resolveMergeState(mergeStatus)]],
        ['CI', ({ policyEvaluations }) => CI_STATUS_CELLS[resolveCiStatus(policyEvaluations)]],
        ['Review', ({ reviewers }) => formatVotes(summarizeVotes(reviewers))]
      ],
      details
    )
  )

  const listingUrl = pullRequestsUrl(remoteInfo)

  console.log('')
  console.log(`${plural(details.length, 'pull request')} in ${remoteInfo.project}/${remoteInfo.repository}`)
  console.log(hyperlink(dim(listingUrl), listingUrl))
}

/**
 * @param {AzurePullRequest} pullRequest
 */
function formatTitle(pullRequest) {
  const title = truncate(pullRequest.title, TITLE_LIMIT)

  return pullRequest.isDraft ? `${yellow('[draft]')} ${title}` : title
}

/**
 * @param {import('../../core/azure.js').VoteSummary} summary
 */
function formatVotes(summary) {
  const parts = []

  if (summary.approved) parts.push(green(`✓${summary.approved}`))
  if (summary.rejected) parts.push(red(`✕${summary.rejected}`))
  if (summary.waiting) parts.push(yellow(`⏳${summary.waiting}`))
  if (summary.pending) parts.push(dim(`·${summary.pending}`))

  return parts.length ? parts.join(' ') : dim('-')
}
