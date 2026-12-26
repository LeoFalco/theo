#!/usr/bin/env bun
import { Command as Commander } from 'commander'
import { installCommands } from './commands/index.js'
import packageJSON from '../package.json'
import chalk from 'chalk'
import { UserError } from './core/errors.js'
import { error, info } from './core/log.js'
const { red } = chalk

try {
  const program = new Commander()
    .name('theo')
    .version(packageJSON.version)
    .description(packageJSON.description)
  await installCommands({ program, requested: process.argv[2] })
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

function formatErrorMessage (error) {
  return error.message
    .split('\n')
    .map((line, index) => red(index === 0 ? line : ' '.repeat(7) + line))
    .join('\n')
}
