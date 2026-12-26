import { $ } from '../../core/exec.js'

export function install ({ program }) {
  program
    .command('continue')
    .description('continue rebase')
    .action(action)
}

async function action () {
  await $(['git', 'add', '-A'])
  await $(['git', '-c', 'core.editor=true', 'rebase', '--continue'])
}
