import { $ } from '../../core/exec.js'
import { fetchRunInfo } from '../watch/index.js'

class PreviewCommand {
  install ({ program }) {
    program
      .command('cancel')
      .description('cancel ci run')
      .action(this.action.bind(this))
  }

  async action () {
    const currentCommitSha = await $('git rev-parse HEAD')

    const { databaseId } = await fetchRunInfo(currentCommitSha)

    await $(`gh run cancel ${databaseId}`)
  }
}

export default new PreviewCommand()
