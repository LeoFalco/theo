import { $ } from '../../core/exec.js'
import open from 'open'
import { headCommit } from '../../core/git.js'
import { findPushRun } from '../../core/github.js'
import { info } from '../../core/log.js'

export function install ({ program }) {
  program
    .command('watch')
    .description('watch ci in browser')
    .option('-w --web', 'open in browser')
    .action(action)
}

async function action (options) {
  const { databaseId, url, name } = await findPushRun(await headCommit())

  if (options.web) {
    info(`Opening ${url} in browser`)
    await open(url)
  } else {
    info(`Watching run ${name}`)
    await $(['gh', 'run', 'watch', String(databaseId), '-i', '1', '--exit-status'], { stdio: 'inherit' })
  }
}
