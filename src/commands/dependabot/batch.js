import ora from 'ora'
import { error, success } from '../../core/log.js'
import { plural } from '../../utils/plural.js'

/**
 * Runs the task on each pull request, one spinner line each. A failure does not stop the others.
 * @template Pull
 * @param {Pull[]} pulls
 * @param {Object} params
 * @param {(pull: Pull) => string} params.label
 * @param {string} params.outcome - verb of the summary, e.g. `Merged`
 * @param {(pull: Pull, step: (text: string) => void) => Promise<string>} task - returns what was done
 */
export async function forEachPull(pulls, { label, outcome }, task) {
  let failed = 0

  for (const pull of pulls) {
    const spinner = ora().start()
    try {
      const done = await task(pull, text => {
        spinner.text = `${label(pull)} — ${text}`
      })
      spinner.succeed(`${label(pull)} — ${done}`)
    } catch (err) {
      spinner.fail(`${label(pull)} — ${err.message}`)
      failed++
    }
  }

  const summary = `${outcome} ${pulls.length - failed} of ${plural(pulls.length, 'PR')}`
  if (failed > 0) error(`${summary}, see the failures above`)
  else success(summary)
}
