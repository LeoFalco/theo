// @ts-check

import chalk from 'chalk'
import { authorLabel } from '../../core/pulls.js'
import { getRemoteInfo } from '../../core/remote.js'
import { promptTeam } from '../../core/teams.js'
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

  const pulls = await provider.fetchOpenedPulls({ remoteInfo: /** @type {any} */ (remoteInfo), members })
  const currentUser = await provider.currentUser()

  console.log(`${pulls.length} pull request(s) abertos do time ${team}`)

  render({ pulls, currentUser })
}

const checksPassed = (/** @type {OpenedPull} */ { ci }) => ci === 'approved' || ci === 'none'

/**
 * What a pull request needs to be published: one column per gate, on both tables.
 * @type {Array<{ header: string, shortHeader: string, passed: (pull: OpenedPull) => boolean | undefined }>}
 */
const GATES = [
  { header: 'Draft', shortHeader: 'Draft', passed: pull => pull.ready },
  { header: 'Mergeable', shortHeader: 'Merge', passed: pull => pull.mergeable },
  { header: 'Checks', shortHeader: 'Check', passed: checksPassed },
  { header: 'Review', shortHeader: 'Review', passed: pull => pull.approved },
  { header: 'Approved', shortHeader: 'Approve', passed: pull => pull.notRejected },
  { header: 'Quality', shortHeader: 'Qa', passed: pull => pull.quality }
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

  console.log('')
  console.log('PRs abertos')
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

  console.log('')
  console.log('Meus PRs')
  console.log(table([['Url', pull => pull.url], ['Title', pull => pull.title], ...gateColumns('shortHeader')], myPulls))

  console.log('')
  console.log('PRs abertos por membro')
  console.log(
    table(
      [
        ['Membro', member => member.author],
        ['PRs abertos', member => member.count],
        ['Idade do mais velho (dias)', member => member.oldestAge]
      ],
      memberStats(pulls)
    )
  )

  console.log('')
  console.log('Quantidade de prs abertos: ', pulls.length.toFixed(0))
  console.log(`Idade média: ${averageAge(pulls)} dias corridos`)
  console.log('Cada autor tem a responsabilidade zelar pelo seu pr até que ele seja publicado')
  console.log('Oque fazer em cada caso:')
  console.log(
    'Meu pr não está aprovado: Verificar os comentários e corrigir o que for necessário, solicitar revisão novamente'
  )
  console.log('Meu pr não está margeável: Verificar os conflitos e fazer o rebase')
  console.log('Meu pr não está ready: Verificar se o pr está marcado como draft e desmarcar se for o caso')
  console.log('Meu pr não passou nos checks: Verificar os logs da ci e corrigir o que for necessário')
  console.log(
    'Meu pr não está aprovado pela qualidade: Verificar com o time de qualidade o que precisa ser corrigido, ajustar e solicitar revisão novamente'
  )
  console.log('Nota para os membros do time:')
  console.log(
    'Lembre-se de revisar os prs dos colegas, pois a revisão de código é uma prática importante para manter a qualidade do código'
  )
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
  return (pulls.reduce((sum, pull) => sum + pull.age, 0) / pulls.length).toFixed(0)
}
