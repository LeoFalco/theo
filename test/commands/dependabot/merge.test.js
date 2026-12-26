// @ts-check

import { test } from 'bun:test'
import assert from 'node:assert'
import { getOctokit } from '../../../src/core/octokit.js'
import { mergePr } from '../../../src/commands/dependabot/merge.js'

test('the merge is pinned to the commit whose CI was read', async () => {
  process.env.GH_TOKEN ||= 'test'
  const { hook } = getOctokit()
  /** @type {any} */
  let sent
  const capture = (/** @type {any} */ _request, /** @type {any} */ options) => {
    sent = options
    return /** @type {any} */ ({ data: {} })
  }
  hook.wrap('request', capture)
  try {
    await mergePr('org', 'repo', 7, 'abc123')
    assert.strictEqual(sent.sha, 'abc123')
  } finally {
    hook.remove('request', capture)
  }
})
