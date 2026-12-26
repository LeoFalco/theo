// @ts-check

import inquirer from 'inquirer'
import { $, run } from '../../core/exec.js'
import { deleteRemoteBranches, isSharedBranch, listRemoteBranches, refExists, resolveDefaultBranch } from '../../core/git.js'
import { info, warn } from '../../core/log.js'

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install ({ program }) {
  program
    .command('pr-clean')
    .description('clean remote branches that have merged PRs')
    .action(action)
}

async function action () {
  await $(['git', 'fetch', '--all', '--prune'], { stdio: 'inherit' })

  const defaultBranch = await resolveDefaultBranch()
  const remoteShas = new Map([...await listRemoteBranches()]
    .filter(([branch]) => !isSharedBranch(branch, defaultBranch) && !branch.startsWith('dependabot/')))

  if (remoteShas.size === 0) {
    info('No remote branches to check.')
    return
  }

  info(`Checking ${remoteShas.size} remote branches for merged PRs...`)

  // shortcut: só os 1000 PRs mais recentes; branch cujo PR é mais antigo fica de fora (não é apagada)
  const pulls = await $(['gh', 'pr', 'list', '--state', 'all', '--limit', '1000', '--json', 'headRefName,headRefOid,state,url,isCrossRepository'], { json: true })
  const mergedBranches = findMergedBranches(remoteShas, pulls)

  if (mergedBranches.length === 0) {
    info('No branches with merged PRs found.')
    return
  }

  for (const { branch, url } of mergedBranches) {
    info(`Found merged PR for branch ${branch}: ${url}`)
  }

  for (const { branch, sha } of mergedBranches) {
    if (await refExists(`refs/heads/${branch}`)) await deleteLocalBranch(branch, sha)
  }

  const { selected } = await inquirer.prompt([{
    type: 'checkbox',
    name: 'selected',
    message: 'Select remote branches to delete',
    choices: mergedBranches.map(({ branch, url }) => ({ name: `${branch} (${url})`, value: branch, checked: true }))
  }])

  if (selected.length === 0) {
    info('No remote branches selected for deletion.')
    return
  }

  const rejected = await deleteRemoteBranches(selected)
  for (const branch of selected) {
    if (rejected.has(branch)) warn(`Failed to delete remote branch ${branch}: ${rejected.get(branch)}`)
    else info(`Deleted remote branch ${branch}`)
  }
}

/**
 * @param {string} branch
 * @param {string} remoteSha
 */
async function deleteLocalBranch (branch, remoteSha) {
  // a branch local pode ter commits feitos depois do merge que ainda não foram para o remote
  if (await $(['git', 'rev-parse', `refs/heads/${branch}`], { log: 'none' }) !== remoteSha) {
    warn(`Keeping local branch ${branch}: it differs from origin/${branch}`)
    return
  }

  info(`Deleting local branch ${branch}`)
  const { success, stderr } = await run(['git', 'branch', '-D', branch])
  if (!success) warn(`Failed to delete local branch ${branch}: ${stderr}`)
}

/**
 * Branches cujo PR mais recente está mergeado e que não receberam commit depois dele.
 * Só o nome não basta: uma branch reusada (`develop -> master`) tem PR mergeado e segue viva.
 * @param {Map<string, string>} remoteShas - sha de `origin/<branch>` por branch
 * @param {{ headRefName: string, headRefOid: string, state: string, url: string, isCrossRepository: boolean }[]} pulls - mais recentes primeiro
 */
export function findMergedBranches (remoteShas, pulls) {
  return [...remoteShas].flatMap(([branch, sha]) => {
    const latest = pulls.find((pull) => !pull.isCrossRepository && pull.headRefName === branch)
    return latest?.state === 'MERGED' && latest.headRefOid === sha ? [{ branch, sha, url: latest.url }] : []
  })
}
