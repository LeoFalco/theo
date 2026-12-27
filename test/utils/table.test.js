// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { truncate } from '../../src/utils/table.js'

test('should truncate long titles keeping the limit', () => {
  assert.equal(truncate('short title', 'short title'.length), 'short title')
  assert.equal(truncate('a'.repeat(30), 10), 'aaaaaaa...')
})
