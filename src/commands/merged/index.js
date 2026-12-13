// @ts-check

import chalk from 'chalk'
import chalkTable from 'chalk-table'
import { getRemoteInfo } from '../../core/remote.js'
import { promptTeam } from '../../core/teams.js'
import { promptFrom, promptTo } from '../../utils/prompt.js'
import { authorLabel, truncate } from '../../utils/pulls.js'
import * as azure from './azure.js'
import * as github from './github.js'

/**
 * Same shape on both forges.
 * @typedef {Object} MergedPull
 * @property {string} url
 * @property {string} title
 * @property {{ login?: string, name?: string }} author
 * @property {string} mergedAt - 'yyyy-MM-dd HH:mm' in America/Sao_Paulo
 */

class MergedCommand {
  /**
   *
   * @param {Object} param
   * @param {import('commander').Command} param.program
   * @returns
   * */
  install ({ program }) {
    program
      .command('merged')
      .description('list merged pull requests')
      .option('-f, --from <from>', 'from date yyyy-mm-dd')
      .option('-t, --to <to>', 'to date yyyy-mm-dd')
      .option('--team <team>', 'team to analyze')
      .action(this.action.bind(this))
  }

  /**
   * @param {Object} options
   * @param {string | undefined} options.from
   * @param {string | undefined} options.to
   * @param {string | undefined} options.team
   */
  async action (options) {
    const remoteInfo = await getRemoteInfo()

    const { name: team, members } = await promptTeam(options, remoteInfo)
    const from = await promptFrom(options)
    const to = await promptTo(options)

    console.log('Analisando PRs do time', team, 'entre', from, 'e', to)

    if (remoteInfo?.provider === 'azure') {
      render(mergedBetween(await azure.fetchMergedPulls({ remoteInfo, members }), from, to))
      return
    }

    const pulls = mergedBetween(await github.fetchMergedPulls({ members, from, to }), from, to)
    render(pulls)
    // the deploys run on GitHub Actions, there is nothing to follow on Azure
    await github.watchPublish(pulls)
  }
}

/**
 * Pulls merged on a Sao Paulo day of the range, oldest first.
 * @template {MergedPull} T
 * @param {T[]} pulls
 * @param {string} from - 'yyyy-MM-dd'
 * @param {string} to - 'yyyy-MM-dd'
 * @returns {T[]}
 */
export function mergedBetween (pulls, from, to) {
  return pulls
    .filter((pull) => pull.mergedAt.slice(0, 10) >= from && pull.mergedAt.slice(0, 10) <= to)
    .sort((left, right) => left.mergedAt.localeCompare(right.mergedAt))
}

/** @param {MergedPull[]} pulls */
function render (pulls) {
  console.log('')
  console.log('PRs publicados')
  console.log(chalkTable({
    columns: [
      { field: 'link', name: chalk.green('Link') },
      { field: 'author', name: chalk.green('Author') },
      { field: 'title', name: chalk.green('Title') },
      { field: 'mergedAt', name: chalk.green('Merged At') }
    ]
  }, pulls.map((pull) => ({
    mergedAt: pull.mergedAt,
    link: pull.url,
    title: truncate(pull.title, 83),
    author: authorLabel(pull.author)
  }))))
}

export default new MergedCommand()
