import { AZURE_CLI_INSTALL, AZURE_EXTENSION_INSTALL } from '../../core/azure.js'
import { run } from '../../core/exec.js'
import { error, info, warn } from '../../core/log.js'

const AZURE_ONLY = 'it is only needed for Azure DevOps repositories'

const TOOLS = [
  {
    name: 'git',
    required: true,
    install: 'please install it from https://git-scm.com/downloads',
    version: /version (\S+)/
  },
  { name: 'gh', required: true, install: 'please install it from https://cli.github.com', version: /version (\S+)/ },
  {
    name: 'az',
    required: false,
    install: `${AZURE_ONLY}: ${AZURE_CLI_INSTALL}`,
    version: /azure-cli\s+(\S+)/,
    extension: { name: 'azure-devops', install: `${AZURE_ONLY}: ${AZURE_EXTENSION_INSTALL}` }
  }
]

export function install({ program }) {
  program.command('doctor').description('Check if all required tools are installed').action(action)
}

async function action() {
  let missing = false

  for (const { name, required, install, version, extension } of TOOLS) {
    const { success, stdout } = await run([name, '--version'])

    if (!success) {
      missing ||= required
      warn(`${name} is not installed, ${install}`)
      continue
    }

    info(`${name} is successfully installed, found version: ${stdout.match(version)?.[1]}`)
    if (extension && !stdout.includes(extension.name)) {
      warn(`the ${extension.name} extension of ${name} is not installed, ${extension.install}`)
    }
  }

  if (missing) {
    error('Some tools are not installed, please install them')
    process.exitCode = 1
  } else {
    info('All tools are installed')
  }
}
