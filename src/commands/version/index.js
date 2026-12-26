import { $ } from '../../core/exec.js'
import chalk from 'chalk'
import { info } from '../../core/log.js'
import { join } from 'node:path'
import packageJSON from '../../../package.json'

const { cyan } = chalk

export function install ({ program }) {
  program
    .command('version')
    .description('show detail info of the current version of the CLI')
    .action(action)
}

async function action () {
  const lastCommit = await $(['git', 'log', '-n', '1', '--format=%H%n%an%n%ad%n%s', '--date=iso'], { cwd: join(import.meta.dir, '..', '..', '..') })

  const [hash, author, date, message] = lastCommit.split('\n')

  info(`${cyan('Version')} : ${packageJSON.version}`)
  info(`${cyan('Author')}  : ${author}`)
  info(`${cyan('Date')}    : ${date}`)
  info(`${cyan('Hash')}    : ${hash}`)
  info(`${cyan('Message')} : ${message}`)
}
