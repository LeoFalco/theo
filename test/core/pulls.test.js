// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { ageInDays } from '../../src/core/pulls.js'

test('ageInDays counts whole days, a fresh pull request being one day old', () => {
  const now = new Date('2026-08-28T12:00:00Z')

  assert.equal(ageInDays('2026-08-25T12:00:00Z', now), 3)
  assert.equal(ageInDays('2026-08-28T11:00:00Z', now), 1)
})
