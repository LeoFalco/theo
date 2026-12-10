import { $ } from '../../core/exec.js'
import open from 'open'
import { info, warn } from '../../core/patch-console-log.js'
import { sleep } from '../../utils/sleep.js'

class PreviewCommand {
  install ({ program }) {
    program
      .command('watch')
      .description('watch ci in browser')
      .action(this.action.bind(this))
      .option('-w --web', 'open in browser')
  }

  async action (options) {
    const currentCommitSha = await $('git rev-parse HEAD')

    const { databaseId, url, name } = await fetchRunInfo(currentCommitSha)

    if (options.web) {
      info(`Opening ${url} in browser`)
      await open(url)
    } else {
      info(`Watching run ${name}`)
      await $(`gh run watch ${databaseId} -i 1 --exit-status`, { stdio: 'inherit' })
    }
  }
}

export async function fetchRunInfo (commitSha, retries = 0) {
  // right after a push GitHub takes a few seconds to create the run
  await sleep(1000)
  const [run] = await $(`gh run list --commit ${commitSha} --event push --json databaseId,url,name`, { json: true })

  if (run) {
    return run
  }

  if (retries >= 3) {
    throw new Error('Failed to get url after 3 retries')
  }

  warn(`Failed to get url, retrying ${retries + 1}`)

  return fetchRunInfo(commitSha, retries + 1)
}

export default new PreviewCommand()
