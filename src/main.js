import { Command as Commander } from 'commander'
import { installCommands } from './commands/index.js'
import packageJSON from '../package.json'
import chalk from 'chalk'
import { UserError } from './core/errors.js'
import { error, info } from './core/patch-console-log.js'
const { red } = chalk

export async function run () {
  try {
    const program = new Commander()
      .name('theo')
      .version(packageJSON.version)
      .description(packageJSON.description)
    await installCommands({ program })
    await program.parseAsync()
  } catch (err) {
    // inquirer rejects with ExitPromptError on Ctrl+C
    if (err.name === 'ExitPromptError') {
      info(err.message)
    } else {
      error(formatErrorMessage(err))
      if (!(err instanceof UserError)) error(err.stack)
    }
    process.exitCode = 1
  }
}

function formatErrorMessage (error) {
  return error.message
    .split('\n')
    .map((line, index) => {
      if (index === 0) return line
      return ' '.repeat(7) + line
    })
    .map((line) => red(line))
    .join('\n')
}

run()
