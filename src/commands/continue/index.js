import { $ } from '../../core/exec.js'

class ContinueCommand {
  install ({ program }) {
    program
      .command('continue')
      .description('continue rebase')
      .action(this.action.bind(this))
  }

  async action () {
    await $('git add -A')
    await $('git -c core.editor=true rebase --continue ')
  }
}

export default new ContinueCommand()
