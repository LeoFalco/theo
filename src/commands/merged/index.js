// @ts-check

import chalk from 'chalk'
import chalkTable from 'chalk-table'
import { format } from 'date-fns/format'
import { parseISO } from 'date-fns/parseISO'
import { ptBR } from 'date-fns/locale/pt-BR'
import ora from 'ora'
import { requireGoogleChatWebhookUrl } from '../../core/env.js'
import { githubFacade } from '../../core/githubFacade.js'
import { fetchAzureMergedPRs } from '../../modules/merged-data-azure.js'
import { fetchMergedPRs } from '../../modules/merged-data.js'
import { getRemoteInfo } from '../pr/remote.js'
import { chatTitle, sendToGoogleChat } from '../../utils/google-chat.js'
import { promptFrom, promptTeam, promptTo } from '../../utils/prompt.js'
import { sleep } from '../../utils/sleep.js'
import { authorLabel, coloredConclusion, coloredStatus } from '../../utils/utils.js'

class PrMergedCommand {
  /**
   *
   * @param {Object} param
   * @param {import('commander').Command} param.program
   * @returns
   * */
  install ({ program }) {
    program
      .command('merged')
      .description('list open pull requests')
      .option('-f, --from <from>', 'from date yyyy-mm-dd')
      .option('-t, --to <to>', 'to date yyyy-mm-dd')
      .option('--team <team>', 'team to analyze')
      .option('--chat', 'send output to google chat webhook')
      .action(this.action.bind(this))
  }

  /**
   * @param {Object} options
   * @param {string | undefined} options.from
   * @param {string | undefined} options.to
   * @param {string | undefined} options.team
   * @param {boolean | undefined} options.chat
   */
  async action (options) {
    if (options.chat) requireGoogleChatWebhookUrl()

    const remoteInfo = await getRemoteInfo()

    if (remoteInfo?.provider === 'azure') {
      return this.runAzure({ options, remoteInfo })
    }

    console.log('List pull requests options', options)

    const { name: team, members } = await promptTeam(options, { provider: 'github' })
    const from = await promptFrom(options)
    const to = await promptTo(options)

    console.log('Analisando PRs do time', team, 'entre', from, 'e', to)

    const { pulls } = await fetchMergedPRs(team, members, from, to)

    await this.render({ pulls })

    await startPublishPooling(pulls)

    if (options.chat) {
      const jobUrls = await fetchMasterJobUrls(pulls)
      await sendMergedToGoogleChat(pulls, team, from, to, jobUrls)
    }
  }

  /**
   * @param {Object} params
   * @param {Object} params.options
   * @param {import('../pr/remote.js').RemoteInfo} params.remoteInfo
   */
  async runAzure ({ options, remoteInfo }) {
    const from = await promptFrom(options)
    const to = await promptTo(options)

    const { name: team, members } = await promptTeam(options, {
      provider: 'azure',
      organizationUrl: remoteInfo.organizationUrl,
      project: remoteInfo.project
    })

    const spinner = process.stdout.isTTY ? ora('buscando pull requests no Azure DevOps...').start() : null

    const { pulls } = await fetchAzureMergedPRs(remoteInfo, from, to, members)
    for (const pull of pulls) {
      pull.team = team
    }

    spinner?.succeed(`${pulls.length} pull request(s) publicados do time ${team} em ${remoteInfo.project}/${remoteInfo.repository}`)

    await this.render({ pulls })

    if (options.chat) {
      await sendMergedToGoogleChat(pulls, team, from, to)
    }
  }

  /**
   * @param {Object} params
   * @param {Array<Record<string, any>>} params.pulls
   */
  async render ({ pulls }) {
    console.log('')
    console.log('PRs publicados')
    console.log(chalkTable({
      columns: [
        { field: 'link', name: chalk.green('Link') },
        { field: 'author', name: chalk.green('Author') },
        { field: 'title', name: chalk.green('Title') },
        { field: 'mergedAt', name: chalk.green('Merged At') }
      ]
    }, pulls.map(pull => {
      return {
        mergedAt: pull.mergedAt,
        link: pull.url,
        title: pull.title,
        author: authorLabel(pull.author),
        team: pull.team
      }
    })))
  }
}

async function startPublishPooling (pulls) {
  console.log('Iniciando pooling de publicação')
  console.log('')

  pulls = uniqueByRepository(pulls)

  const updatedRepositoryNames = pulls.map(pull => pull.repository.name)
  console.log('Repositórios alterados:')
  for (const updatedRepositoryName of updatedRepositoryNames) {
    console.log(' -', updatedRepositoryName)
  }

  console.log('')

  // the scheduled workflow kills the job at 10 minutes, and the chat message is sent after this
  const deadline = Date.now() + 5 * 60 * 1000

  while (true) {
    for (const pull of pulls) {
      const extractOwnerAndRepo = pull.url.match(/https:\/\/github\.com\/(?<owner>.+?)\/(?<repo>.+?)\//)?.groups || {}
      const owner = extractOwnerAndRepo.owner
      const repo = extractOwnerAndRepo.repo

      if (pull.isPublishing === undefined || pull.isPublishing === true) {
        const job = await githubFacade.listWorkflowJobs({
          owner,
          repo,
          branch: pull.baseRefName
        })
        pull.isPublishing = job ? job.status !== 'completed' : false
        pull.status = job?.status
        pull.conclusion = job?.conclusion
        pull.job_url = job?.html_url
      }

      console.log([coloredStatus(pull.status), coloredConclusion(pull.conclusion)].join(' '), pull.url, pull.job_url)
    }

    const isAllDone = pulls.every((pull) => !pull.isPublishing)

    if (isAllDone) {
      console.log('')
      console.log(new Date().toISOString(), 'All jobs are completed!')
      console.log('')
      break
    }
    if (Date.now() >= deadline) {
      console.log('')
      console.log(new Date().toISOString(), 'Gave up waiting for the jobs after 5 minutes')
      console.log('')
      break
    }
    console.log(new Date().toISOString(), 'Some PRs are still being published waiting...')
    await sleep(1000)

    const cleanLinesCount = pulls.length + 1
    // moveCursor only exists when stdout is a terminal
    process.stdout.moveCursor?.(0, -cleanLinesCount)
  }
}

async function fetchMasterJobUrls (pulls) {
  const jobUrls = {}
  for (const pull of uniqueByRepository(pulls)) {
    const { owner, repo } = pull.url.match(/https:\/\/github\.com\/(?<owner>.+?)\/(?<repo>.+?)\//)?.groups || {}
    const job = await githubFacade.listWorkflowJobs({ owner, repo, branch: pull.baseRefName })
    if (job?.html_url) {
      jobUrls[repo] = job.html_url
    }
  }
  return jobUrls
}

/**
 * @param {Array<Record<string, any>>} pulls
 * @returns {Array<Record<string, any>>} the first pull of each repository, sorted by repository name
 */
function uniqueByRepository (pulls) {
  const byRepository = new Map()
  for (const pull of pulls) {
    if (!byRepository.has(pull.repository.name)) byRepository.set(pull.repository.name, pull)
  }
  return [...byRepository.values()].sort((a, b) => a.repository.name.localeCompare(b.repository.name))
}

function formatDate (dateStr) {
  return format(parseISO(dateStr), 'dd/MM/yyyy (EEEE)', { locale: ptBR })
}

async function sendMergedToGoogleChat (pulls, team, from, to, jobUrls = {}) {
  const formattedFrom = formatDate(from)
  const formattedTo = formatDate(to)
  const period = formattedFrom === formattedTo
    ? formattedFrom
    : `${formattedFrom} a ${formattedTo}`

  const title = `*PRs publicados - ${team} - ${period}*`

  if (pulls.length === 0) {
    await sendToGoogleChat(`${title}\n\nNenhum PR publicado no período.`)
    return
  }

  const lines = [title]

  const grouped = Object.groupBy(pulls, (pull) => pull.author?.login)

  for (const [author, authorPulls] of Object.entries(grouped)) {
    lines.push('')
    const authorName = authorPulls[0].author?.name
    lines.push(authorName ? `*${authorName}* (${author})` : `*${author}*`)
    for (const pull of authorPulls) {
      const timeOnly = pull.mergedAt?.split(' ')[1] || pull.mergedAt
      lines.push(`- <${pull.url}|${chatTitle(pull.title)}> (${timeOnly})`)
    }
  }

  const memberStats = Object.entries(grouped)
    .map(([author, memberPulls]) => ({
      author: authorLabel(memberPulls[0].author) || author,
      count: memberPulls.length
    }))
    .toSorted((a, b) => a.count - b.count)
    .reverse()

  lines.push('')
  lines.push('')
  lines.push('*PRs por membro*')
  lines.push('```')
  const maxAuthorLen = Math.max(...memberStats.map((m) => m.author.length), 'Membro'.length)
  lines.push(`${'Membro'.padEnd(maxAuthorLen)} | PRs`)
  lines.push(`${'-'.repeat(maxAuthorLen)}-+----`)
  for (const member of memberStats) {
    lines.push(`${member.author.padEnd(maxAuthorLen)} | ${String(member.count).padStart(3)}`)
  }
  lines.push('```')

  lines.push('')
  lines.push('```')
  lines.push(`Total: ${pulls.length} PRs publicados`)
  lines.push('```')
  const jobEntries = Object.entries(jobUrls)
  if (jobEntries.length > 0) {
    lines.push('')
    lines.push('*Jobs da master*')
    for (const [repo, url] of jobEntries) {
      lines.push(`- <${url}|${repo}>`)
    }
  }

  lines.push('')
  lines.push('<users/all>')

  await sendToGoogleChat(lines.join('\n'))
}

export default new PrMergedCommand()
