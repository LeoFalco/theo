// @ts-check

import chalk from 'chalk'
import { heading, info } from '../../core/log.js'
import { authorLabel } from '../../core/pulls.js'
import { getRemoteInfo } from '../../core/remote.js'
import { promptTeam } from '../../core/teams.js'
import { plural } from '../../utils/plural.js'
import { table, truncate } from '../../utils/table.js'
import * as azure from './azure.js'
import * as github from './github.js'

/**
 * Same shape on both forges.
 * @typedef {Object} OpenedPull
 * @property {string} url
 * @property {string} title
 * @property {import('../../core/pulls.js').Author} author
 * @property {boolean} ready
 * @property {boolean} mergeable
 * @property {import('../../core/pulls.js').CiStatus} ci
 * @property {boolean} approved
 * @property {boolean} notRejected
 * @property {boolean} [quality] - GitHub only
 * @property {number} age
 */

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install({ program }) {
  program
    .command('opened')
    .description('list open pull requests')
    .option('-t, --team <team>', 'team to list pull requests')
    .action(action)
}

/** @param {{ team?: string }} options */
export async function action(options) {
  const remoteInfo = await getRemoteInfo()
  const provider = remoteInfo?.provider === 'azure' ? azure : github

  const { name: team, members } = await promptTeam(options.team, remoteInfo)

  const [pulls, currentUser] = await Promise.all([
    provider.fetchOpenedPulls({ remoteInfo: /** @type {any} */ (remoteInfo), members }),
    provider.currentUser()
  ])

  info(`${plural(pulls.length, 'open pull request')} of team ${team}`)

  render({ pulls, currentUser })
}

const checksPassed = (/** @type {OpenedPull} */ { ci }) => ci === 'approved' || ci === 'none'

/**
 * What a pull request needs to be published: one column per gate, on both tables, and what its author does without it.
 * @type {Array<{ header: string, shortHeader: string, tip: string, passed: (pull: OpenedPull) => boolean | undefined }>}
 */
const GATES = [
  {
    header: 'Draft',
    shortHeader: 'Draft',
    tip: 'Draft: mark it as ready for review when it is',
    passed: pull => pull.ready
  },
  {
    header: 'Mergeable',
    shortHeader: 'Merge',
    tip: 'Not mergeable: resolve the conflicts and rebase',
    passed: pull => pull.mergeable
  },
  {
    header: 'Checks',
    shortHeader: 'Check',
    tip: 'Checks not passed: wait for the CI, or read its logs if it failed',
    passed: checksPassed
  },
  { header: 'Review', shortHeader: 'Review', tip: 'Not approved: ask for a review', passed: pull => pull.approved },
  {
    header: 'Approved',
    shortHeader: 'Approve',
    tip: 'Changes requested: address the comments and ask for a new review',
    passed: pull => pull.notRejected
  },
  {
    header: 'Quality',
    shortHeader: 'Qa',
    tip: 'Not approved by quality: ask the quality team for a review',
    passed: pull => pull.quality
  }
]

/**
 * @param {'header' | 'shortHeader'} header
 * @returns {Array<[string, (pull: OpenedPull) => string]>}
 */
const gateColumns = header => GATES.map(gate => [gate[header], pull => mark(gate.passed(pull))])

/** @param {boolean | undefined} passed - undefined when the forge does not have the gate */
function mark(passed) {
  if (passed === undefined) return chalk.dim('—')
  return passed ? chalk.green('✓') : chalk.red('✕')
}

/**
 * @param {Object} params
 * @param {OpenedPull[]} params.pulls
 * @param {string} params.currentUser
 */
function render({ pulls, currentUser }) {
  const byAuthorAndAge = pulls.toSorted((a, b) => {
    const left = String(a.author.login)
    const right = String(b.author.login)
    return Number(left > right) - Number(left < right) || b.age - a.age
  })

  heading('Open pull requests')
  console.log(
    table(
      [
        ['Link', pull => pull.url],
        ['Title', pull => truncate(pull.title, 63)],
        ['Author', pull => authorLabel(pull.author)],
        ['Age', pull => `${pull.age}d`],
        ...gateColumns('header')
      ],
      byAuthorAndAge
    )
  )

  // github logins and azure e-mails are both case-insensitive
  const myPulls = pulls
    .filter(pull => String(pull.author.login).toLowerCase() === currentUser.toLowerCase())
    .sort((left, right) => score(right) - score(left) || right.age - left.age)

  heading('My pull requests')
  console.log(table([['Url', pull => pull.url], ['Title', pull => pull.title], ...gateColumns('shortHeader')], myPulls))
  printTips(myPulls)

  heading('Open pull requests by member')
  console.log(
    table(
      [
        ['Member', member => member.author],
        ['Open PRs', member => member.count],
        ['Oldest (days)', member => member.oldestAge]
      ],
      memberStats(pulls)
    )
  )

  heading('Summary')
  console.log(`Open pull requests: ${pulls.length}`)
  console.log(`Average age: ${plural(averageAge(pulls), 'calendar day')}`)
}

/**
 * One line per gate that some of the pull requests did not pass.
 * @param {OpenedPull[]} pulls
 */
function printTips(pulls) {
  for (const { tip, passed } of GATES) {
    // undefined when the forge does not have the gate
    const numbers = pulls.filter(pull => passed(pull) === false).map(pull => `#${pull.url.split('/').at(-1)}`)
    if (numbers.length > 0) console.log(`  ${tip} (${numbers.join(', ')})`)
  }
}

/** @param {OpenedPull} pull */
function score(pull) {
  return [pull.approved, pull.mergeable, checksPassed(pull), pull.quality, pull.ready].filter(Boolean).length
}

/**
 * @param {OpenedPull[]} pulls
 */
function memberStats(pulls) {
  return Object.entries(Object.groupBy(pulls, pull => pull.author.login ?? 'unknown'))
    .map(([author, memberPulls = []]) => ({
      author: authorLabel(memberPulls[0].author) || author,
      count: memberPulls.length,
      oldestAge: Math.max(...memberPulls.map(pull => pull.age))
    }))
    .sort((left, right) => right.count - left.count)
}

/**
 * @param {OpenedPull[]} pulls
 */
function averageAge(pulls) {
  if (pulls.length === 0) return 0
  return Math.round(pulls.reduce((sum, pull) => sum + pull.age, 0) / pulls.length)
}
