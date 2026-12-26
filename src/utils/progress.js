// @ts-check

import ora from 'ora'

/**
 * Shows a spinner while the task runs. A redirected stdout stays silent.
 *
 * @template Result
 * @param {string} text
 * @param {(update: (text: string) => void) => Promise<Result>} task
 * @param {{ enabled?: boolean }} [options]
 * @returns {Promise<Result>}
 */
export async function withProgress (text, task, { enabled = true } = {}) {
  if (!enabled || !process.stdout.isTTY) return task(() => {})

  const spinner = ora(text).start()
  try {
    return await task((update) => {
      spinner.text = update
    })
  } finally {
    spinner.stop()
  }
}
