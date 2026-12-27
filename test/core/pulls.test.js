// @ts-check

import assert from 'node:assert'
import { afterEach, setSystemTime, test } from 'bun:test'
import { ageInDays } from '../../src/core/pulls.js'

afterEach(() => {
  setSystemTime()
})

test('ageInDays counts whole days, a fresh pull request being one day old', () => {
  setSystemTime(new Date('2026-08-28T12:00:00Z'))

  assert.equal(ageInDays('2026-08-25T12:00:00Z'), 3)
  assert.equal(ageInDays('2026-08-28T11:00:00Z'), 1)
})
