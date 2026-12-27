// @ts-check

import os from 'node:os'
import chalk from 'chalk'
import { listPullRequests, pullRequestUrl, shortRefName } from '../../core/azure.js'
import { listRefs } from '../../core/git.js'
import * as github from '../../core/github.js'
import { warn } from '../../core/log.js'
import { latestByBranch, pullLink } from '../../core/pulls.js'
import { getRemoteInfo } from '../../core/remote.js'
import { plural } from '../../utils/plural.js'
import { table, truncate } from '../../utils/table.js'

const { bold, cyan, dim, green, magenta, red, yellow } = chalk

const SUBJECT_LIMIT = 50
// shortcut: only the most recent pull requests are matched, raise it if old branches show no PR
const PULL_LIMIT = 500

/**
 * @typedef {{ current: boolean, name: string, subject: string, author: string, date: number, upstream: string, ahead: number, behind: number, gone: boolean, worktree: string }} Branch
 * @typedef {{ number: number, state: import('../../core/pulls.js').PullState, url: string }} BranchPull
 */

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install({ program }) {
  program
    .command('branch')
    .description('list local branches with last commit, author, upstream status and pull request')
    .option('--json', 'print the raw data as json')
    .action(action)
}

/** @param {{ json?: boolean }} options */
export async function action(options) {
  const branches = await listBranches()
  const pulls = await fetchPulls()
  const rows = branches.map(branch => {
    const pull = pulls.get(branch.name)
    return { ...branch, pull: pull ? { number: pull.number, state: pull.state, url: pull.url } : null }
  })

  if (options.json) {
    console.log(JSON.stringify(rows, null, 2))
    return
  }

  const now = Date.now()

  console.log('')
  console.log(
    table(
      [
        ['Branch', row => (row.current ? green(bold(`* ${row.name}`)) : `  ${row.name}`)],
        ['Last commit', row => truncate(row.subject, SUBJECT_LIMIT)],
        ['Author', row => cyan(row.author)],
        ['Age', row => dim(formatAge(row.date, now))],
        ['Remote', formatRemote],
        [
          'PR',
          row => (row.pull ? `${pullLink(row.pull.number, row.pull.url)} ${PULL_STATE[row.pull.state]}` : dim('-'))
        ],
        ['Worktree', row => (row.worktree ? magenta(shortenHome(row.worktree)) : dim('-'))]
      ],
      rows
    )
  )
  console.log('')
  console.log(dim(plural(rows.length, 'branch', 'branches')))
}

/** @returns {Promise<Branch[]>} the last committed first */
async function listBranches() {
  const rows = await listRefs('refs/heads', [
    'HEAD',
    'refname:lstrip=2',
    'subject',
    'authorname',
    'committerdate:unix',
    'upstream:short',
    'upstream:track,nobracket',
    'worktreepath'
  ])

  return rows
    .map(([head, name, subject, author, date, upstream, track, worktree]) => ({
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
    }))
    .sort((a, b) => b.date - a.date)
}

/**
 * @param {number} date - epoch ms
 * @param {number} now - epoch ms
 */
function formatAge(date, now) {
  const minutes = Math.max(0, Math.floor((now - date) / 60000))
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / (60 * 24))}d`
}

/** @param {string} path */
function shortenHome(path) {
  const home = os.homedir()
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path
}

/** @param {Branch} branch */
function formatRemote(branch) {
  if (!branch.upstream) return dim('local')
  if (branch.gone) return red('gone')

  const parts = []
  if (branch.ahead) parts.push(green(`↑${branch.ahead}`))
  if (branch.behind) parts.push(yellow(`↓${branch.behind}`))
  return parts.length ? parts.join(' ') : green('✓')
}

const PULL_STATE = {
  open: green('open'),
  draft: dim('draft'),
  merged: magenta('merged'),
  closed: red('closed')
}

/**
 * The most recent pull request of each source branch. A failing forge call degrades to no PR column.
 * @returns {Promise<Map<string, BranchPull>>}
 */
async function fetchPulls() {
  const remoteInfo = await getRemoteInfo()
  if (!remoteInfo) return new Map()

  try {
    return latestByBranch(
      remoteInfo.provider === 'github' ? await github.listPullRequests(PULL_LIMIT) : await fetchAzurePulls(remoteInfo)
    )
  } catch (err) {
    warn(`Could not fetch the pull requests: ${err instanceof Error ? err.message : err}`)
    return new Map()
  }
}

/**
 * @param {import('../../core/remote.js').RemoteInfo} remoteInfo
 * @returns {Promise<Array<BranchPull & { branch: string }>>}
 */
async function fetchAzurePulls(remoteInfo) {
  const pulls = await listPullRequests(remoteInfo, {
    fields: ['pullRequestId', 'status', 'isDraft', 'sourceRefName'],
    status: 'all',
    top: PULL_LIMIT
  })

  return pulls.map(pull => ({
    branch: shortRefName(pull.sourceRefName),
    number: pull.pullRequestId,
    state:
      pull.status === 'completed' ? 'merged' : pull.status === 'abandoned' ? 'closed' : pull.isDraft ? 'draft' : 'open',
    url: pullRequestUrl(remoteInfo, pull.pullRequestId)
  }))
}
