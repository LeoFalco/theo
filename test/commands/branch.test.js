// @ts-check

import { test } from 'bun:test'
import assert from 'node:assert'
import { alignColumns, formatAge, parseBranches, pickLatestPulls } from '../../src/commands/branch/index.js'

test('parseBranches lê HEAD, upstream track e worktree', () => {
  const line = (/** @type {string[]} */ fields) => fields.join('\x1f')
  const output = [
    line(['*', 'feat/x', 'feat: x', 'Ana', '1700000000', 'origin/feat/x', 'ahead 2, behind 1', '/repo']),
    line([' ', 'velha', 'wip', 'Bia', '1600000000', 'origin/velha', 'gone', '']),
    line([' ', 'local', 'wip', 'Bia', '1600000000', '', '', '/repo-wt'])
  ].join('\n')

  const [current, gone, local] = parseBranches(output)
  assert.deepStrictEqual(current, { current: true, name: 'feat/x', subject: 'feat: x', author: 'Ana', date: 1700000000000, upstream: 'origin/feat/x', ahead: 2, behind: 1, gone: false, worktree: '/repo' })
  assert.strictEqual(gone.gone, true)
  assert.strictEqual(local.upstream, '')
  assert.strictEqual(local.worktree, '/repo-wt')
})

test('formatAge usa minutos, horas e dias', () => {
  const now = 10 * 24 * 3600 * 1000
  assert.strictEqual(formatAge(now - 5 * 60000, now), '5m')
  assert.strictEqual(formatAge(now - 3 * 3600000, now), '3h')
  assert.strictEqual(formatAge(now - 2 * 86400000, now), '2d')
})

test('pickLatestPulls fica com o PR de maior número de cada branch', () => {
  const pulls = pickLatestPulls([
    { branch: 'a', number: 1, state: 'merged', url: 'u1' },
    { branch: 'a', number: 5, state: 'open', url: 'u5' },
    { branch: 'b', number: 3, state: 'closed', url: 'u3' }
  ])
  assert.strictEqual(pulls.get('a')?.number, 5)
  assert.strictEqual(pulls.get('b')?.state, 'closed')
})

test('alignColumns alinha pela largura visível, ignorando cores', () => {
  assert.deepStrictEqual(alignColumns([['a', '\x1b[32mok\x1b[39m', 'x'], ['ccc', 'd', 'y']]), [
    'a    \x1b[32mok\x1b[39m  x',
    'ccc  d   y'
  ])
})
