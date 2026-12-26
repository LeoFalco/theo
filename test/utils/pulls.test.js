// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { ageInDays, teamFilter, truncate } from '../../src/utils/pulls.js'

test('teamFilter matches on login or display name ignoring case', () => {
  const isMember = teamFilter(['leo@contoso.com', 'maria'])

  assert.equal(isMember({ author: { login: 'LEO@contoso.com', name: 'Leo Falco' } }), true)
  assert.equal(isMember({ author: { login: 'maria@contoso.com', name: 'Maria' } }), true)
  assert.equal(isMember({ author: { name: 'leo@contoso.com' } }), true)
  assert.equal(isMember({ author: { login: 'joao@contoso.com', name: 'Joao' } }), false)
})

test('teamFilter matches everyone when the team has no member', () => {
  assert.equal(teamFilter([])({ author: { login: 'joao@contoso.com' } }), true)
})

test('should truncate long titles keeping the limit', () => {
  assert.equal(truncate('short title', 20), 'short title')
  assert.equal(truncate('a'.repeat(30), 10), 'aaaaaaa...')
})

test('ageInDays counts whole days, a fresh pull request being one day old', () => {
  const now = new Date('2026-08-28T12:00:00Z')

  assert.equal(ageInDays('2026-08-25T12:00:00Z', now), 3)
  assert.equal(ageInDays('2026-08-28T11:00:00Z', now), 1)
})
