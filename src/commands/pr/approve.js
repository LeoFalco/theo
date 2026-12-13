// @ts-check

import { UserError } from '../../core/errors.js'
import chalk from 'chalk'
import { $ } from '../../core/exec.js'
import { info } from '../../core/patch-console-log.js'
import { approvePullRequest, isSameRepository, listPullRequests, pullRequestUrl, showPullRequest } from '../../core/azure.js'
import { resolveTarget } from './target.js'

const { bold, cyan, green } = chalk

/**
 * @typedef {import('../../core/remote.js').RemoteInfo} RemoteInfo
 */

/**
 * @param {Object} options
 * @param {string | undefined} options.id - pull request number, defaults to the current branch
 * @param {string | undefined} options.branch
 */
export async function approveAction (options) {
  const { remoteInfo, pullRequestId, branch } = await resolveTarget(options)

  if (remoteInfo.provider === 'github') {
    const result = await $(['gh', 'pr', 'review', String(pullRequestId ?? branch), '--approve'], {
      stdio: 'inherit',
      loading: false,
      disableLog: true,
      reject: false,
      returnProperty: 'all'
    })
    if (!result.success) process.exitCode = 1
    return
  }

  const id = pullRequestId
    ? await assertInRepository(remoteInfo, pullRequestId)
    : await findPullRequestId(remoteInfo, String(branch))

  const vote = await approvePullRequest(remoteInfo, id)

  console.log(`${green('✓')} approved ${bold(`#${id}`)}${vote?.displayName ? ` as ${vote.displayName}` : ''}`)
  console.log(`  ${cyan(pullRequestUrl(remoteInfo, id))}`)
}

/**
 * @param {RemoteInfo} remoteInfo
 * @param {string} branch
 * @returns {Promise<number>}
 */
async function findPullRequestId (remoteInfo, branch) {
  const pullRequests = await listPullRequests(remoteInfo, { fields: ['pullRequestId', 'title'], status: 'active', sourceBranch: branch })

  if (pullRequests.length > 1) {
    for (const pullRequest of pullRequests) {
      info(`  #${pullRequest.pullRequestId} ${pullRequest.title}`)
    }
    throw new UserError(`branch '${branch}' has more than one active pull request, inform the number`)
  }

  if (!pullRequests.length) {
    throw new UserError(`no active pull request found for branch '${branch}' in ${remoteInfo.project}/${remoteInfo.repository}`)
  }

  return pullRequests[0].pullRequestId
}

/**
 * Azure ids are unique per organization, not per repository, so a typo could approve a pull
 * request of another repository.
 *
 * @param {RemoteInfo} remoteInfo
 * @param {number} pullRequestId
 * @returns {Promise<number>}
 */
async function assertInRepository (remoteInfo, pullRequestId) {
  const { repository } = await showPullRequest(remoteInfo, pullRequestId, ['repository'])

  // repository names are only unique within a project
  if (!isSameRepository(repository?.name, remoteInfo.repository) || !isSameRepository(repository?.project?.name, remoteInfo.project)) {
    throw new UserError(`pull request #${pullRequestId} belongs to ${repository?.project?.name}/${repository?.name}, not to ${remoteInfo.project}/${remoteInfo.repository}`)
  }

  return pullRequestId
}
