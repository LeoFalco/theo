// @ts-check

import { heading, info } from '../../core/log.js'
import { authorLabel } from '../../core/pulls.js'
import { getRemoteInfo } from '../../core/remote.js'
import { promptTeam } from '../../core/teams.js'
import { table, truncate } from '../../utils/table.js'
import * as azure from './azure.js'
import { promptDate } from './date.js'
import * as github from './github.js'
import { watchPublish } from './publish.js'

/**
 * Same shape on both forges.
 * @typedef {Object} MergedPull
 * @property {string} url
 * @property {string} title
 * @property {import('../../core/pulls.js').Author} author
 * @property {string} mergedAt - 'yyyy-MM-dd HH:mm' in America/Sao_Paulo
 */

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install({ program }) {
  program
    .command('merged')
    .description('list merged pull requests')
    .option('-f, --from <from>', 'from date yyyy-mm-dd')
    .option('-t, --to <to>', 'to date yyyy-mm-dd')
    .option('--team <team>', 'team to analyze')
    .action(action)
}

/** @param {{ from?: string, to?: string, team?: string }} options */
export async function action(options) {
  const remoteInfo = await getRemoteInfo()

  const { name: team, members } = await promptTeam(options.team, remoteInfo)
  const from = await promptDate('start', options.from)
  const to = await promptDate('end', options.to)

  info(`Looking for pull requests of team ${team} merged between ${from} and ${to}`)

  if (remoteInfo?.provider === 'azure') {
    render(mergedBetween(await azure.fetchMergedPulls({ remoteInfo, members, from }), from, to))
    return
  }

  const pulls = mergedBetween(await github.fetchMergedPulls({ members, from, to }), from, to)
  render(pulls)
  // the deploys run on GitHub Actions, there is nothing to follow on Azure
  await watchPublish(pulls)
}

/**
 * Pulls merged on a Sao Paulo day of the range, oldest first.
 * @template {MergedPull} T
 * @param {T[]} pulls
 * @param {string} from - 'yyyy-MM-dd'
 * @param {string} to - 'yyyy-MM-dd'
 * @returns {T[]}
 */
function mergedBetween(pulls, from, to) {
  return pulls
    .filter(pull => pull.mergedAt.slice(0, 10) >= from && pull.mergedAt.slice(0, 10) <= to)
    .sort((left, right) => left.mergedAt.localeCompare(right.mergedAt))
}

/** @param {MergedPull[]} pulls */
function render(pulls) {
  heading('Merged pull requests')
  console.log(
    table(
      [
        ['Link', pull => pull.url],
        ['Author', pull => authorLabel(pull.author)],
        ['Title', pull => truncate(pull.title, 83)],
        ['Merged At', pull => pull.mergedAt]
      ],
      pulls
    )
  )
}
