import { $ } from '../../core/exec.js'
import open from 'open'
import { findPushRun } from '../../core/github.js'
import { info } from '../../core/patch-console-log.js'

class WatchCommand {
  install ({ program }) {
    program
      .command('watch')
      .description('watch ci in browser')
      .action(this.action.bind(this))
      .option('-w --web', 'open in browser')
  }

  async action (options) {
    const { databaseId, url, name } = await findPushRun(await $('git rev-parse HEAD'))

    if (options.web) {
      info(`Opening ${url} in browser`)
      await open(url)
    } else {
      info(`Watching run ${name}`)
      await $(`gh run watch ${databaseId} -i 1 --exit-status`, { stdio: 'inherit' })
    }
  }
}

export default new WatchCommand()
