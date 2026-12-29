// @ts-check

import { UserError } from './errors.js'
import { run } from './exec.js'

/**
 * @typedef {Object} RemoteInfo
 * @property {'github' | 'azure'} provider
 * @property {string} owner - repository owner on GitHub, organization on Azure DevOps
 * @property {string} repository
 * @property {string} [project] - Azure DevOps only
 * @property {string} [organizationUrl] - Azure DevOps only
 */

// git@ssh.dev.azure.com:v3/{org}/{project}/{repo}
// ssh://git@ssh.dev.azure.com:22/v3/{org}/{project}/{repo}
// {org}@vs-ssh.visualstudio.com:v3/{org}/{project}/{repo}
const AZURE_SSH_PATTERN =
  /(?:ssh:\/\/)?(?:[^@/]+@)?(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)(?::\d+)?[:/]v3\/([^/]+)\/([^/]+)\/(.+?)(?:\.git)?\/?$/

// https://{org}@dev.azure.com/{org}/{project}/_git/{repo}
const AZURE_HTTPS_PATTERN = /https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/(.+)\/_git\/(.+?)(?:\.git)?\/?$/

// https://{org}.visualstudio.com/[DefaultCollection/]{project}/_git/{repo}
const AZURE_VISUAL_STUDIO_PATTERN =
  /https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?(.+)\/_git\/(.+?)(?:\.git)?\/?$/

// git@github.com:{owner}/{repo}.git and https://github.com/{owner}/{repo}.git
const GITHUB_PATTERN = /github\.com[:/]([^/]+)\/(.+?)(?:\.git)?\/?$/

/**
 * @param {string} url
 * @returns {RemoteInfo | null}
 */
export function parseRemoteUrl(url) {
  const azureMatch =
    url.match(AZURE_SSH_PATTERN) || url.match(AZURE_HTTPS_PATTERN) || url.match(AZURE_VISUAL_STUDIO_PATTERN)

  if (azureMatch) {
    const [, organization, project, repository] = azureMatch

    return {
      provider: 'azure',
      owner: decode(organization),
      project: decode(project),
      repository: decode(repository),
      organizationUrl: `https://dev.azure.com/${organization}`
    }
  }

  const githubMatch = url.match(GITHUB_PATTERN)

  if (githubMatch) {
    const [, owner, repository] = githubMatch

    return {
      provider: 'github',
      owner: decode(owner),
      repository: decode(repository)
    }
  }

  return null
}

/**
 * @returns {Promise<RemoteInfo | null>} null outside a repository or on an unknown forge
 */
export async function getRemoteInfo() {
  return parseRemoteUrl((await run(['git', 'remote', 'get-url', 'origin'], { log: 'none' })).stdout)
}

/** @returns {Promise<RemoteInfo>} */
export async function requireRemoteInfo() {
  const remoteInfo = await getRemoteInfo()
  if (!remoteInfo)
    throw new UserError('Could not identify the forge of remote "origin", expected a GitHub or Azure DevOps url')
  return remoteInfo
}

/** @returns {Promise<RemoteInfo>} */
export async function requireGithubRemote() {
  const remoteInfo = await getRemoteInfo()
  if (remoteInfo?.provider !== 'github') throw new UserError('Could not go on, origin is not a GitHub repository')
  return remoteInfo
}

/** @param {string} value */
function decode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
