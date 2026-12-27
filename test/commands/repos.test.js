// @ts-check

import { test } from 'bun:test'
import assert from 'node:assert'
import { stripVTControlCharacters } from 'node:util'
import { formatDelta, sumTotals } from '../../src/commands/repos/index.js'

test('sumTotals soma counts por severidade ignorando linhas sem dados', () => {
  assert.deepEqual(
    sumTotals([
      { counts: { total: 3, critical: 1, high: 2, medium: 0, low: 0 } },
      { counts: { total: 2, critical: 0, high: 1, medium: 1, low: 0 } },
      { counts: null }
    ]),
    { total: 5, critical: 1, high: 3, medium: 1, low: 0 }
  )
})

test('formatDelta mostra só o que mudou desde o último snapshot', () => {
  assert.equal(formatDelta(5, undefined), '')
  assert.equal(formatDelta(5, 5), '')
  assert.equal(stripVTControlCharacters(formatDelta(8, 5)), ' (+3)')
  assert.equal(stripVTControlCharacters(formatDelta(2, 5)), ' (-3)')
})
