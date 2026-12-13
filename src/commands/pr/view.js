// @ts-check

import chalk from 'chalk'
import { format } from 'date-fns/format'
import open from 'open'
import { $ } from '../../core/exec.js'
import { info, warn } from '../../core/patch-console-log.js'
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
    await viewGithubPullRequest({ target: String(pullRequestId ?? branch), options })
  } else if (pullRequestId) {
    await viewAzurePullRequestById({ remoteInfo, pullRequestId, options })
  } else {
    await viewAzurePullRequest({ remoteInfo, branch: String(branch), options })
  }
}

/**
 * Delegates to the GitHub CLI, which already knows how to render a pull request and accepts
 * either a branch name or a pull request number as its target.
 */
async function viewGithubPullRequest ({ target, options }) {
  const commandParts = ['gh', 'pr', 'view', target]

  if (options.web) commandParts.push('--web')
  if (options.json) commandParts.push('--json', GITHUB_JSON_FIELDS)

  const result = await $(commandParts, {
    stdio: 'inherit',
    loading: false,
    disableLog: true,
    reject: false,
    returnProperty: 'all'
  })

  if (!result.success) process.exitCode = 1
}

async function viewAzurePullRequestById ({ remoteInfo, pullRequestId, options }) {
  const pullRequest = await showPullRequest(remoteInfo, pullRequestId, AZURE_FIELDS)

  if (!pullRequest?.pullRequestId) {
    warn(`pull request #${pullRequestId} not found in ${remoteInfo.owner}`)
    process.exitCode = 1
    return
  }

  if (options.json) {
    console.log(JSON.stringify(pullRequest, null, 2))
    return
  }

  // pull request ids are unique across the organization, so the id may belong to another
  // repository — the url has to follow the payload, not the current remote
  const repositoryInfo = resolveRepositoryInfo({ remoteInfo, pullRequest })

  if (options.web) {
    const url = pullRequestUrl(repositoryInfo, pullRequestId)
    info(`opening ${url}`)
    await open(url)
    return
  }

  printAzurePullRequest({ pullRequest, remoteInfo: repositoryInfo })
}

function resolveRepositoryInfo ({ remoteInfo, pullRequest }) {
  const repository = pullRequest.repository

  if (!repository?.name) return remoteInfo

  return {
    ...remoteInfo,
    repository: repository.name,
    project: repository.project?.name || remoteInfo.project
  }
}

async function viewAzurePullRequest ({ remoteInfo, branch, options }) {
  const pullRequests = await listPullRequests(remoteInfo, { fields: AZURE_FIELDS, status: options.status, sourceBranch: branch })

  if (!pullRequests.length) {
    warn(`no pull request found for branch '${branch}' in ${remoteInfo.project}/${remoteInfo.repository}`)
    process.exitCode = 1
    return
  }

  pullRequests.sort((left, right) => {
    return statusRank(left) - statusRank(right) || right.pullRequestId - left.pullRequestId
  })

  if (options.json) {
    console.log(JSON.stringify(pullRequests, null, 2))
    return
  }

  if (options.web) {
    const url = pullRequestUrl(remoteInfo, pullRequests[0].pullRequestId)
    info(`opening ${url}`)
    await open(url)
    return
  }

  for (const pullRequest of pullRequests) {
    printAzurePullRequest({ pullRequest, remoteInfo })
  }
}

function printAzurePullRequest ({ pullRequest, remoteInfo }) {
  const status = AZURE_STATUS_LABELS[pullRequest.status] || pullRequest.status
  const draft = pullRequest.isDraft ? yellow(' draft') : ''

  console.log('')
  console.log(`${bold(`#${pullRequest.pullRequestId}`)} ${status}${draft} ${bold(pullRequest.title)}`)

  printField('branch', `${shortRefName(pullRequest.sourceRefName)} -> ${shortRefName(pullRequest.targetRefName)}`)
  printField('author', pullRequest.createdBy?.displayName)
  printField('created', formatDate(pullRequest.creationDate))
  printField('merge', pullRequest.mergeFailureMessage || pullRequest.mergeStatus)
  printField('auto complete', pullRequest.autoCompleteSetBy?.displayName
    ? `set by ${pullRequest.autoCompleteSetBy.displayName}`
    : dim('off'))
  printField('reviewers', formatReviewers(pullRequest.reviewers))
  printField('url', cyan(pullRequestUrl(remoteInfo, pullRequest.pullRequestId)))
}

function printField (label, value) {
  if (!value) return
  console.log(`  ${dim(label.padEnd(14))}${value}`)
}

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

function statusRank (pullRequest) {
  return pullRequest.status === 'active' ? 0 : 1
}

function formatDate (value) {
  if (!value) return null

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) return null

  return format(date, 'dd/MM/yyyy HH:mm')
}
