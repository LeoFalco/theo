import { $ } from '../../core/exec.js'
import { error, info, warn } from '../../core/patch-console-log.js'

class DoctorCommand {
  install ({ program }) {
    program
      .command('doctor')
      .description('Check if all required tools are installed')
      .action(this.action.bind(this))
  }

  async action () {
    const errors = []
    const success = []

    try {
      const gitStdout = await $('git --version')
      success.push({
        message: `git is successfully installed, found version: ${gitStdout.split(' ')[2]}`
      })
    } catch (_err) {
      errors.push({
        message: 'git is not installed, please install it from https://git-scm.com/downloads'
      })
    }

    try {
      const ghStdout = await $('gh --version')
      success.push({
        message: `gh is successfully installed, found version: ${ghStdout.split(' ')[2]}`
      })
    } catch (_err) {
      errors.push({
        message: 'gh is not installed, please install it from https://cli.github.com'
      })
    }

    const warnings = []

    try {
      const azStdout = await $('az --version')
      success.push({
        message: `az is successfully installed, found version: ${azStdout.split(/\s+/)[1]}`
      })
      if (!azStdout.includes('azure-devops')) {
        warnings.push({
          message: 'the azure-devops extension of az is not installed, it is only needed for Azure DevOps repositories: az extension add --name azure-devops'
        })
      }
    } catch (_err) {
      warnings.push({
        message: 'az is not installed, it is only needed for Azure DevOps repositories: https://learn.microsoft.com/cli/azure/install-azure-cli'
      })
    }

    if (success.length) {
      success.forEach((success) => {
        info(success.message)
      })
    }

    warnings.forEach((warning) => {
      warn(warning.message)
    })

    if (errors.length) {
      errors.forEach((error) => {
        warn(error.message)
      })
    }

    if (errors.length) {
      error('Some tools are not installed, please install them')
      process.exit(1)
    } else {
      info('All tools are installed')
    }
  }
}

export default new DoctorCommand()
