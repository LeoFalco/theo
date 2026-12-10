// @ts-check

import chalk from 'chalk'
import chalkTable from 'chalk-table'
import ora from 'ora'
import { githubFacade } from '../../core/githubFacade.js'
import { fetchAzureOpenedPRs } from '../../modules/opened-data-azure.js'
import { fetchOpenedPRs } from '../../modules/opened-data.js'
import { runAzureCommand } from '../pr/azure.js'
import { getRemoteInfo } from '../pr/remote.js'
import { promptTeam } from '../../utils/prompt.js'
import { authorLabel } from '../../utils/utils.js'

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

    if (remoteInfo?.provider === 'azure') {
      return this.runAzure({ options, remoteInfo })
    }

    // @ts-ignore
    const { name: team, members } = await promptTeam(options, { provider: 'github' })

    const { pulls, memberStats } = await fetchOpenedPRs(team, members)

    const currentUser = await githubFacade.getCurrentUser()
      .then((user) => user.data.login)

    await this.render({ pulls, memberStats, currentUser, isAzure: false })
  }

  /**
   * @param {Object} params
   * @param {Object} params.options
   * @param {import('../pr/remote.js').RemoteInfo} params.remoteInfo
   */
  async runAzure ({ options, remoteInfo }) {
    const { name: team, members } = await promptTeam(options, {
      provider: 'azure',
      organizationUrl: remoteInfo.organizationUrl,
      project: remoteInfo.project
    })

    const spinner = process.stdout.isTTY ? ora('buscando pull requests no Azure DevOps...').start() : null

    const { pulls, memberStats } = await fetchAzureOpenedPRs(remoteInfo, members)

    const currentUser = await fetchAzureCurrentUser()

    spinner?.succeed(`${pulls.length} pull request(s) abertos do time ${team} em ${remoteInfo.project}/${remoteInfo.repository}`)

    await this.render({
      pulls,
      memberStats,
      currentUser,
      isAzure: true
    })
  }

  /**
   * @param {Object} params
   * @param {Array<Record<string, any>>} params.pulls
   * @param {Array<Record<string, any>>} params.memberStats
   * @param {string | undefined} params.currentUser
   * @param {boolean} params.isAzure
   */
  async render ({ pulls, memberStats, currentUser, isAzure }) {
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
    }, pullsSortedByAuthorAndAge.map((pull) => toRow(pull, { isAzure, withAuthor: true, truncate: true }))))

    const myPulls = pulls.filter((pull) => {
      const login = String(pull.author?.login || '')
      return isAzure
        ? login.toLowerCase() === String(currentUser || '').toLowerCase()
        : login === currentUser
    })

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
    }, myPulls.map((pull) => toRow(pull, { isAzure }))))

    console.log('')
    console.log('PRs abertos por membro')
    console.log(chalkTable({
      columns: [
        { field: 'author', name: chalk.cyan('Membro') },
        { field: 'count', name: chalk.cyan('PRs abertos') },
        { field: 'oldestAge', name: chalk.cyan('Idade do mais velho (dias)') }
      ]
    }, memberStats))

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

/**
 * @param {Object} pull
 * @param {Object} params
 * @param {boolean} params.isAzure
 * @param {boolean} [params.withAuthor]
 * @param {boolean} [params.truncate]
 * @returns {Record<string, any>}
 */
function toRow (pull, { isAzure, withAuthor = false, truncate = false }) {
  const title = String(pull.title || '')
  const truncated = title.length > 60 ? `${title.substring(0, 60)}...` : title

  return {
    ready: pull.ready ? chalk.green('✓') : chalk.red('✕'),
    mergeable: pull.mergeable ? chalk.green('✓') : chalk.red('✕'),
    checks: pull.checks ? chalk.green('✓') : chalk.red('✕'),
    review: pull.approved ? chalk.green('✓') : chalk.red('✕'),
    notRejected: pull.notRejected ? chalk.green('✓') : chalk.red('✕'),
    quality: qualityCell(pull, isAzure),
    link: pull.url,
    author: withAuthor ? authorLabel(pull.author) : undefined,
    age: (pull.age ?? 0) + 'd',
    title: truncate ? truncated : title
  }
}

/**
 * The quality gate only exists on GitHub, so on Azure the cell stays neutral instead of
 * painting a misleading green or red.
 *
 * @param {Object} pull
 * @param {boolean} isAzure
 */
function qualityCell (pull, isAzure) {
  if (isAzure) return chalk.dim('—')
  return pull.quality ? chalk.green('✓') : chalk.red('✕')
}

/**
 * Resolves the current Azure DevOps user (an e-mail usually), used to render the "Meus PRs"
 * table matching against the pull request author's uniqueName.
 *
 * @returns {Promise<string>}
 */
async function fetchAzureCurrentUser () {
  const account = await runAzureCommand([
    'az',
    'account',
    'show',
    '--query',
    'user.name',
    '--output',
    'json'
  ])

  return String(account || '')
}

/**
 * @param {Array<Record<string, any>>} pulls
 */
function averageAge (pulls) {
  if (pulls.length === 0) return 0
  return (pulls.reduce((sum, pull) => sum + pull.age, 0) / pulls.length).toFixed(0)
}

export default new PrOpenedCommand()
