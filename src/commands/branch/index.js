// @ts-check

import os from 'node:os'
import chalk from 'chalk'
import { $ } from '../../core/exec.js'
import { warn } from '../../core/patch-console-log.js'
import { getRemoteInfo } from '../../core/remote.js'
import { listPullRequests, pullRequestUrl, shortRefName } from '../../core/azure.js'
import { hyperlink, supportsHyperlinks } from '../../utils/hyperlink.js'
import { truncate } from '../../utils/pulls.js'

const { bold, cyan, dim, green, magenta, red, underline, yellow } = chalk

const SUBJECT_LIMIT = 50
// shortcut: only the most recent pull requests are matched, raise it if old branches show no PR
const PULL_LIMIT = 500

// %1f (unit separator) cannot show up in a subject or name, unlike a tab
const FORMAT = ['%(HEAD)', '%(refname:short)', '%(subject)', '%(authorname)', '%(committerdate:unix)', '%(upstream:short)', '%(upstream:track,nobracket)', '%(worktreepath)'].join('%1f')

/**
 * @typedef {{ current: boolean, name: string, subject: string, author: string, date: number, upstream: string, ahead: number, behind: number, gone: boolean, worktree: string }} Branch
 * @typedef {{ number: number, state: 'open' | 'draft' | 'merged' | 'closed', url: string }} BranchPull
 */

class BranchCommand {
  /**
   * @param {Object} param
   * @param {import('commander').Command} param.program
   * */
  install ({ program }) {
    program
      .command('branch')
      .description('list local branches with last commit, author, upstream status and pull request')
      .option('--json', 'print the raw data as json')
      .action(this.action.bind(this))
  }

  /** @param {{ json?: boolean }} options */
  async action (options) {
    const output = await $(['git', 'for-each-ref', '--sort=-committerdate', `--format=${FORMAT}`, 'refs/heads'], { loading: false, disableLog: true })
    const branches = parseBranches(output)
    const pulls = await fetchPulls()
    const rows = branches.map(branch => ({ ...branch, pull: pulls.get(branch.name) || null }))

    if (options.json) {
      console.log(JSON.stringify(rows, null, 2))
      return
    }

    const now = Date.now()
    const linked = supportsHyperlinks()

    const header = ['Branch', 'Último commit', 'Autor', 'Quando', 'Remoto', 'PR', 'Worktree'].map(title => cyan(title))
    const cells = rows.map(row => [
      row.current ? green(bold(`* ${row.name}`)) : `  ${row.name}`,
      truncate(row.subject, SUBJECT_LIMIT),
      cyan(row.author),
      dim(formatAge(row.date, now)),
      formatRemote(row),
      formatPull(row.pull, linked),
      row.worktree ? magenta(shortenHome(row.worktree)) : dim('-')
    ])

    console.log('')
    for (const line of alignColumns([header, ...cells])) console.log(line)
    console.log('')
    console.log(dim(`${rows.length} branch(es)`))
  }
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

/**
 * Pads each cell to its column width. Bun.stringWidth skips the color and hyperlink escapes.
 * @param {string[][]} rows
 * @returns {string[]}
 */
export function alignColumns (rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => Bun.stringWidth(row[column]))))
  return rows.map(row => row.map((cell, column) => cell + ' '.repeat(widths[column] - Bun.stringWidth(cell))).join('  ').trimEnd())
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
 * @param {BranchPull | null} pull
 * @param {boolean} linked
 */
function formatPull (pull, linked) {
  if (!pull) return dim('-')

  const id = `#${pull.number}`
  const cell = linked ? hyperlink(underline(id), pull.url, { enabled: true }) : id
  return `${cell} ${PULL_STATE[pull.state]}`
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
  const pulls = await $(['gh', 'pr', 'list', '--state', 'all', '--limit', String(PULL_LIMIT), '--json', 'number,state,isDraft,headRefName,url'], { json: true, loading: false, disableLog: true })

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

export default new BranchCommand()
