// @ts-check

/**
 * Extracts a pid from a worktree lock reason, e.g. "claude session foo (pid 8968 start ...)".
 * @param {string | undefined} lockReason
 * @returns {number | undefined}
 */
export function extractLockPid(lockReason) {
  const match = /\bpid\s+(\d+)/.exec(lockReason || '')
  return match ? Number(match[1]) : undefined
}

/**
 * Signal 0 is never delivered, it only probes for the process. Works cross-platform.
 * @param {number} pid
 * @returns {boolean}
 */
export function isProcessAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM: the process exists, we just may not signal it
    return /** @type {NodeJS.ErrnoException} */ (err).code === 'EPERM'
  }
}
