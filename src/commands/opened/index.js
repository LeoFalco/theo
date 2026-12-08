// @ts-check

import chalk from 'chalk'
import chalkTable from 'chalk-table'
import { format } from 'date-fns/format'
import { ptBR } from 'date-fns/locale/pt-BR'
import ora from 'ora'
import { requireGoogleChatWebhookUrl } from '../../core/env.js'
import { githubFacade } from '../../core/githubFacade.js'
import { fetchAzureOpenedPRs } from '../../modules/opened-data-azure.js'
import { fetchOpenedPRs } from '../../modules/opened-data.js'
import { runAzureCommand } from '../pr/azure.js'
import { getRemoteInfo } from '../pr/remote.js'
import { chatTitle, sendToGoogleChat } from '../../utils/google-chat.js'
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
      .option('--chat', 'send output to google chat webhook')
      .action(this.action.bind(this))
  }

  /**
   * @param {Object} options
   * @param {boolean | undefined} options.team
   */
  async action (options) {
    if (options.chat) requireGoogleChatWebhookUrl()

    const remoteInfo = await getRemoteInfo()

    if (remoteInfo?.provider === 'azure') {
      return this.runAzure({ options, remoteInfo })
    }

    // @ts-ignore
    const { name: team, members } = await promptTeam(options, { provider: 'github' })

    const { pulls, memberStats } = await fetchOpenedPRs(team, members)

    const currentUser = await githubFacade.getCurrentUser()
      .then((user) => user.data.login)

    await this.render({ pulls, memberStats, team, options, currentUser, isAzure: false })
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

    this.render({
      pulls,
      memberStats,
      team,
      options,
      currentUser,
      isAzure: true
    })
  }

  /**
   * @param {Object} params
   * @param {Array<Record<string, any>>} params.pulls
   * @param {Array<Record<string, any>>} params.memberStats
   * @param {string} params.team
   * @param {Object} params.options
   * @param {string | undefined} params.currentUser
   * @param {boolean} params.isAzure
   */
  async render ({ pulls, memberStats, team, options, currentUser, isAzure }) {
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

    if (options.chat) {
      await sendOpenedToGoogleChat(pullsSortedByAuthorAndAge, memberStats, team, isAzure)
    }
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
    'az', 'account', 'show', '--query', 'user.name', '--output', 'json'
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

async function sendOpenedToGoogleChat (pulls, memberStats, team, isAzure) {
  const today = format(new Date(), 'dd/MM/yyyy (EEEE)', { locale: ptBR })

  if (pulls.length === 0) {
    await sendToGoogleChat(`*PRs abertos - ${team} - ${today}*\n\nNenhum PR aberto no momento. Tudo limpo!`)
    return
  }

  const lines = [`*PRs abertos - ${team} - ${today}*`]

  const grouped = Object.groupBy(pulls, (pull) => pull.author?.login)

  for (const [author, authorPulls] of Object.entries(grouped)) {
    lines.push('')
    const authorName = authorPulls[0].author?.name
    lines.push(authorName ? `*${authorName}* (${author})` : `*${author}*`)
    for (const pull of authorPulls) {
      const status = [
        `${pull.mergeable ? '🟢' : '🔴'} Conflitos`,
        `${pull.checks ? '🟢' : pull.checksInProgress ? '🟡' : '🔴'} CI`,
        `${pull.approved ? '🟢' : '🔴'} Aprovado`,
        `${pull.notRejected ? '🟢' : '🔴'} Mudanças Solicitadas`
      ]
      if (!isAzure) status.push(`${pull.quality ? '🟢' : '🔴'} Qualidade`)
      lines.push(`- <${pull.url}|${chatTitle(pull.title)}> (${pull.age}d)`)
      lines.push(`  ${status.join(' | ')}`)
    }
  }

  lines.push('')
  lines.push('*PRs por membro*')
  lines.push('```')
  const maxAuthorLen = Math.max(...memberStats.map((m) => m.author.length), 'Membro'.length)
  lines.push(`${'Membro'.padEnd(maxAuthorLen)} | PRs | Mais velho`)
  lines.push(`${'-'.repeat(maxAuthorLen)}-+-----+-----------`)
  for (const member of memberStats) {
    lines.push(`${member.author.padEnd(maxAuthorLen)} | ${String(member.count).padStart(3)} | ${member.oldestAge}d`)
  }
  lines.push('```')

  const totalPrs = pulls.length
  const avgAge = averageAge(pulls)
  lines.push('')
  lines.push('```')
  lines.push(`Total: ${totalPrs} PRs`)
  lines.push(`Idade média: ${avgAge} dias`)
  lines.push('```')
  lines.push('')
  lines.push('<users/all>')

  await sendToGoogleChat(lines.join('\n'))
}

export default new PrOpenedCommand()
