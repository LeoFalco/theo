// @ts-check

import assert from 'node:assert'
import { stripVTControlCharacters } from 'node:util'
import { afterEach, beforeEach, mock, spyOn, test } from 'bun:test'
import { action as opened } from '../../../src/commands/opened/index.js'
import { fakeSpawn } from '../../helpers/spawn.js'

const leo = { displayName: 'Leo', uniqueName: 'leo@contoso.com' }
const outsider = { displayName: 'Outsider', uniqueName: 'out@contoso.com' }
const buildPolicy = (/** @type {string} */ status) => ({ configuration: { type: { displayName: 'Build' } }, status })

const pullRequest = {
  pullRequestId: 42,
  title: 'feat: azure support',
  creationDate: '2026-09-10T12:00:00Z',
  mergeStatus: 'succeeded',
  isDraft: false,
  createdBy: leo,
  reviewers: [{ vote: 10 }]
}

/** @type {string[]} */
let output
beforeEach(() => {
  output = []
  spyOn(console, 'log').mockImplementation((...args) => {
    output.push(stripVTControlCharacters(args.join(' ')))
  })
})
afterEach(() => mock.restore())

/**
 * @param {Array<Record<string, any>>} pullRequests - served in pages, like az does
 * @param {Array<Record<string, any>>} [policies]
 */
async function list(pullRequests, policies = []) {
  output = []
  const spawn = fakeSpawn(command => {
    if (command.includes('get-url')) return 'git@ssh.dev.azure.com:v3/contoso/Projetos/MyRepo'
    if (command.includes('list-member')) return JSON.stringify([leo])
    if (command.includes('team')) return '[{"name":"Time"}]'
    if (command.includes('account')) return '"leo@contoso.com"'
    if (command.includes('policy')) return JSON.stringify(policies)
    const option = (/** @type {string} */ name) => Number(command[command.indexOf(name) + 1])
    return JSON.stringify(pullRequests.slice(option('--skip'), option('--skip') + option('--top')))
  })
  await opened({ team: 'time' })
  return spawn
}

/**
 * The row of the first table, whose marks are: draft, mergeable, checks, review, approved, quality.
 * @param {Record<string, any>} overrides
 * @param {Array<Record<string, any>>} [policies]
 */
async function rowOf(overrides, policies) {
  await list([{ ...pullRequest, ...overrides }], policies)
  const text =
    output
      .join('\n')
      .split('\n')
      .find(line => line.includes('pullrequest/42')) ?? ''
  return { text, marks: text.match(/[✓✕—]/g)?.join('') }
}

test('a pull request ready to publish passes every gate, Azure having no quality one', async () => {
  const { text, marks } = await rowOf({}, [buildPolicy('approved')])

  assert.match(
    text,
    /https:\/\/dev\.azure\.com\/contoso\/Projetos\/_git\/MyRepo\/pullrequest\/42 .*feat: azure support .*Leo /
  )
  assert.equal(marks, '✓✓✓✓✓—')
})

test('drafts and conflicts fail their gates', async () => {
  assert.equal((await rowOf({ isDraft: true })).marks, '✕✓✓✓✓—')
  assert.equal((await rowOf({ mergeStatus: 'conflicts' })).marks, '✓✕✓✓✓—')
})

test('the checks come from the build policies alone, the worst one first', async () => {
  const reviewersPolicy = {
    configuration: { type: { displayName: 'Minimum number of reviewers' } },
    status: 'rejected'
  }

  assert.equal((await rowOf({}, [buildPolicy('approved'), reviewersPolicy])).marks, '✓✓✓✓✓—')
  assert.equal((await rowOf({}, [buildPolicy('queued'), buildPolicy('approved')])).marks, '✓✓✕✓✓—')
  assert.equal((await rowOf({}, [buildPolicy('approved'), buildPolicy('rejected')])).marks, '✓✓✕✓✓—')
  assert.equal((await rowOf({}, [buildPolicy('notApplicable'), reviewersPolicy])).marks, '✓✓✓✓✓—')
})

test('approval and rejection come from the votes of people, not of groups', async () => {
  const votes = async (/** @type {any[]} */ ...reviewers) => (await rowOf({ reviewers })).marks

  assert.equal(await votes({ vote: 5 }), '✓✓✓✓✓—')
  assert.equal(await votes({ vote: 0 }), '✓✓✓✕✓—')
  assert.equal(await votes({ vote: 10 }, { vote: -5 }), '✓✓✓✓✕—')
  assert.equal(await votes({ vote: -10 }), '✓✓✓✕✕—')
  assert.equal(await votes({ vote: 10, isContainer: true }), '✓✓✓✕✓—')
})

test('reads every page and queries the policies only of the pull requests of the team', async () => {
  const outsiders = Array.from({ length: 1000 }, (_, index) => ({
    ...pullRequest,
    pullRequestId: 100 + index,
    createdBy: outsider
  }))
  const { calls } = await list([
    { ...pullRequest, pullRequestId: 1 },
    ...outsiders,
    { ...pullRequest, pullRequestId: 2 }
  ])

  const policyIds = calls
    .filter(command => command.includes('policy'))
    .map(command => command[command.indexOf('--id') + 1])
  const listed = [...output.join('\n').matchAll(/pullrequest\/(\d+)/g)].map(match => match[1])

  assert.deepEqual(policyIds.sort(), ['1', '2'])
  assert.deepEqual([...new Set(listed)].sort(), ['1', '2'])
})

test('the listing passes --query, without it az drops every non-ascii character', async () => {
  const { calls } = await list([pullRequest])
  const listings = calls.filter(command => command.join(' ').startsWith('az repos pr list'))
  assert.ok(listings.length > 0)
  assert.ok(listings.every(command => command.includes('--query')))
})

test('a missing az is reported with how to install it', async () => {
  spyOn(console, 'warn').mockImplementation(() => {})
  fakeSpawn(command => {
    if (command.includes('get-url')) return 'git@ssh.dev.azure.com:v3/contoso/Projetos/MyRepo'
    throw new Error('Executable not found in $PATH: "az"')
  })
  await assert.rejects(opened({ team: 'FSM' }), /install the Azure CLI/)
})
