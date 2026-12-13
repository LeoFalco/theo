// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { formatAge, formatLabels, matchesAuthor } from '../../../src/commands/pr/list.js'

test('should match the author by a case insensitive term', () => {
  const pullRequest = {
    createdBy: { displayName: 'Leonardo Falco', uniqueName: 'leonardo.falco@talkcomm.com.br' }
  }

  assert.equal(matchesAuthor(pullRequest, 'falco'), true)
  assert.equal(matchesAuthor(pullRequest, 'LEO'), true)
  assert.equal(matchesAuthor(pullRequest, 'talkcomm'), true)
  assert.equal(matchesAuthor(pullRequest, 'maria'), false)
})

test('should match every pull request when no author term is given', () => {
  const pullRequest = { createdBy: { displayName: 'Leonardo Falco' } }

  assert.equal(matchesAuthor(pullRequest, undefined), true)
  assert.equal(matchesAuthor(pullRequest, '  '), true)
})

test('should list only the active labels', () => {
  assert.equal(formatLabels([{ name: 'bug', active: true }, { name: 'old', active: false }, { name: 'urgente' }]), 'bug, urgente')
  assert.equal(formatLabels(undefined), '')
})

test('should format the age in whole days, counting a fresh pull request as one day like `theo opened`', () => {
  const now = new Date('2026-08-28T12:00:00Z')

  assert.equal(formatAge('2026-08-25T12:00:00Z', now), '3d')
  assert.equal(formatAge('2026-08-28T11:00:00Z', now), '1d')
  assert.equal(formatAge(undefined, now), '')
  assert.equal(formatAge('not a date', now), '')
})
