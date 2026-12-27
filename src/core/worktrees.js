// @ts-check

import { resolve } from 'node:path'
import { $ } from './exec.js'
import { warn } from './log.js'

/**
 * @typedef {{ path: string, branch?: string, isMain: boolean, isCurrent: boolean, locked: boolean, lockReason?: string }} WorkTree
 */

/**
 * The git worktrees of the current repository. Git lists the main one first.
 * @returns {Promise<WorkTree[]>}
 */
export async function listWorkTrees() {
  const [output, topLevel] = await Promise.all([
    $(['git', 'worktree', 'list', '--porcelain'], { log: 'none' }),
    $(['git', 'rev-parse', '--show-toplevel'], { log: 'none' })
  ])

  return output.split('\n\n').map((/** @type {string} */ block, /** @type {number} */ index) => {
    const fields = new Map(
      block.split('\n').map(line => {
        const [key, ...value] = line.split(' ')
        return [key, value.join(' ')]
      })
    )
    const path = String(fields.get('worktree'))
    return {
      path,
      branch: fields.get('branch')?.replace('refs/heads/', ''),
      isMain: index === 0,
      isCurrent: resolve(path) === resolve(topLevel),
      locked: fields.has('locked'),
      lockReason: fields.get('locked') || undefined
    }
  })
}

/**
 * O git recusa remover a worktree principal e a atual. Sem saber qual é a atual, nenhuma é removível.
 * @param {WorkTree[]} workTrees
 */
export function removableWorkTrees(workTrees) {
  if (!workTrees.some(workTree => workTree.isCurrent)) {
    warn('Não foi possível identificar a worktree atual — nenhuma worktree será removida')
    return []
  }
  return workTrees.filter(workTree => !workTree.isMain && !workTree.isCurrent)
}

/** @param {WorkTree} workTree */
export function workTreeLabel({ path, branch }) {
  return branch ? `${path} (${branch})` : path
}
