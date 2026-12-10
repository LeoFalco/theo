// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { isMergedBetween } from '../../src/modules/merged-data.js'

test('isMergedBetween counts a pull by its Sao Paulo day, not its UTC day', () => {
  const pull = { mergedAt: '2026-03-11T01:00:00Z' }

  assert.strictEqual(isMergedBetween(pull, '2026-03-10', '2026-03-10'), true)
  assert.strictEqual(isMergedBetween(pull, '2026-03-11', '2026-03-11'), false)
})
