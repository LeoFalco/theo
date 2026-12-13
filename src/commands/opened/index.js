// @ts-check

import chalk from 'chalk'
import chalkTable from 'chalk-table'
import { getRemoteInfo } from '../../core/remote.js'
import { promptTeam } from '../../core/teams.js'
import { authorLabel, truncate } from '../../utils/pulls.js'
import * as azure from './azure.js'
import * as github from './github.js'

/**
 * Same shape on both forges.
 * @typedef {Object} OpenedPull
 * @property {string} url
 * @property {string} title
 * @property {{ login?: string, name?: string }} author
 * @property {boolean} ready
 * @property {boolean} mergeable
 * @property {boolean} checks
 * @property {boolean} checksInProgress
 * @property {boolean} approved
 * @property {boolean} notRejected
 * @property {boolean} [quality] - GitHub only
 * @property {number} age
 */

class PrOpenedCommand {
  /**
   *
   * @param {Object} param
   * @param {import('commander').Command} param.program
   * @returns
   * */
  install ({ program }) {
    program
      .command('opened')
      .description('list open pull requests')
      .option('-t, --team [team]', 'team to list pull requests')
      .action(this.action.bind(this))
  }

  /**
   * @param {Object} options
   * @param {boolean | undefined} options.team
   */
  async action (options) {
    const remoteInfo = await getRemoteInfo()
    const provider = remoteInfo?.provider === 'azure' ? azure : github

    const { name: team, members } = await promptTeam(options, remoteInfo)

    const pulls = (await provider.fetchOpenedPulls({ remoteInfo: /** @type {any} */ (remoteInfo), members }))
      .sort((left, right) => score(right) - score(left) || right.age - left.age)
    const currentUser = await provider.currentUser()

    console.log(`${pulls.length} pull request(s) abertos do time ${team}`)

    this.render({ pulls, currentUser })
  }

  /**
   * @param {Object} params
   * @param {OpenedPull[]} params.pulls
   * @param {string} params.currentUser
   */
  render ({ pulls, currentUser }) {
    const pullsSortedByAuthorAndAge = pulls.toSorted((a, b) => {
      const left = String(a.author?.login)
      const right = String(b.author?.login)
      return Number(left > right) - Number(left < right) || b.age - a.age
    })

    console.log('')
    console.log('PRs abertos')
    console.log(chalkTable({
      columns: [
        { field: 'link', name: chalk.cyan('Link') },
        { field: 'title', name: chalk.cyan('Title') },
        { field: 'author', name: chalk.cyan('Author') },
        { field: 'age', name: chalk.cyan('Age') },
        { field: 'ready', name: chalk.cyan('Draft') },
        { field: 'mergeable', name: chalk.cyan('Mergeable') },
        { field: 'checks', name: chalk.cyan('Checks') },
        { field: 'review', name: chalk.cyan('Review') },
        { field: 'notRejected', name: chalk.cyan('Approved') },
        { field: 'quality', name: chalk.cyan('Quality') }
      ]
    }, pullsSortedByAuthorAndAge.map((pull) => ({ ...toRow(pull), author: authorLabel(pull.author), title: truncate(pull.title, 63) }))))

    // github logins and azure e-mails are both case-insensitive
    const myPulls = pulls.filter((pull) => String(pull.author?.login).toLowerCase() === currentUser.toLowerCase())

    console.log('')
    console.log('Meus PRs')
    console.log(chalkTable({
      columns: [
        { field: 'link', name: chalk.cyan('Url') },
        { field: 'title', name: chalk.cyan('Title') },
        { field: 'ready', name: chalk.cyan('Draft') },
        { field: 'mergeable', name: chalk.cyan('Merge') },
        { field: 'checks', name: chalk.cyan('Check') },
        { field: 'review', name: chalk.cyan('Review') },
        { field: 'notRejected', name: chalk.cyan('Approve') },
        { field: 'quality', name: chalk.cyan('Qa') }
      ]
    }, myPulls.map(toRow)))

    console.log('')
    console.log('PRs abertos por membro')
    console.log(chalkTable({
      columns: [
        { field: 'author', name: chalk.cyan('Membro') },
        { field: 'count', name: chalk.cyan('PRs abertos') },
        { field: 'oldestAge', name: chalk.cyan('Idade do mais velho (dias)') }
      ]
    }, memberStats(pulls)))

    console.log('')
    console.log('Quantidade de prs abertos: ', pulls.length.toFixed(0))
    console.log('Idade média: ' + averageAge(pulls) + ' dias corridos')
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
}

/** @param {OpenedPull} pull */
function score (pull) {
  return [pull.approved, pull.mergeable, pull.checks, pull.quality, pull.ready].filter(Boolean).length
}

/**
 * @param {OpenedPull} pull
 * @returns {Record<string, any>}
 */
function toRow (pull) {
  const mark = (/** @type {boolean} */ ok) => ok ? chalk.green('✓') : chalk.red('✕')
  return {
    ready: mark(pull.ready),
    mergeable: mark(pull.mergeable),
    checks: mark(pull.checks),
    review: mark(pull.approved),
    notRejected: mark(pull.notRejected),
    // azure has no quality gate: a neutral cell instead of a misleading green or red
    quality: pull.quality === undefined ? chalk.dim('—') : mark(pull.quality),
    link: pull.url,
    age: pull.age + 'd',
    title: pull.title
  }
}

/**
 * @param {OpenedPull[]} pulls
 */
function memberStats (pulls) {
  return Object.entries(Object.groupBy(pulls, (pull) => pull.author?.login ?? 'unknown'))
    .map(([author, memberPulls = []]) => ({
      author: authorLabel(memberPulls[0].author) || author,
      count: memberPulls.length,
      oldestAge: Math.max(...memberPulls.map((pull) => pull.age))
    }))
    .sort((left, right) => right.count - left.count)
}

/**
 * @param {OpenedPull[]} pulls
 */
function averageAge (pulls) {
  if (pulls.length === 0) return 0
  return (pulls.reduce((sum, pull) => sum + pull.age, 0) / pulls.length).toFixed(0)
}

export default new PrOpenedCommand()
