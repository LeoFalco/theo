import { $ } from '../../core/exec.js'
import { error, info, warn } from '../../core/patch-console-log.js'

const AZURE_ONLY = 'it is only needed for Azure DevOps repositories'

// tools without `required` only serve some commands, so missing them is a warning
const TOOLS = [
  { name: 'git', required: true, install: 'https://git-scm.com/downloads', version: (stdout) => stdout.split(' ')[2] },
  { name: 'gh', required: true, install: 'https://cli.github.com', version: (stdout) => stdout.split(' ')[2] },
  {
    name: 'az',
    install: `${AZURE_ONLY}: https://learn.microsoft.com/cli/azure/install-azure-cli`,
    version: (stdout) => stdout.split(/\s+/)[1],
    check: (stdout) => stdout.includes('azure-devops') || `the azure-devops extension of az is not installed, ${AZURE_ONLY}: az extension add --name azure-devops`
  }
]

class DoctorCommand {
  install ({ program }) {
    program
      .command('doctor')
      .description('Check if all required tools are installed')
      .action(this.action.bind(this))
  }

  async action () {
    let missing = false

    for (const tool of TOOLS) {
      const result = await $([tool.name, '--version'], { reject: false, returnProperty: 'all' })

      if (!result.success) {
        missing ||= Boolean(tool.required)
        warn(`${tool.name} is not installed, ${tool.required ? 'please install it from ' : ''}${tool.install}`)
        continue
      }

      info(`${tool.name} is successfully installed, found version: ${tool.version(result.stdout)}`)
      const problem = tool.check?.(result.stdout)
      if (typeof problem === 'string') warn(problem)
    }

    if (missing) {
      error('Some tools are not installed, please install them')
      process.exitCode = 1
    } else {
      info('All tools are installed')
    }
  }
}

export default new DoctorCommand()
