// @ts-check

import { run } from '../../core/exec.js'
import { GIT_CONCURRENCY, listRefs, listRemoteBranches } from '../../core/git.js'
import { mapWithConcurrency } from '../../utils/concurrency.js'

/**
 * @typedef {Object} LocalBranch
 * @property {string} name
 * @property {boolean} gone - o upstream foi deletado no remote
 * @property {boolean} behind - origin/<nome> tem commits que a branch local não tem
 * @property {string} remoteSha - commit de origin/<nome>, vazio se não existe
 * @property {string} author - e-mail do autor do último commit
 */

/** @returns {Promise<LocalBranch[]>} */
export async function listLocalBranches() {
  const rows = await listRefs('refs/heads', ['refname:lstrip=2', 'upstream:track', 'authoremail:trim'])
  const remoteBranches = await listRemoteBranches()

  return mapWithConcurrency(rows, GIT_CONCURRENCY, async ([name, track, author]) => {
    const remoteSha = remoteBranches.get(name) ?? ''
    return {
      name,
      gone: track.includes('gone'),
      remoteSha,
      behind: remoteSha !== '' && (await isBehind(name, remoteSha)),
      author
    }
  })
}

/**
 * Compara com origin/<nome>, para onde o push vai, e não com o upstream: ele pode ser outro ou nem existir.
 * @param {string} name
 * @param {string} remoteSha
 */
async function isBehind(name, remoteSha) {
  const missing = await run(['git', 'rev-list', '--count', `refs/heads/${name}..${remoteSha}`], { log: 'none' })
  // Se o git falhar, a branch conta como atrás: é o lado que não apaga nada.
  return !missing.success || Number(missing.stdout) > 0
}
