// @ts-check

import { $ } from '../../core/exec.js'
import {
  deleteLocalBranch,
  deleteRemoteBranches,
  isSharedBranch,
  listRemoteBranches,
  resolveDefaultBranch,
  resolveRef
} from '../../core/git.js'
import { listPullRequests } from '../../core/github.js'
import { info, warn } from '../../core/log.js'
import { latestByBranch } from '../../core/pulls.js'
import { plural } from '../../utils/plural.js'
import { withProgress } from '../../utils/progress.js'
import { promptCheckbox } from '../../utils/prompt.js'

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install({ program }) {
  program.command('pr-clean').description('clean remote branches that have merged PRs').action(action)
}

export async function action() {
  const [defaultBranch] = await Promise.all([
    resolveDefaultBranch(),
    $(['git', 'fetch', '--all', '--prune'], { stdio: 'inherit' })
  ])
  const remoteBranches = [...(await listRemoteBranches())].filter(
    ([branch]) => !isSharedBranch(branch, defaultBranch) && !branch.startsWith('dependabot/')
  )

  if (remoteBranches.length === 0) {
    info('No remote branches to check')
    return
  }

  info(`Checking ${plural(remoteBranches.length, 'remote branch', 'remote branches')} for merged PRs...`)

  // shortcut: só os 1000 PRs mais recentes; branch cujo PR é mais antigo fica de fora (não é apagada)
  const pulls = await withProgress('Fetching pull requests...', () => listPullRequests(1000))
  // um fork pode ter uma branch de mesmo nome
  const latest = latestByBranch(pulls.filter(pull => !pull.fromFork))
  // só o nome não basta: uma branch reusada (`develop -> master`) tem PR mergeado e segue recebendo commits
  const mergedBranches = remoteBranches.flatMap(([branch, sha]) => {
    const pull = latest.get(branch)
    return pull?.state === 'merged' && pull.headSha === sha ? [{ branch, sha, url: pull.url }] : []
  })

  if (mergedBranches.length === 0) {
    info('No branches with merged PRs found')
    return
  }

  for (const { branch, url } of mergedBranches) {
    info(`Found merged PR for branch ${branch}: ${url}`)
  }

  for (const { branch, sha } of mergedBranches) await deleteLocalCopy(branch, sha)

  const selected = await promptCheckbox(
    'Select remote branches to delete',
    mergedBranches.map(({ branch, url }) => ({ name: `${branch} (${url})`, value: branch, checked: true }))
  )

  if (selected.length === 0) {
    info('No remote branches selected, nothing was deleted')
    return
  }

  await deleteRemoteBranches(selected)
}

/**
 * @param {string} branch
 * @param {string} remoteSha
 */
async function deleteLocalCopy(branch, remoteSha) {
  const localSha = await resolveRef(`refs/heads/${branch}`)
  if (!localSha) return

  // a branch local pode ter commits feitos depois do merge que ainda não foram para o remote
  if (localSha !== remoteSha) {
    warn(`Keeping local branch ${branch}: it differs from origin/${branch}`)
    return
  }

  await deleteLocalBranch(branch)
}
