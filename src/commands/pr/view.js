// @ts-check

import chalk from 'chalk'
import { format } from 'date-fns/format'
import open from 'open'
import { run } from '../../core/exec.js'
import { info, warn } from '../../core/log.js'
import { listPullRequests, pullRequestUrl, shortRefName, showPullRequest } from '../../core/azure.js'
import { resolveTarget } from './target.js'

const { bold, cyan, dim, green, red, yellow } = chalk

const GITHUB_JSON_FIELDS = 'number,title,state,isDraft,author,headRefName,baseRefName,mergeable,reviewDecision,url'

const AZURE_FIELDS = [
  'pullRequestId',
  'title',
  'status',
  'isDraft',
  'creationDate',
  'sourceRefName',
  'targetRefName',
  'createdBy',
  'mergeStatus',
  'mergeFailureMessage',
  'autoCompleteSetBy',
  'reviewers',
  'repository'
]

const AZURE_VOTE_LABELS = {
  '10': green('approved'),
  '5': green('approved with suggestions'),
  '0': dim('no vote'),
  '-5': yellow('waiting for author'),
  '-10': red('rejected')
}

const AZURE_STATUS_LABELS = {
  active: green('active'),
  completed: cyan('completed'),
  abandoned: dim('abandoned')
}

/**
 * @typedef {import('../../core/remote.js').RemoteInfo} RemoteInfo
 * @typedef {import('../../core/azure.js').AzurePullRequest} AzurePullRequest
 */

/**
 * @param {Object} options
 * @param {string | undefined} options.id - pull request number, defaults to the current branch
 * @param {string | undefined} options.branch
 * @param {boolean | undefined} options.web
 * @param {boolean | undefined} options.json
 * @param {string} options.status
 */
export async function viewAction (options) {
  const { remoteInfo, pullRequestId, branch } = await resolveTarget(options)

  if (remoteInfo.provider === 'github') {
    await viewGithubPullRequest(String(pullRequestId ?? branch), options)
    return
  }

  const pullRequests = pullRequestId
    ? [await showPullRequest(remoteInfo, pullRequestId, AZURE_FIELDS)]
    : await listBranchPullRequests(remoteInfo, String(branch), options.status)

  if (!pullRequests.length) {
    warn(`no pull request found for branch '${branch}' in ${remoteInfo.project}/${remoteInfo.repository}`)
    process.exitCode = 1
    return
  }

  if (options.json) {
    console.log(JSON.stringify(pullRequestId ? pullRequests[0] : pullRequests, null, 2))
    return
  }

  if (options.web) {
    const url = azureUrl(remoteInfo, pullRequests[0])
    info(`opening ${url}`)
    await open(url)
    return
  }

  for (const pullRequest of pullRequests) {
    printAzurePullRequest(pullRequest, azureUrl(remoteInfo, pullRequest))
  }
}

/**
 * Delegates to the GitHub CLI, which already knows how to render a pull request and accepts
 * either a branch name or a pull request number as its target.
 * @param {string} target
 * @param {{ web?: boolean, json?: boolean }} options
 */
async function viewGithubPullRequest (target, options) {
  const { success } = await run([
    'gh',
    'pr',
    'view',
    target,
    ...(options.web ? ['--web'] : []),
    ...(options.json ? ['--json', GITHUB_JSON_FIELDS] : [])
  ], { stdio: 'inherit', log: 'none' })

  if (!success) process.exitCode = 1
}

/**
 * Active ones first, then the most recent.
 * @param {RemoteInfo} remoteInfo
 * @param {string} branch
 * @param {string} status
 */
async function listBranchPullRequests (remoteInfo, branch, status) {
  const pullRequests = await listPullRequests(remoteInfo, { fields: AZURE_FIELDS, status, sourceBranch: branch })

  return pullRequests.sort((left, right) => {
    return Number(right.status === 'active') - Number(left.status === 'active') || right.pullRequestId - left.pullRequestId
  })
}

/**
 * Ids are unique across the organization, so a pull request found by id may belong to another
 * repository: the url follows the payload, not the current remote.
 * @param {RemoteInfo} remoteInfo
 * @param {AzurePullRequest} pullRequest
 */
function azureUrl (remoteInfo, { pullRequestId, repository }) {
  return pullRequestUrl({ ...remoteInfo, repository: repository.name, project: repository.project.name }, pullRequestId)
}

/**
 * @param {AzurePullRequest} pullRequest
 * @param {string} url
 */
function printAzurePullRequest (pullRequest, url) {
  const status = AZURE_STATUS_LABELS[pullRequest.status] || pullRequest.status
  const draft = pullRequest.isDraft ? yellow(' draft') : ''

  console.log('')
  console.log(`${bold(`#${pullRequest.pullRequestId}`)} ${status}${draft} ${bold(pullRequest.title)}`)

  printField('branch', `${shortRefName(pullRequest.sourceRefName)} -> ${shortRefName(pullRequest.targetRefName)}`)
  printField('author', pullRequest.createdBy.displayName)
  printField('created', format(new Date(pullRequest.creationDate), 'dd/MM/yyyy HH:mm'))
  printField('merge', pullRequest.mergeFailureMessage || pullRequest.mergeStatus)
  printField('auto complete', pullRequest.autoCompleteSetBy?.displayName
    ? `set by ${pullRequest.autoCompleteSetBy.displayName}`
    : dim('off'))
  printField('reviewers', formatReviewers(pullRequest.reviewers))
  printField('url', cyan(url))
}

/**
 * @param {string} label
 * @param {string | undefined} value
 */
function printField (label, value) {
  if (!value) return
  console.log(`  ${dim(label.padEnd(14))}${value}`)
}

/** @param {Array<{ displayName: string, vote: number, isRequired?: boolean }> | undefined} reviewers */
function formatReviewers (reviewers) {
  if (!reviewers?.length) return dim('none')

  return reviewers
    .map(reviewer => {
      const vote = AZURE_VOTE_LABELS[String(reviewer.vote)] ?? reviewer.vote
      const required = reviewer.isRequired ? ' *' : ''
      return `${reviewer.displayName}${required} (${vote})`
    })
    .join(', ')
}
