// @ts-check

import { $, run } from '../../core/exec.js'
import {
  deleteRemoteBranches,
  isSharedBranch,
  listRemoteBranches,
  resolveDefaultBranch,
  resolveRef
} from '../../core/git.js'
import { listPullRequests } from '../../core/github.js'
import { info, success, warn } from '../../core/log.js'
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

  for (const { branch, sha } of mergedBranches) await deleteLocalBranch(branch, sha)

  const selected = await promptCheckbox(
    'Select remote branches to delete',
    mergedBranches.map(({ branch, url }) => ({ name: `${branch} (${url})`, value: branch, checked: true }))
  )

  if (selected.length === 0) {
    info('No remote branches selected, nothing was deleted')
    return
  }

  const rejected = await deleteRemoteBranches(selected)
  for (const branch of selected) {
    if (rejected.has(branch)) warn(`Could not delete remote branch ${branch}: ${rejected.get(branch)}`)
    else success(`Deleted remote branch ${branch}`)
  }
  if (rejected.size > 0) process.exitCode = 1
}

/**
 * @param {string} branch
 * @param {string} remoteSha
 */
async function deleteLocalBranch(branch, remoteSha) {
  const localSha = await resolveRef(`refs/heads/${branch}`)
  if (!localSha) return

  // a branch local pode ter commits feitos depois do merge que ainda não foram para o remote
  if (localSha !== remoteSha) {
    warn(`Keeping local branch ${branch}: it differs from origin/${branch}`)
    return
  }

  const deleted = await run(['git', 'branch', '-D', branch])
  if (deleted.success) {
    success(`Deleted local branch ${branch}`)
  } else {
    warn(`Could not delete local branch ${branch}: ${deleted.stderr}`)
    process.exitCode = 1
  }
}
