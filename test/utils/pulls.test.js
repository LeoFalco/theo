// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { teamFilter, truncate } from '../../src/utils/pulls.js'

test('teamFilter matches on login or display name ignoring case', () => {
  const isMember = teamFilter(['leo@contoso.com', 'maria'])

  assert.equal(isMember({ login: 'LEO@contoso.com', name: 'Leo Falco' }), true)
  assert.equal(isMember({ login: 'maria@contoso.com', name: 'Maria' }), true)
  assert.equal(isMember({ name: 'leo@contoso.com' }), true)
  assert.equal(isMember({ login: 'joao@contoso.com', name: 'Joao' }), false)
})

test('teamFilter matches everyone when the team has no member', () => {
  assert.equal(teamFilter([])({ login: 'joao@contoso.com' }), true)
})

test('should truncate long titles keeping the limit', () => {
  assert.equal(truncate('short title', 20), 'short title')
  assert.equal(truncate('a'.repeat(30), 10), 'aaaaaaa...')
  assert.equal(truncate(undefined, 10), '')
})
