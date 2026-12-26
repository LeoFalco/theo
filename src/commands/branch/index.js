// @ts-check

import os from 'node:os'
import chalk from 'chalk'
import { $ } from '../../core/exec.js'
import { warn } from '../../core/log.js'
import { getRemoteInfo } from '../../core/remote.js'
import { listPullRequests, pullRequestUrl, shortRefName } from '../../core/azure.js'
import { pullLink, truncate } from '../../utils/pulls.js'
import { table } from '../../utils/table.js'

const { bold, cyan, dim, green, magenta, red, yellow } = chalk

const SUBJECT_LIMIT = 50
// shortcut: only the most recent pull requests are matched, raise it if old branches show no PR
const PULL_LIMIT = 500

// %1f (unit separator) cannot show up in a subject or name, unlike a tab
const FORMAT = ['%(HEAD)', '%(refname:short)', '%(subject)', '%(authorname)', '%(committerdate:unix)', '%(upstream:short)', '%(upstream:track,nobracket)', '%(worktreepath)'].join('%1f')

/**
 * @typedef {{ current: boolean, name: string, subject: string, author: string, date: number, upstream: string, ahead: number, behind: number, gone: boolean, worktree: string }} Branch
 * @typedef {{ number: number, state: 'open' | 'draft' | 'merged' | 'closed', url: string }} BranchPull
 */

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install ({ program }) {
  program
    .command('branch')
    .description('list local branches with last commit, author, upstream status and pull request')
    .option('--json', 'print the raw data as json')
    .action(action)
}

/** @param {{ json?: boolean }} options */
async function action (options) {
  const output = await $(['git', 'for-each-ref', '--sort=-committerdate', `--format=${FORMAT}`, 'refs/heads'], { log: 'none' })
  const pulls = await fetchPulls()
  const rows = parseBranches(output).map(branch => ({ ...branch, pull: pulls.get(branch.name) || null }))

  if (options.json) {
    console.log(JSON.stringify(rows, null, 2))
    return
  }

  const now = Date.now()

  console.log('')
  console.log(table([
    ['Branch', (row) => row.current ? green(bold(`* ${row.name}`)) : `  ${row.name}`],
    ['Último commit', (row) => truncate(row.subject, SUBJECT_LIMIT)],
    ['Autor', (row) => cyan(row.author)],
    ['Quando', (row) => dim(formatAge(row.date, now))],
    ['Remoto', formatRemote],
    ['PR', (row) => row.pull ? `${pullLink(row.pull.number, row.pull.url)} ${PULL_STATE[row.pull.state]}` : dim('-')],
    ['Worktree', (row) => row.worktree ? magenta(shortenHome(row.worktree)) : dim('-')]
  ], rows))
  console.log('')
  console.log(dim(`${rows.length} branch(es)`))
}

/**
 * @param {string} output - from `git for-each-ref` with FORMAT
 * @returns {Branch[]}
 */
export function parseBranches (output) {
  return output.split('\n').filter(Boolean).map(line => {
    const [head, name, subject, author, date, upstream, track, worktree] = line.split('\x1f')
    return {
      current: head === '*',
      name,
      subject,
      author,
      date: Number(date) * 1000,
      upstream,
      ahead: Number(track.match(/ahead (\d+)/)?.[1] || 0),
      behind: Number(track.match(/behind (\d+)/)?.[1] || 0),
      gone: track === 'gone',
      worktree
    }
  })
}

/**
 * @param {number} date - epoch ms
 * @param {number} now - epoch ms
 */
export function formatAge (date, now) {
  const minutes = Math.max(0, Math.floor((now - date) / 60000))
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / (60 * 24))}d`
}

/** @param {string} path */
function shortenHome (path) {
  const home = os.homedir()
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path
}

/** @param {Branch} branch */
function formatRemote (branch) {
  if (!branch.upstream) return dim('local')
  if (branch.gone) return red('gone')

  const parts = []
  if (branch.ahead) parts.push(green(`↑${branch.ahead}`))
  if (branch.behind) parts.push(yellow(`↓${branch.behind}`))
  return parts.length ? parts.join(' ') : green('✓')
}

const PULL_STATE = {
  open: green('aberto'),
  draft: dim('rascunho'),
  merged: magenta('mergeado'),
  closed: red('fechado')
}

/**
 * The most recent pull request of each source branch. A failing forge call degrades to no PR column.
 * @returns {Promise<Map<string, BranchPull>>}
 */
async function fetchPulls () {
  const remoteInfo = await getRemoteInfo()
  if (!remoteInfo) return new Map()

  try {
    const pulls = remoteInfo.provider === 'github' ? await fetchGithubPulls() : await fetchAzurePulls(remoteInfo)
    return pickLatestPulls(pulls)
  } catch (err) {
    warn(`não foi possível buscar os pull requests: ${err instanceof Error ? err.message : err}`)
    return new Map()
  }
}

/** @returns {Promise<Array<BranchPull & { branch: string }>>} */
async function fetchGithubPulls () {
  /** @type {Array<{ number: number, state: string, isDraft: boolean, headRefName: string, url: string }>} */
  const pulls = await $(['gh', 'pr', 'list', '--state', 'all', '--limit', String(PULL_LIMIT), '--json', 'number,state,isDraft,headRefName,url'], { json: true, log: 'none' })

  return pulls.map(pull => ({
    branch: pull.headRefName,
    number: pull.number,
    state: pull.state === 'MERGED' ? 'merged' : pull.state === 'CLOSED' ? 'closed' : pull.isDraft ? 'draft' : 'open',
    url: pull.url
  }))
}

/**
 * @param {import('../../core/remote.js').RemoteInfo} remoteInfo
 * @returns {Promise<Array<BranchPull & { branch: string }>>}
 */
async function fetchAzurePulls (remoteInfo) {
  const pulls = await listPullRequests(remoteInfo, { fields: ['pullRequestId', 'status', 'isDraft', 'sourceRefName'], status: 'all', top: PULL_LIMIT })

  return pulls.map(pull => ({
    branch: shortRefName(pull.sourceRefName),
    number: pull.pullRequestId,
    state: pull.status === 'completed' ? 'merged' : pull.status === 'abandoned' ? 'closed' : pull.isDraft ? 'draft' : 'open',
    url: pullRequestUrl(remoteInfo, pull.pullRequestId)
  }))
}

/**
 * @param {Array<BranchPull & { branch: string }>} pulls
 * @returns {Map<string, BranchPull>}
 */
export function pickLatestPulls (pulls) {
  const latest = new Map()
  for (const { branch, ...pull } of pulls) {
    if (!latest.has(branch) || latest.get(branch).number < pull.number) latest.set(branch, pull)
  }
  return latest
}
