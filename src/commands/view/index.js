import { $ } from '../../core/exec.js'
import open from 'open'
import { headCommit } from '../../core/git.js'
import { info, warn } from '../../core/log.js'
import { getRemoteInfo } from '../../core/remote.js'

export function install ({ program }) {
  program
    .command('view')
    .description('view deployment')
    .option('-w --web', 'open in browser')
    .action(action)
}

async function action (options) {
  const remoteInfo = await getRemoteInfo()
  if (remoteInfo?.provider !== 'github') {
    warn('origin is not a GitHub repository')
    return
  }

  const url = await fetchDeploymentUrl(remoteInfo, await headCommit())

  if (!url) {
    warn('No deployment found')
    return
  }

  if (options.web) {
    info(`Opening ${url} in browser`)
    await open(url)
  } else {
    info(`Deployment URL: ${url}`)
  }
}

async function fetchDeploymentUrl ({ owner, repository }, commitSha) {
  const deployments = `/repos/${owner}/${repository}/deployments`

  const [deployment] = await $(['gh', 'api', `${deployments}?sha=${commitSha}`], { json: true })
  if (!deployment) return null

  const [status] = await $(['gh', 'api', `${deployments}/${deployment.id}/statuses`], { json: true })
  return status?.environment_url
}
