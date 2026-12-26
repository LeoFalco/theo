// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { addDays, relativeDay, saoPauloDateTime, saoPauloDay } from '../../../src/commands/merged/date.js'

// 22:30 of january 1st in Sao Paulo, already january 2nd in UTC
const lateEvening = new Date('2026-01-02T01:30:00Z')

test('should compute the day in Sao Paulo, not in UTC', () => {
  assert.equal(saoPauloDay(lateEvening), '2026-01-01')
  assert.equal(saoPauloDay(new Date('2026-01-02T03:00:00Z')), '2026-01-02')
})

test('should resolve today and yesterday in Sao Paulo', () => {
  assert.equal(relativeDay('today', lateEvening), '2026-01-01')
  assert.equal(relativeDay('Yesterday', lateEvening), '2025-12-31')
  assert.equal(relativeDay('2026-01-01', lateEvening), null)
})

test('should format date and time in Sao Paulo', () => {
  assert.equal(saoPauloDateTime(lateEvening), '2026-01-01 22:30')
  assert.equal(saoPauloDateTime(new Date('2026-09-10T12:00:00Z')), '2026-09-10 09:00')
})

test('should add days across a month boundary', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01')
})
