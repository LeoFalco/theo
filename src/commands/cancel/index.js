import { $ } from '../../core/exec.js'
import { headCommit } from '../../core/git.js'
import { findPushRun } from '../../core/github.js'

export function install ({ program }) {
  program
    .command('cancel')
    .description('cancel ci run')
    .action(action)
}

async function action () {
  const { databaseId } = await findPushRun(await headCommit())

  await $(['gh', 'run', 'cancel', String(databaseId)])
}
