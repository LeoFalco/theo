// @ts-check

import { NOT_FOUND, run } from './exec.js'
import { UserError } from './errors.js'
import { mapWithConcurrency } from '../utils/concurrency.js'

/**
 * @typedef {import('./remote.js').RemoteInfo} RemoteInfo
 * @typedef {Record<string, any>} AzurePullRequest
 * @typedef {'clean' | 'conflict' | 'checking' | 'unknown'} MergeState
 * @typedef {import('./pulls.js').CiStatus} CiStatus
 * @typedef {{ approved: number, pending: number, waiting: number, rejected: number }} VoteSummary
 */

export const AZURE_CLI_INSTALL = 'https://learn.microsoft.com/cli/azure/install-azure-cli'
export const AZURE_EXTENSION_INSTALL = 'az extension add --name azure-devops'

const PAGE_SIZE = 1000
const DETAIL_CONCURRENCY = 8

/**
 * Runs an az command and parses its output. Fails with an actionable hint when the CLI is missing or
 * unauthenticated, unless a fallback is given: for the queries where one failure should not take
 * the whole listing down.
 *
 * @param {string[]} args
 * @param {{ fallback?: any }} [options]
 * @returns {Promise<any>}
 */
async function az(args, options = {}) {
  const { success, exitCode, stdout, stderr } = await run(['az', ...args, '--output', 'json'], { log: 'none' })

  if (!success) {
    if ('fallback' in options) return options.fallback
    throw new UserError(
      ['Could not query Azure DevOps', stderr, azureHint({ exitCode, stderr })].filter(Boolean).join('\n')
    )
  }

  try {
    // az prints nothing for an empty result
    return JSON.parse(stdout || '[]')
  } catch {
    if ('fallback' in options) return options.fallback
    throw new Error(`Azure DevOps returned an unexpected payload: ${stdout}`)
  }
}

/** @param {{ exitCode: number, stderr: string }} failure */
function azureHint({ exitCode, stderr }) {
  if (exitCode === NOT_FOUND) {
    return `install the Azure CLI: ${AZURE_CLI_INSTALL}`
  }

  if (stderr.includes('not in the') && stderr.includes('extension')) {
    return `install the devops extension: ${AZURE_EXTENSION_INSTALL}`
  }

  if (stderr.includes('az login') || stderr.includes('Unauthorized') || stderr.includes('TF400813')) {
    return 'authenticate first: az login'
  }
}

/** @param {RemoteInfo} remoteInfo */
const inOrganization = remoteInfo => ['--org', String(remoteInfo.organizationUrl)]

/** @param {RemoteInfo} remoteInfo */
const inProject = remoteInfo => [...inOrganization(remoteInfo), '--project', String(remoteInfo.project)]

/**
 * The `--query` projection of the given fields. Every pull request query goes through it: without
 * `--query` the `az repos pr` commands drop every non-ascii character of the response.
 * @param {string[]} fields
 */
function project(fields) {
  return `{${fields.map(field => `${field}:${field}`).join(',')}}`
}

/**
 * Pull requests of the repository of `remoteInfo`. Without `top` every page is read: the cli
 * alone stops at its default page size.
 *
 * @param {RemoteInfo} remoteInfo
 * @param {Object} params
 * @param {string[]} params.fields
 * @param {string} params.status - active, completed, abandoned or all
 * @param {string} [params.sourceBranch]
 * @param {number} [params.top]
 * @returns {Promise<AzurePullRequest[]>}
 */
export function listPullRequests(remoteInfo, { fields, status, sourceBranch, top }) {
  const command = [
    'repos',
    'pr',
    'list',
    ...inProject(remoteInfo),
    '--repository',
    remoteInfo.repository,
    '--status',
    status,
    ...(sourceBranch ? ['--source-branch', sourceBranch] : []),
    '--query',
    `[].${project(fields)}`
  ]

  if (top) return az([...command, '--top', String(top)])

  return readPages(skip => az([...command, '--top', String(PAGE_SIZE), '--skip', String(skip)]))
}

/**
 * Same as `listPullRequests`, through the REST api: it costs one more call, but fills the `labels`
 * and filters by closing date, which `az repos pr list` does not.
 *
 * @param {RemoteInfo} remoteInfo
 * @param {Object} params
 * @param {string[]} params.fields
 * @param {string} params.status - active, completed, abandoned or all
 * @param {string} [params.closedSince] - 'yyyy-MM-dd', a UTC day
 * @param {number} [params.top]
 * @returns {Promise<AzurePullRequest[]>}
 */
export async function searchPullRequests(remoteInfo, { fields, status, closedSince, top }) {
  const show = ['repos', 'show', ...inProject(remoteInfo), '--repository', remoteInfo.repository, '--query', 'id']
  const command = [
    'devops',
    'invoke',
    ...inOrganization(remoteInfo),
    '--area',
    'git',
    '--resource',
    'pullrequests',
    '--api-version',
    '7.1',
    '--query',
    `value[].${project(fields)}`,
    '--route-parameters',
    `project=${remoteInfo.project}`,
    '--query-parameters',
    `searchCriteria.status=${status}`,
    // without it the search covers the whole project
    `searchCriteria.repositoryId=${await az(show)}`,
    ...(closedSince
      ? [`searchCriteria.minTime=${closedSince}T00:00:00Z`, 'searchCriteria.queryTimeRangeType=closed']
      : [])
  ]

  if (top) return az([...command, `$top=${top}`])

  return readPages(skip => az([...command, `$top=${PAGE_SIZE}`, `$skip=${skip}`]))
}

/**
 * @param {(skip: number) => Promise<AzurePullRequest[]>} fetchPage
 * @returns {Promise<AzurePullRequest[]>}
 */
async function readPages(fetchPage) {
  const pullRequests = []
  for (let skip = 0; ; skip += PAGE_SIZE) {
    const page = await fetchPage(skip)
    pullRequests.push(...page)
    if (page.length < PAGE_SIZE) return pullRequests
  }
}

/**
 * A pull request by id. Ids are unique per organization, so it may belong to another repository.
 *
 * @param {RemoteInfo} remoteInfo
 * @param {number} pullRequestId
 * @param {string[]} fields
 * @returns {Promise<AzurePullRequest>}
 */
export function showPullRequest(remoteInfo, pullRequestId, fields) {
  return az(showCommand(remoteInfo, pullRequestId, fields))
}

/**
 * @param {RemoteInfo} remoteInfo
 * @param {number} pullRequestId
 * @param {string[]} fields
 */
function showCommand(remoteInfo, pullRequestId, fields) {
  return [
    'repos',
    'pr',
    'show',
    '--id',
    String(pullRequestId),
    ...inOrganization(remoteInfo),
    '--query',
    project(fields)
  ]
}

/**
 * @param {RemoteInfo} remoteInfo
 * @param {number} pullRequestId
 * @returns {Promise<{ displayName?: string }>} the vote of the current user
 */
export function approvePullRequest(remoteInfo, pullRequestId) {
  return az([
    'repos',
    'pr',
    'set-vote',
    '--id',
    String(pullRequestId),
    '--vote',
    'approve',
    ...inOrganization(remoteInfo)
  ])
}

/**
 * Adds to each pull request its policy evaluations, which the listing does not return.
 *
 * @param {RemoteInfo} remoteInfo
 * @param {AzurePullRequest[]} pullRequests
 * @param {(done: number) => void} [onProgress]
 * @returns {Promise<AzurePullRequest[]>}
 */
export function withPolicyEvaluations(remoteInfo, pullRequests, onProgress) {
  let done = 0

  return mapWithConcurrency(pullRequests, DETAIL_CONCURRENCY, async pullRequest => {
    const policyEvaluations = await az(
      ['repos', 'pr', 'policy', 'list', '--id', String(pullRequest.pullRequestId), ...inOrganization(remoteInfo)],
      { fallback: [] }
    )

    onProgress?.(++done)

    return { ...pullRequest, policyEvaluations }
  })
}

/**
 * Teams of the project, or none when they cannot be queried.
 * @param {RemoteInfo} remoteInfo
 * @returns {Promise<Array<{ name: string }>>}
 */
export function listTeams(remoteInfo) {
  return az(['devops', 'team', 'list', ...inProject(remoteInfo), '--query', '[].{name:name}'], { fallback: [] })
}

/**
 * Unique names (else display names) of the members of a team, or none when they cannot be queried.
 * @param {RemoteInfo} remoteInfo
 * @param {string} team
 * @returns {Promise<string[]>}
 */
export async function listTeamMembers(remoteInfo, team) {
  const members = await az(
    [
      'devops',
      'team',
      'list-member',
      ...inProject(remoteInfo),
      '--team',
      team,
      '--query',
      '[].identity.{uniqueName:uniqueName,displayName:displayName}'
    ],
    { fallback: [] }
  )
  return members.map((/** @type {any} */ member) => member.uniqueName || member.displayName)
}

/** @returns {Promise<string>} the signed in user, usually an e-mail */
export async function currentUser() {
  return String(await az(['account', 'show', '--query', 'user.name']))
}

/**
 * @param {Array<{ vote?: number, isContainer?: boolean }> | undefined} reviewers
 * @returns {VoteSummary}
 */
export function summarizeVotes(reviewers) {
  const summary = { approved: 0, pending: 0, waiting: 0, rejected: 0 }

  for (const reviewer of reviewers || []) {
    if (reviewer.isContainer) continue

    const vote = Number(reviewer.vote) || 0

    if (vote > 0) summary.approved++
    else if (vote === -10) summary.rejected++
    else if (vote < 0) summary.waiting++
    else summary.pending++
  }

  return summary
}

const CONFLICTING_MERGE_STATUSES = ['conflicts', 'failure', 'rejectedByPolicy']

/**
 * @param {string | undefined} mergeStatus
 * @returns {MergeState}
 */
export function resolveMergeState(mergeStatus) {
  if (mergeStatus === 'succeeded') return 'clean'
  if (CONFLICTING_MERGE_STATUSES.includes(String(mergeStatus))) return 'conflict'
  if (mergeStatus === 'queued') return 'checking'

  return 'unknown'
}

// azure names the build policy after the pipeline that runs it, the type is what stays stable
const BUILD_POLICY_TYPE_ID = '0609b952-1397-4640-95ec-e00a01b2c241'

/**
 * @param {Array<{ status?: string, configuration?: { type?: { id?: string, displayName?: string } } }>} evaluations
 * @returns {CiStatus}
 */
export function resolveCiStatus(evaluations) {
  const statuses = evaluations
    .filter(
      ({ configuration }) =>
        configuration?.type?.id === BUILD_POLICY_TYPE_ID || configuration?.type?.displayName?.toLowerCase() === 'build'
    )
    .map(evaluation => String(evaluation.status))

  if (statuses.some(status => status === 'rejected' || status === 'broken')) return 'rejected'
  if (statuses.some(status => status === 'queued' || status === 'running')) return 'running'
  if (statuses.some(status => status === 'approved')) return 'approved'

  return 'none'
}

/**
 * Azure identifies people by e-mail.
 * @param {{ uniqueName?: string, displayName?: string } | undefined} createdBy
 * @returns {import('./pulls.js').Author}
 */
export function pullRequestAuthor(createdBy = {}) {
  return { login: createdBy.uniqueName || createdBy.displayName, name: createdBy.displayName }
}

/**
 * @param {string[]} members - unique names or display names; none matches everyone
 * @returns {(pullRequest: AzurePullRequest) => boolean} whether a member created the pull request
 */
export function createdByTeam(members) {
  const team = new Set(members.map(member => member.toLowerCase()))
  return ({ createdBy }) => {
    const { login, name } = pullRequestAuthor(createdBy)
    return team.size === 0 || team.has(String(login).toLowerCase()) || team.has(String(name).toLowerCase())
  }
}

/**
 * @param {string} refName
 * @returns {string}
 */
export function shortRefName(refName) {
  return refName.replace(/^refs\/heads\//, '')
}

/**
 * @param {RemoteInfo} remoteInfo
 * @param {number} pullRequestId
 * @returns {string}
 */
export function pullRequestUrl(remoteInfo, pullRequestId) {
  return `${repositoryUrl(remoteInfo)}/pullrequest/${pullRequestId}`
}

/**
 * @param {RemoteInfo} remoteInfo
 * @returns {string} the pull request listing of the repository
 */
export function pullRequestsUrl(remoteInfo) {
  return `${repositoryUrl(remoteInfo)}/pullrequests`
}

/** @param {RemoteInfo} remoteInfo */
function repositoryUrl(remoteInfo) {
  const project = encodeURIComponent(String(remoteInfo.project))
  const repository = encodeURIComponent(remoteInfo.repository)

  return `${remoteInfo.organizationUrl}/${project}/_git/${repository}`
}
