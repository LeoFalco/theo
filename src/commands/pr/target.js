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
    return { remoteInfo, pullRequestId: null, branch: options.branch || await currentBranch() }
  }

  if (options.branch) throw new UserError('use either the pull request number or --branch, not both')

  const pullRequestId = parsePullRequestId(options.id)
  if (!pullRequestId) throw new UserError(`invalid pull request number: ${options.id}`)

  return { remoteInfo, pullRequestId, branch: null }
}

/**
 * @param {string} value
 * @returns {number | null}
 */
function parsePullRequestId (value) {
  const text = value.trim().replace(/^#/, '')

  if (!/^\d+$/.test(text)) return null

  const id = Number(text)

  return id > 0 ? id : null
}
