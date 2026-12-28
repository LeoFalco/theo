// @ts-check

import assert from 'node:assert'
import { stripVTControlCharacters } from 'node:util'
import { afterEach, beforeEach, mock, setSystemTime, spyOn, test } from 'bun:test'
import { action as merged } from '../../src/commands/merged/index.js'
import { TEAMS } from '../../src/core/constants.js'
import { fakeSearch } from '../helpers/github.js'
import { fakeSpawn } from '../helpers/spawn.js'

/** @type {string[]} */
let output

beforeEach(() => {
  output = []
  spyOn(console, 'log').mockImplementation((...args) => {
    output.push(stripVTControlCharacters(args.join(' ')))
  })
})
afterEach(() => {
  mock.restore()
  setSystemTime()
  process.exitCode = 0
})

const leo = { displayName: 'Leo Falco', uniqueName: 'LEO@contoso.com' }
const maria = { displayName: 'Maria', uniqueName: 'm@contoso.com' }
const joao = { displayName: 'Joao', uniqueName: 'joao@contoso.com' }

/**
 * @param {Array<{ closedDate: string, createdBy?: typeof leo }>} pullRequests - numbered from 1
 * @param {Array<{ uniqueName?: string, displayName?: string }>} [members]
 */
function fakeAzure(pullRequests, members = []) {
  return fakeSpawn(command => {
    if (command.includes('show')) return '"repo-id"'
    if (command.includes('get-url')) return 'git@ssh.dev.azure.com:v3/contoso/Projetos/MyRepo'
    if (command.includes('list-member')) return JSON.stringify(members)
    if (command.includes('team')) return '[{"name":"Outro"},{"name":"Time"}]'
    return JSON.stringify(
      pullRequests.map((pull, index) => ({ pullRequestId: index + 1, title: 't', createdBy: leo, ...pull }))
    )
  })
}

const listed = () => [...output.join('\n').matchAll(/pullrequest\/(\d+)/g)].map(match => Number(match[1]))

test('lists what was merged on the Sao Paulo days of the range, oldest first', async () => {
  fakeAzure([
    { closedDate: '2026-03-12T03:00:00Z' },
    { closedDate: '2026-03-12T02:59:00Z' },
    { closedDate: '2026-03-10T03:00:00Z' },
    { closedDate: '2026-03-10T02:59:00Z' }
  ])

  await merged({ team: 'time', from: '2026-03-10', to: '2026-03-11' })

  assert.deepEqual(listed(), [3, 2])
  assert.match(output.join('\n'), /2026-03-10 00:00/)
  assert.match(output.join('\n'), /2026-03-11 23:59/)
})

test('on Azure only what the repository closed since the first day is fetched', async () => {
  const { calls } = fakeAzure([])
  await merged({ team: 'time', from: '2026-03-10', to: '2026-03-11' })

  const search = calls.find(command => command.includes('invoke')) ?? []
  assert.ok(search.includes('searchCriteria.repositoryId=repo-id'))
  assert.ok(search.includes('searchCriteria.minTime=2026-03-10T00:00:00Z'))
})

test('today and yesterday are days of Sao Paulo', async () => {
  // 22:30 of january 1st in Sao Paulo, already january 2nd in UTC
  setSystemTime(new Date('2026-01-02T01:30:00Z'))
  fakeAzure([
    { closedDate: '2026-01-01T12:00:00Z' },
    { closedDate: '2025-12-31T12:00:00Z' },
    { closedDate: '2025-12-30T12:00:00Z' }
  ])

  await merged({ team: 'time', from: 'Yesterday', to: 'today' })

  assert.deepEqual(listed(), [2, 1])
})

test('the members of a team match by e-mail or name, and a team without members lets everyone in', async () => {
  const pulls = [leo, maria, joao].map((createdBy, index) => ({ closedDate: `2026-03-10T1${index}:00:00Z`, createdBy }))
  const range = { team: 'time', from: '2026-03-10', to: '2026-03-10' }

  fakeAzure(pulls, [{ uniqueName: 'leo@contoso.com' }, { displayName: 'maria' }])
  await merged(range)
  assert.deepEqual(listed(), [1, 2])

  output = []
  fakeAzure(pulls)
  await merged(range)
  assert.deepEqual(listed(), [1, 2, 3])
})

test('on GitHub the search goes one UTC day further, where the last evening of Sao Paulo ends, and the deploys are followed', async () => {
  const pull = (/** @type {string} */ url, /** @type {string} */ mergedAt) => ({
    url,
    title: 't',
    mergedAt,
    baseRefName: 'main',
    repository: { name: 'r' },
    author: null
  })
  const search = await fakeSearch([pull('next-day', '2026-04-01T03:00:00Z'), pull('evening', '2026-04-01T01:00:00Z')])
  // the version bump after a deploy also starts a run, which is not the deploy of the merge
  const run = { status: 'completed', conclusion: 'success', html_url: 'deploy-run' }
  const bump = {
    status: 'in_progress',
    conclusion: null,
    html_url: 'bump-run',
    head_commit: { committer: { email: 'fieldney@contoso.com' } }
  }
  spyOn(globalThis, 'fetch').mockImplementation(
    /** @type {any} */ (
      (/** @type {string} */ url) =>
        Promise.resolve(
          url.includes('/orgs/')
            ? Response.json({ message: 'Not Found' }, { status: 404 })
            : Response.json({ total_count: 2, workflow_runs: [bump, run] })
        )
    )
  )
  // the forge knows no team: the local list is used
  fakeSpawn(command => (command.includes('get-url') ? 'git@github.com:contoso/r.git' : { exitCode: 1 }))
  spyOn(console, 'warn').mockImplementation(() => {})

  await merged({ team: 'FSM Projetos', from: '2026-03-31', to: '2026-03-31' })

  const queries = search.mock.calls.map(call => String(/** @type {any} */ (call[1]).searchQuery))
  assert.ok(queries.every(query => query.includes('org:contoso') && query.includes('merged:2026-03-31..2026-04-01')))
  for (const member of TEAMS['FSM Projetos'])
    assert.ok(
      queries.some(query => query.includes(`author:${member}`)),
      member
    )
  assert.match(output.join('\n'), /completed success evening deploy-run/)
  assert.doesNotMatch(output.join('\n'), /next-day/)
  assert.equal(process.exitCode || 0, 0)

  run.conclusion = 'failure'
  await merged({ team: 'FSM Projetos', from: '2026-03-31', to: '2026-03-31' })
  assert.equal(process.exitCode, 1, 'a deploy failed')
})

test('the deploys of all repositories are queried at the same time', async () => {
  const pulls = ['a', 'b', 'c'].map(name => ({
    url: `pull-${name}`,
    title: 't',
    mergedAt: '2026-03-31T12:00:00Z',
    baseRefName: 'main',
    repository: { name },
    author: null
  }))
  await fakeSearch(pulls)
  let pending = 0
  let peak = 0
  spyOn(globalThis, 'fetch').mockImplementation(
    /** @type {any} */ (
      async (/** @type {string} */ url) => {
        if (url.includes('/orgs/')) return Response.json({ message: 'Not Found' }, { status: 404 })
        peak = Math.max(peak, ++pending)
        await Bun.sleep(50)
        pending--
        return Response.json({ workflow_runs: [{ status: 'completed', conclusion: 'success', html_url: 'run' }] })
      }
    )
  )
  fakeSpawn(command => (command.includes('get-url') ? 'git@github.com:contoso/r.git' : { exitCode: 1 }))
  spyOn(console, 'warn').mockImplementation(() => {})

  await merged({ team: 'FSM Projetos', from: '2026-03-31', to: '2026-03-31' })

  assert.equal(peak, 3)
  assert.deepEqual(output.join('\n').match(/pull-[abc] run/g), ['pull-a run', 'pull-b run', 'pull-c run'])
})
