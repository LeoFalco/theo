// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { pendingCommits } from '../../src/commands/homolog/index.js'

test('should keep only the commits not yet applied, in order', () => {
  assert.deepEqual(pendingCommits('- aaa\n+ bbb\n- ccc\n+ ddd'), ['bbb', 'ddd'])
})

test('should return nothing when every commit is already applied', () => {
  assert.deepEqual(pendingCommits('- aaa'), [])
  assert.deepEqual(pendingCommits(''), [])
})
