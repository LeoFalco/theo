// @ts-check

import { $ } from './exec.js'
import { UserError } from './errors.js'
import { mapWithConcurrency } from '../utils/concurrency.js'

/**
 * @typedef {import('./remote.js').RemoteInfo} RemoteInfo
 * @typedef {Record<string, any>} AzurePullRequest
 * @typedef {'clean' | 'conflict' | 'checking' | 'unknown'} MergeState
 * @typedef {'approved' | 'rejected' | 'running' | 'none'} CiStatus
 * @typedef {{ approved: number, pending: number, waiting: number, rejected: number }} VoteSummary
 */

const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
const windows1252Decoder = new TextDecoder('windows-1252')

const PAGE_SIZE = 1000
const DETAIL_CONCURRENCY = 8

/**
 * On Windows the CLI writes windows-1252 whenever its stdout is a pipe, which turns every
 * accented character into a decoding error if the bytes are read as utf-8. Valid utf-8 is
 * kept as is, anything else falls back to windows-1252.
 *
 * @param {Uint8Array | string | undefined} output
 * @returns {string}
 */
export function decodeAzureOutput (output) {
  if (output == null) return ''
  if (typeof output === 'string') return output

  try {
    return utf8Decoder.decode(output)
  } catch {
    return windows1252Decoder.decode(output)
  }
}

/**
 * Fails with an actionable hint when the CLI is missing or unauthenticated, unless a fallback
 * is given — for the per pull request calls, where one failure should not take the whole listing down.
 *
 * @param {string[]} command
 * @param {Object} [options]
 * @param {any} [options.fallback] - value returned instead of failing
 * @returns {Promise<any>}
 */
async function runAzureCommand (command, options) {
  const result = await $(command, {
    loading: false,
    disableLog: true,
    reject: false,
    encoding: 'buffer',
    returnProperty: 'all'
  })

  const stdout = decodeAzureOutput(result.stdout).trim()
  const stderr = decodeAzureOutput(result.stderr).trim()

  if (!result.success) {
    if (options && 'fallback' in options) return options.fallback

    throw new UserError(['failed to query Azure DevOps', stderr, azureHint(stderr)].filter(Boolean).join('\n'))
  }

  try {
    return JSON.parse(stdout || '[]')
  } catch {
    if (options && 'fallback' in options) return options.fallback
    throw new Error(`Azure DevOps returned an unexpected payload: ${stdout}`)
  }
}

/** @param {string} stderr */
function azureHint (stderr) {
  if (stderr.includes('Executable not found') || stderr.includes('ENOENT')) {
    return 'install the Azure CLI: https://learn.microsoft.com/cli/azure/install-azure-cli'
  }

  if (stderr.includes('not in the') && stderr.includes('extension')) {
    return 'install the devops extension: az extension add --name azure-devops'
  }

  if (stderr.includes('az login') || stderr.includes('Unauthorized') || stderr.includes('TF400813')) {
    return 'authenticate first: az login'
  }
}

/**
 * The `--query` projection of the given fields. Every pull request query goes through it: without
 * `--query` the `az repos pr` commands drop every non-ascii character of the response.
 * @param {string[]} fields
 */
function project (fields) {
  return `{${fields.map((field) => `${field}:${field}`).join(',')}}`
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
export async function listPullRequests (remoteInfo, { fields, status, sourceBranch, top }) {
  const command = [
    'az',
    'repos',
    'pr',
    'list',
    '--org',
    String(remoteInfo.organizationUrl),
    '--project',
    String(remoteInfo.project),
    '--repository',
    remoteInfo.repository,
    '--status',
    status,
    ...(sourceBranch ? ['--source-branch', sourceBranch] : []),
    '--query',
    `[].${project(fields)}`,
    '--output',
    'json'
  ]

  if (top) return runAzureCommand([...command, '--top', String(top)])

  const pullRequests = []
  for (let skip = 0; ; skip += PAGE_SIZE) {
    const page = await runAzureCommand([...command, '--top', String(PAGE_SIZE), '--skip', String(skip)])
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
 * @param {Object} [options] - see runAzureCommand
 * @returns {Promise<AzurePullRequest>}
 */
export function showPullRequest (remoteInfo, pullRequestId, fields, options) {
  return runAzureCommand([
    'az',
    'repos',
    'pr',
    'show',
    '--id',
    String(pullRequestId),
    '--org',
    String(remoteInfo.organizationUrl),
    '--query',
    project(fields),
    '--output',
    'json'
  ], options)
}

/**
 * @param {RemoteInfo} remoteInfo
 * @param {number} pullRequestId
 * @returns {Promise<{ displayName?: string }>} the vote of the current user
 */
export function approvePullRequest (remoteInfo, pullRequestId) {
  return runAzureCommand([
    'az',
    'repos',
    'pr',
    'set-vote',
    '--id',
    String(pullRequestId),
    '--vote',
    'approve',
    '--org',
    String(remoteInfo.organizationUrl),
    '--output',
    'json'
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
export function fetchPolicyEvaluations (remoteInfo, pullRequests, onProgress) {
  let done = 0

  return mapWithConcurrency(pullRequests, DETAIL_CONCURRENCY, async (pullRequest) => {
    const policyEvaluations = await runAzureCommand([
      'az',
      'repos',
      'pr',
      'policy',
      'list',
      '--id',
      String(pullRequest.pullRequestId),
      '--org',
      String(remoteInfo.organizationUrl),
      '--output',
      'json'
    ], { fallback: [] })

    onProgress?.(++done)

    return { ...pullRequest, policyEvaluations }
  })
}

/**
 * Teams of the project, or none when they cannot be queried.
 * @param {RemoteInfo} remoteInfo
 * @returns {Promise<Array<{ name: string }>>}
 */
export async function listTeams (remoteInfo) {
  const teams = await runAzureCommand([
    'az',
    'devops',
    'team',
    'list',
    '--org',
    String(remoteInfo.organizationUrl),
    '--project',
    String(remoteInfo.project),
    '--query',
    '[].{name:name}',
    '--output',
    'json'
  ], { fallback: [] })

  return teams.map((/** @type {any} */ team) => ({ name: String(team?.name || '') })).filter((/** @type {{ name: string }} */ team) => team.name)
}

/**
 * Unique names (else display names) of the members of a team, or none when they cannot be queried.
 * @param {RemoteInfo} remoteInfo
 * @param {string} team
 * @returns {Promise<string[]>}
 */
export async function listTeamMembers (remoteInfo, team) {
  const members = await runAzureCommand([
    'az',
    'devops',
    'team',
    'list-member',
    '--org',
    String(remoteInfo.organizationUrl),
    '--project',
    String(remoteInfo.project),
    '--team',
    team,
    '--query',
    '[].{uniqueName:identity.uniqueName,displayName:identity.displayName}',
    '--output',
    'json'
  ], { fallback: [] })

  return members.map((/** @type {any} */ member) => String(member?.uniqueName || member?.displayName || '')).filter(Boolean)
}

/** @returns {Promise<string>} the signed in user, usually an e-mail */
export async function currentUser () {
  return String(await runAzureCommand(['az', 'account', 'show', '--query', 'user.name', '--output', 'json']) || '')
}

/**
 * @param {Array<{ vote?: number, isContainer?: boolean }> | undefined} reviewers
 * @returns {VoteSummary}
 */
export function summarizeVotes (reviewers) {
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
export function resolveMergeState (mergeStatus) {
  if (mergeStatus === 'succeeded') return 'clean'
  if (CONFLICTING_MERGE_STATUSES.includes(String(mergeStatus))) return 'conflict'
  if (mergeStatus === 'queued') return 'checking'

  return 'unknown'
}

// azure names the build policy after the pipeline that runs it, the type is what stays stable
const BUILD_POLICY_TYPE_ID = '0609b952-1397-4640-95ec-e00a01b2c241'

/**
 * @param {Array<{ status?: string, configuration?: { type?: { id?: string, displayName?: string } } }> | undefined} evaluations
 * @returns {CiStatus}
 */
export function resolveCiStatus (evaluations) {
  const statuses = (evaluations || [])
    .filter(({ configuration }) => configuration?.type?.id === BUILD_POLICY_TYPE_ID
      || String(configuration?.type?.displayName || '').toLowerCase() === 'build')
    .map(evaluation => String(evaluation.status))

  if (statuses.some(status => status === 'rejected' || status === 'broken')) return 'rejected'
  if (statuses.some(status => status === 'queued' || status === 'running')) return 'running'
  if (statuses.some(status => status === 'approved')) return 'approved'

  return 'none'
}

/**
 * The author in the `{ login, name }` shape GitHub uses: azure identifies people by e-mail.
 * @param {{ uniqueName?: string, displayName?: string } | undefined} createdBy
 */
export function pullRequestAuthor (createdBy = {}) {
  return { login: createdBy.uniqueName || createdBy.displayName, name: createdBy.displayName }
}

/**
 * @param {string} refName
 * @returns {string}
 */
export function shortRefName (refName) {
  return String(refName || '').replace(/^refs\/heads\//, '')
}

/**
 * Azure DevOps repository and project names are case-insensitive.
 *
 * @param {string | undefined} left
 * @param {string | undefined} right
 * @returns {boolean}
 */
export function isSameRepository (left, right) {
  return !!left && !!right && left.toLowerCase() === right.toLowerCase()
}

/**
 * @param {RemoteInfo} remoteInfo
 * @param {number} pullRequestId
 * @returns {string}
 */
export function pullRequestUrl (remoteInfo, pullRequestId) {
  return `${repositoryUrl(remoteInfo)}/pullrequest/${pullRequestId}`
}

/**
 * @param {RemoteInfo} remoteInfo
 * @returns {string} the pull request listing of the repository
 */
export function pullRequestsUrl (remoteInfo) {
  return `${repositoryUrl(remoteInfo)}/pullrequests`
}

/** @param {RemoteInfo} remoteInfo */
function repositoryUrl (remoteInfo) {
  const organization = encodeURIComponent(remoteInfo.owner)
  const project = encodeURIComponent(remoteInfo.project || '')
  const repository = encodeURIComponent(remoteInfo.repository)

  return `https://dev.azure.com/${organization}/${project}/_git/${repository}`
}
