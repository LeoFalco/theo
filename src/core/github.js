// @ts-check

import { requireGithubOrg } from './env.js'
import { UserError } from './errors.js'
import { $ } from './exec.js'
import { getOctokit } from './octokit.js'
import { info, trace, warn } from './log.js'
import { plural } from '../utils/plural.js'

/**
 * Every pull request of a search, with the fields the caller selects.
 * @param {string} searchQuery - e.g. `is:pr is:open repo:owner/name`
 * @param {string} selection - GraphQL fields of `PullRequest`
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function searchPullRequests(searchQuery, selection) {
  // first: 50, not 100: with nested connections a page of 100 takes ~10s and sometimes fails with a 502
  const octokit = await getOctokit()
  const { search } = await octokit.graphql.paginate(
    `#graphql
    query ($searchQuery: String!, $cursor: String) {
      search(type: ISSUE, query: $searchQuery, first: 50, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { ... on PullRequest { ${selection} } }
      }
    }
  `,
    { searchQuery }
  )
  return search.nodes
}

/**
 * The pull requests of each member of a team, in the GITHUB_ORG organization, with their `author`.
 * @param {Object} params
 * @param {string[]} params.members
 * @param {string} params.qualifiers - search qualifiers, e.g. `is:open sort:created-desc`
 * @param {string} params.selection - GraphQL fields of `PullRequest`
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function searchTeamPullRequests({ members, qualifiers, selection }) {
  const organization = requireGithubOrg()

  // without an author the search would return the pull requests of the whole organization
  if (members.length === 0) return []

  // one search for the whole team: GitHub takes over a second for each one
  // shortcut: a search returns at most 1000 results, split the members if a team ever gets past that
  const authors = members.map(member => `author:${member}`).join(' ')
  const searchQuery = `is:pr org:${organization} ${qualifiers} ${authors}`
  trace(searchQuery)
  const pulls = await searchPullRequests(searchQuery, `author { login ... on User { name } } ${selection}`)

  for (const member of members) {
    const { length } = pulls.filter(pull => pull.author?.login.toLowerCase() === member.toLowerCase())
    info(`${member}: ${plural(length, 'pull request')} found`)
  }
  info(`Total: ${plural(pulls.length, 'pull request')} found`)

  // the author of a deleted account is null
  return pulls.map(pull => ({ ...pull, author: { login: pull.author?.login, name: pull.author?.name } }))
}

/** What `summarizeChecks` reads of a pull request. */
export const CHECKS_SELECTION = `
  commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup {
          contexts(first: 100) {
            nodes {
              ... on CheckRun { name conclusion title summary checkSuite { workflowRun { databaseId event workflow { databaseId } } } }
              ... on StatusContext { context state description }
            }
          }
        }
      }
    }
  }
`

/**
 * A check run, without a conclusion while it runs, or a commit status of an external ci (`context`).
 * @typedef {Object} Check
 * @property {string} [name]
 * @property {string | null} [conclusion]
 * @property {string | null} [title]
 * @property {string | null} [summary]
 * @property {{ workflowRun: { databaseId: number, event: string, workflow: { databaseId: number } } | null }} [checkSuite]
 * @property {string} [context]
 * @property {string} [state]
 * @property {string | null} [description]
 */

/** @type {Array<string | null>} */
const PASSED = ['SUCCESS', 'SKIPPED', 'NEUTRAL']
/** @type {Array<string | null>} */
const RUNNING = [null, 'PENDING', 'EXPECTED']

// the PR Pattern check only lints the title and never blocks a merge
const IGNORED_CHECK = 'PR Pattern'

/**
 * A new run of a workflow leaves the previous one next to it: only the latest counts. A job rerun
 * inside the same run needs nothing, GitHub already replaces its check.
 * @param {Check[]} checks
 */
function withoutSupersededRuns(checks) {
  /** @type {Map<string, number>} */
  const latest = new Map()
  const runOf = (/** @type {Check} */ { checkSuite }) => {
    const run = checkSuite?.workflowRun
    return run ? { id: run.databaseId, key: `${run.workflow.databaseId}/${run.event}` } : null
  }

  for (const run of checks.map(runOf)) {
    if (run) latest.set(run.key, Math.max(run.id, latest.get(run.key) ?? 0))
  }
  return checks.filter(check => {
    const run = runOf(check)
    return !run || run.id === latest.get(run.key)
  })
}

/**
 * @param {Record<string, any>} pull - selected with CHECKS_SELECTION
 * @returns {{ status: import('./pulls.js').CiStatus, failed: Check[] }}
 */
export function summarizeChecks(pull) {
  /** @type {Check[]} */
  const contexts = pull.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []
  const checks = withoutSupersededRuns(contexts).filter(({ name }) => name !== IGNORED_CHECK)
  const outcomeOf = (/** @type {Check} */ { conclusion, state }) => conclusion ?? state ?? null

  const unfinished = checks.filter(check => !PASSED.includes(outcomeOf(check)))
  const failed = unfinished.filter(check => !RUNNING.includes(outcomeOf(check)))

  if (checks.length === 0) return { status: 'none', failed }
  if (unfinished.length === 0) return { status: 'approved', failed }
  return { status: failed.length > 0 ? 'rejected' : 'running', failed }
}

/**
 * The most recent pull requests of the current repository.
 * @param {number} limit
 * @returns {Promise<Array<{ branch: string, headSha: string, fromFork: boolean, number: number, state: import('./pulls.js').PullState, url: string }>>}
 */
export async function listPullRequests(limit) {
  /** @type {Array<{ number: number, state: string, isDraft: boolean, headRefName: string, headRefOid: string, url: string, isCrossRepository: boolean }>} */
  const pulls = await $(
    [
      'gh',
      'pr',
      'list',
      '--state',
      'all',
      '--limit',
      String(limit),
      '--json',
      'number,state,isDraft,headRefName,headRefOid,url,isCrossRepository'
    ],
    { json: true, log: 'none' }
  )

  return pulls.map(pull => ({
    branch: pull.headRefName,
    headSha: pull.headRefOid,
    fromFork: pull.isCrossRepository,
    number: pull.number,
    state: pull.state === 'MERGED' ? 'merged' : pull.state === 'CLOSED' ? 'closed' : pull.isDraft ? 'draft' : 'open',
    url: pull.url
  }))
}

/**
 * Teams of the organization, or none when they cannot be queried.
 * @returns {Promise<Array<{ name: string, slug: string }>>}
 */
export async function listTeams() {
  const teams = await queryList(`/orgs/${requireGithubOrg()}/teams`)
  return teams.map(({ name, slug }) => ({ name, slug }))
}

/**
 * Logins of the members of a team, or none when they cannot be queried.
 * @param {{ slug?: string }} team
 * @returns {Promise<string[]>}
 */
export async function listTeamMembers({ slug }) {
  const members = await queryList(`/orgs/${requireGithubOrg()}/teams/${slug}/members`)
  return members.map(({ login }) => login)
}

/**
 * @param {string} path
 * @returns {Promise<Array<Record<string, any>>>}
 */
async function queryList(path) {
  try {
    const octokit = await getOctokit()
    return await octokit.paginate(path, { per_page: 100 })
  } catch {
    return []
  }
}

/**
 * The workflow run a push of `commitSha` started. GitHub creates it a few seconds after the push,
 * so it is polled for a while.
 * @param {string} commitSha
 * @returns {Promise<{ databaseId: number, url: string, name: string }>}
 */
export async function findPushRun(commitSha) {
  for (let attempt = 0; attempt <= 3; attempt++) {
    if (attempt > 0) warn(`Could not find the run, retrying (${attempt})`)
    await Bun.sleep(1000)
    const [pushRun] = await $(
      ['gh', 'run', 'list', '--commit', commitSha, '--event', 'push', '--json', 'databaseId,url,name'],
      { json: true }
    )
    if (pushRun) return pushRun
  }
  throw new UserError(`Could not find the run of the push of ${commitSha}`)
}
