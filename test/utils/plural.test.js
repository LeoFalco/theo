// @ts-check

import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { plural } from '../../src/utils/plural.js'

test('only one is singular', () => {
  assert.equal(plural(0, 'commit'), '0 commits')
  assert.equal(plural(1, 'commit'), '1 commit')
  assert.equal(plural(2, 'branch', 'branches'), '2 branches')
})
