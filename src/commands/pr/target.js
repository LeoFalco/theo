// @ts-check

import { UserError } from '../../core/errors.js'
import { currentBranch } from '../../core/git.js'
import { requireRemoteInfo } from '../../core/remote.js'

/**
 * What `pr view` and `pr approve` act on: a pull request number, or else a branch (`--branch`
 * or the current one).
 *
 * @param {{ id?: string, branch?: string }} options
 * @returns {Promise<{ remoteInfo: import('../../core/remote.js').RemoteInfo, pullRequestId: number | null, branch: string | null }>}
 */
export async function resolveTarget (options) {
  const remoteInfo = await requireRemoteInfo()

  if (options.id == null) {
    return { remoteInfo, pullRequestId: null, branch: await resolveBranch(options.branch) }
  }

  if (options.branch) throw new UserError('use either the pull request number or --branch, not both')

  const pullRequestId = parsePullRequestId(options.id)
  if (!pullRequestId) throw new UserError(`invalid pull request number: ${options.id}`)

  return { remoteInfo, pullRequestId, branch: null }
}

/** @param {string | undefined} branch */
async function resolveBranch (branch) {
  branch = branch || await currentBranch()
  if (!branch || branch === 'HEAD') {
    throw new UserError('could not resolve the current branch, inform the pull request number or use --branch')
  }
  return branch
}

/**
 * @param {string | number | undefined} value
 * @returns {number | null}
 */
export function parsePullRequestId (value) {
  const text = String(value ?? '').trim().replace(/^#/, '')

  if (!/^\d+$/.test(text)) return null

  const id = Number(text)

  return id > 0 ? id : null
}
