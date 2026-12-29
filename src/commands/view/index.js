import { $ } from '../../core/exec.js'
import open from 'open'
import { headCommit } from '../../core/git.js'
import { info, warn } from '../../core/log.js'
import { requireGithubRemote } from '../../core/remote.js'

export function install({ program }) {
  program.command('view').description('view deployment').option('-w --web', 'open in browser').action(action)
}

async function action(options) {
  const url = await fetchDeploymentUrl(await requireGithubRemote(), await headCommit())

  if (!url) {
    warn('No deployment found')
    return
  }

  if (options.web) {
    info(`Opening ${url} in the browser`)
    await open(url)
  } else {
    console.log(url)
  }
}

async function fetchDeploymentUrl({ owner, repository }, commitSha) {
  const deployments = `/repos/${owner}/${repository}/deployments`

  const [deployment] = await $(['gh', 'api', `${deployments}?sha=${commitSha}`], { json: true })
  if (!deployment) return null

  const [status] = await $(['gh', 'api', `${deployments}/${deployment.id}/statuses`], { json: true })
  return status?.environment_url
}
