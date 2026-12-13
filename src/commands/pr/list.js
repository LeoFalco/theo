// @ts-check

import { UserError } from '../../core/errors.js'
import chalk from 'chalk'
import chalkTable from 'chalk-table'
import ora from 'ora'
import { warn } from '../../core/patch-console-log.js'
import { fetchPolicyEvaluations, listPullRequests, pullRequestUrl, pullRequestsUrl, resolveCiStatus, resolveMergeState, shortRefName, showPullRequest, summarizeVotes } from '../../core/azure.js'
import { requireRemoteInfo } from '../../core/remote.js'
import { mapWithConcurrency } from '../../utils/concurrency.js'
import { hyperlink, supportsHyperlinks } from '../../utils/hyperlink.js'
import { ageInDays, truncate } from '../../utils/pulls.js'

const { cyan, dim, green, red, underline, yellow } = chalk

/**
 * @typedef {import('../../core/remote.js').RemoteInfo} RemoteInfo
 * @typedef {import('../../core/azure.js').AzurePullRequest} AzurePullRequest
 */

const TITLE_LIMIT = 50
// completed/all can hold thousands of pull requests and each row costs one more az call
const CLOSED_LIMIT = 100

const FIELDS = ['pullRequestId', 'title', 'creationDate', 'sourceRefName', 'mergeStatus', 'isDraft', 'createdBy', 'labels', 'reviewers']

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
export async function listAction (options) {
  const remoteInfo = await requireRemoteInfo()

  if (remoteInfo.provider !== 'azure') {
    throw new UserError('theo pr list only supports Azure DevOps repositories, for GitHub use: gh pr list')
  }

  // the listing costs one az call plus one per pull request, several seconds in total, so the
  // spinners are what keeps the command from looking hung; --json and a redirected stdout stay silent
  const showProgress = Boolean(process.stdout.isTTY) && !options.json
  const listSpinner = showProgress ? ora('buscando pull requests...').start() : null

  const pullRequests = await listPullRequests(remoteInfo, {
    fields: FIELDS,
    status: options.status,
    top: options.status === 'active' ? undefined : CLOSED_LIMIT
  }).catch((err) => {
    listSpinner?.fail()
    throw err
  })
  const truncated = options.status !== 'active' && pullRequests.length === CLOSED_LIMIT

  /** @type {AzurePullRequest[]} */
  const filtered = pullRequests.filter((/** @type {AzurePullRequest} */ pullRequest) => matchesAuthor(pullRequest, options.author))

  if (!filtered.length) {
    listSpinner?.stop()
    warn(`no ${options.status} pull request found in ${remoteInfo.project}/${remoteInfo.repository}`)
    if (truncated) warn(`only the ${CLOSED_LIMIT} most recent ${options.status} pull requests were searched`)
    return
  }

  filtered.sort((/** @type {AzurePullRequest} */ left, /** @type {AzurePullRequest} */ right) => right.pullRequestId - left.pullRequestId)

  listSpinner?.succeed(`${filtered.length} pull request(s) encontrados`)

  if (truncated) warn(`showing only the ${CLOSED_LIMIT} most recent ${options.status} pull requests`)

  const progressLabel = (/** @type {number} */ done) => `consultando CI e etiquetas... ${done}/${filtered.length}`
  const detailSpinner = showProgress ? ora(progressLabel(0)).start() : null

  const details = await withLabels(remoteInfo, await fetchPolicyEvaluations(remoteInfo, filtered, (done) => {
    if (detailSpinner) detailSpinner.text = progressLabel(done)
  })).finally(() => detailSpinner?.stop())

  if (options.json) {
    console.log(JSON.stringify(details, null, 2))
    return
  }

  printTable({ details, remoteInfo })
}

/**
 * Older Azure api versions leave the labels out of the listing, then they cost one call per pull request.
 * @param {RemoteInfo} remoteInfo
 * @param {AzurePullRequest[]} pullRequests
 */
async function withLabels (remoteInfo, pullRequests) {
  if (Array.isArray(pullRequests[0]?.labels)) return pullRequests

  return mapWithConcurrency(pullRequests, 8, async (pullRequest) => {
    const { labels } = await showPullRequest(remoteInfo, pullRequest.pullRequestId, ['labels'], { fallback: {} })
    return { ...pullRequest, labels: labels || [] }
  })
}

/**
 * @param {{ createdBy?: { displayName?: string, uniqueName?: string } }} pullRequest
 * @param {string | undefined} term
 * @returns {boolean}
 */
export function matchesAuthor (pullRequest, term) {
  const search = String(term || '').trim().toLowerCase()

  if (!search) return true

  const author = pullRequest?.createdBy || {}
  const haystack = `${author.displayName || ''} ${author.uniqueName || ''}`.toLowerCase()

  return haystack.includes(search)
}

/**
 * @param {Array<{ name?: string, active?: boolean }> | undefined} labels
 * @returns {string}
 */
export function formatLabels (labels) {
  return (labels || [])
    .filter(label => label.active !== false)
    .map(label => label.name)
    .filter(Boolean)
    .join(', ')
}

/**
 * @param {string | undefined} creationDate
 * @param {Date} [now]
 * @returns {string}
 */
export function formatAge (creationDate, now = new Date()) {
  if (!creationDate || Number.isNaN(new Date(creationDate).getTime())) return ''

  return `${ageInDays(creationDate, now)}d`
}

/**
 * @param {{ details: AzurePullRequest[], remoteInfo: RemoteInfo }} params
 */
function printTable ({ details, remoteInfo }) {
  const now = new Date()
  const linked = supportsHyperlinks()

  const rows = details.map((/** @type {AzurePullRequest} */ pullRequest) => ({
    id: formatId({ pullRequest, remoteInfo, linked }),
    title: formatTitle(pullRequest),
    author: pullRequest.createdBy?.displayName || '',
    branch: shortRefName(pullRequest.sourceRefName),
    age: formatAge(pullRequest.creationDate, now),
    labels: formatLabels(pullRequest.labels) || dim('-'),
    conflict: MERGE_STATE_CELLS[resolveMergeState(pullRequest.mergeStatus)],
    ci: CI_STATUS_CELLS[resolveCiStatus(pullRequest.policyEvaluations)],
    review: formatVotes(summarizeVotes(pullRequest.reviewers))
  }))

  console.log('')
  console.log(chalkTable({
    columns: [
      { field: 'id', name: cyan('#') },
      { field: 'title', name: cyan('Título') },
      { field: 'author', name: cyan('Autor') },
      { field: 'branch', name: cyan('Branch') },
      { field: 'age', name: cyan('Idade') },
      { field: 'labels', name: cyan('Etiquetas') },
      { field: 'conflict', name: cyan('Merge') },
      { field: 'ci', name: cyan('CI') },
      { field: 'review', name: cyan('Review') }
    ]
  }, rows))

  const listingUrl = pullRequestsUrl(remoteInfo)

  console.log('')
  console.log(`${details.length} pull request(s) em ${remoteInfo.project}/${remoteInfo.repository}`)
  console.log(hyperlink(dim(listingUrl), listingUrl, { enabled: linked }))
}

/**
 * The id cell doubles as the link to the pull request. The underline is what tells the reader
 * it is clickable, so it is only drawn when the terminal actually renders the hyperlink.
 *
 * @param {{ pullRequest: AzurePullRequest, remoteInfo: RemoteInfo, linked: boolean }} params
 * @returns {string}
 */
function formatId ({ pullRequest, remoteInfo, linked }) {
  const id = `#${pullRequest.pullRequestId}`

  if (!linked) return id

  return hyperlink(underline(id), pullRequestUrl(remoteInfo, pullRequest.pullRequestId), { enabled: true })
}

/**
 * @param {AzurePullRequest} pullRequest
 */
function formatTitle (pullRequest) {
  const title = truncate(pullRequest.title, TITLE_LIMIT)

  return pullRequest.isDraft ? `${yellow('[draft]')} ${title}` : title
}

/**
 * @param {import('../../core/azure.js').VoteSummary} summary
 */
function formatVotes (summary) {
  const parts = []

  if (summary.approved) parts.push(green(`✓${summary.approved}`))
  if (summary.rejected) parts.push(red(`✕${summary.rejected}`))
  if (summary.waiting) parts.push(yellow(`⏳${summary.waiting}`))
  if (summary.pending) parts.push(dim(`·${summary.pending}`))

  return parts.length ? parts.join(' ') : dim('-')
}
