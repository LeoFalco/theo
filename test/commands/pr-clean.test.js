// @ts-check

import { test } from 'bun:test'
import assert from 'node:assert'
import { findMergedBranches } from '../../src/commands/pr-clean/index.js'

test('findMergedBranches usa só o PR mais recente de cada branch, ignora forks e branch com commit depois do merge', () => {
  const pulls = [
    { headRefName: 'reaberta', headRefOid: 'a', state: 'OPEN', url: 'u1', isCrossRepository: false },
    { headRefName: 'reaberta', headRefOid: 'a', state: 'MERGED', url: 'u2', isCrossRepository: false },
    { headRefName: 'feita', headRefOid: 'a', state: 'MERGED', url: 'u3', isCrossRepository: false },
    { headRefName: 'fork', headRefOid: 'a', state: 'MERGED', url: 'u4', isCrossRepository: true },
    { headRefName: 'fechada', headRefOid: 'a', state: 'CLOSED', url: 'u5', isCrossRepository: false },
    { headRefName: 'develop', headRefOid: 'a', state: 'MERGED', url: 'u6', isCrossRepository: false }
  ]
  const branches = ['reaberta', 'feita', 'fork', 'fechada', 'sem-pr', 'develop']
  const remoteShas = new Map(branches.map((branch) => [branch, branch === 'develop' ? 'b' : 'a']))

  const result = findMergedBranches(branches, pulls, remoteShas)

  assert.deepStrictEqual(result, [{ branch: 'feita', url: 'u3' }])
})
