#!/usr/bin/env bun
import { Command as Commander } from 'commander'
import { installCommands } from './commands/index.js'
import packageJSON from '../package.json'
import chalk from 'chalk'
import { UserError } from './core/errors.js'
import { error, info } from './core/log.js'

try {
  const program = new Commander().name('theo').version(packageJSON.version).description(packageJSON.description)
  await installCommands({ program, requested: process.argv[2] })
  await program.parseAsync()
} catch (err) {
  // inquirer rejects with ExitPromptError on Ctrl+C
  if (err.name === 'ExitPromptError') {
    info('Cancelled')
    process.exitCode = 1
  } else {
    error(err.message)
    if (!(err instanceof UserError) || process.env.THEO_DEBUG) console.error(chalk.gray(err.stack))
  }
}
