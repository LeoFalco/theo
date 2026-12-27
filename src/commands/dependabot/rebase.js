import ora from 'ora'
import { $ } from '../../core/exec.js'
import { info } from '../../core/log.js'

const BOTS = ['dependabot', 'renovate']

export async function rebaseAction(options) {
  const openPulls = await $(['gh', 'pr', 'list', '--limit', '1000', '--json', 'number,author'], { json: true })
  const pulls = openPulls
    .map(({ number, author }) => ({
      number,
      login: author.login,
      bot: BOTS.find(bot => author.login.toLowerCase().includes(bot))
    }))
    .filter(({ bot }) => bot)

  if (pulls.length === 0) {
    info('No open Dependabot or Renovate PRs found.')
    return
  }

  for (const { number, login, bot } of pulls) {
    const label = `PR #${number} by ${login}`
    const spinner = ora({ text: `${label} — commenting @${bot} rebase` }).start()
    try {
      await $(['gh', 'pr', 'comment', String(number), '--body', `@${bot} rebase`], { log: 'none' })

      if (options.merge) {
        spinner.text = `${label} — enabling auto-merge`
        await $(['gh', 'pr', 'merge', String(number), '--auto', '--squash'], { log: 'none' })
      }

      spinner.succeed(`${label} — done`)
    } catch (err) {
      spinner.fail(`${label} — ${err.message}`)
    }
  }

  info('Successfully processed all Dependabot PRs.')
}
