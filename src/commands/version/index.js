import { $ } from '../../core/exec.js'
import chalk from 'chalk'
import packageJSON from '../../../package.json'

const { cyan } = chalk

export function install({ program }) {
  program.command('version').description('show detail info of the current version of the CLI').action(action)
}

async function action() {
  const lastCommit = await $(['git', 'log', '-n', '1', '--format=%H%n%an%n%ad%n%s', '--date=iso'], {
    cwd: import.meta.dir
  })

  const [hash, author, date, message] = lastCommit.split('\n')

  console.log(`${cyan('Version')} : ${packageJSON.version}`)
  console.log(`${cyan('Author')}  : ${author}`)
  console.log(`${cyan('Date')}    : ${date}`)
  console.log(`${cyan('Hash')}    : ${hash}`)
  console.log(`${cyan('Message')} : ${message}`)
}
