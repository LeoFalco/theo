import { $ } from '../../core/exec.js'
import { findPushRun } from '../../core/github.js'

class CancelCommand {
  install ({ program }) {
    program
      .command('cancel')
      .description('cancel ci run')
      .action(this.action.bind(this))
  }

  async action () {
    const { databaseId } = await findPushRun(await $('git rev-parse HEAD'))

    await $(`gh run cancel ${databaseId}`)
  }
}

export default new CancelCommand()
