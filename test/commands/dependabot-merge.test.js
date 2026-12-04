import { test } from 'bun:test'
import assert from 'node:assert'
import { getCiStatus, isGitHubAction, parseVersionBump } from '../../src/commands/dependabot/merge.js'

const pr = (contexts) => ({ lastCommit: { nodes: [{ commit: { statusCheckRollup: contexts && { contexts: { nodes: contexts } } } }] } })
const run = (conclusion, extra) => ({ __typename: 'CheckRun', name: 'build', conclusion, title: null, summary: null, ...extra })
const status = (state) => ({ __typename: 'StatusContext', context: 'ci/legacy', state, description: 'quebrou' })

test('getCiStatus sem checks é none', () => {
  assert.deepStrictEqual(getCiStatus(pr(null)), { status: 'none', failures: [] })
})

test('getCiStatus com tudo verde, neutro ou pulado é passing', () => {
  assert.strictEqual(getCiStatus(pr([run('SUCCESS'), run('NEUTRAL'), run('SKIPPED'), status('SUCCESS')])).status, 'passing')
})

test('getCiStatus com check em andamento é pending', () => {
  assert.strictEqual(getCiStatus(pr([run('SUCCESS'), run(null)])).status, 'pending')
  assert.strictEqual(getCiStatus(pr([status('PENDING')])).status, 'pending')
})

test('getCiStatus com falha é failing e lista check run e status', () => {
  const result = getCiStatus(pr([run('FAILURE', { title: 'Test', summary: 'linha 1\nlinha 2' }), status('ERROR'), run('SUCCESS')]))
  assert.deepStrictEqual(result, {
    status: 'failing',
    failures: [
      { name: 'build', step: 'Test', message: 'linha 1' },
      { name: 'ci/legacy', step: null, message: 'quebrou' }
    ]
  })
})

test('parseVersionBump usa o maior bump de um PR agrupado, não o primeiro do texto', () => {
  const message = [
    'Bumps the npm group with 2 updates: a and b.',
    'Updates `a` from 1.0.0 to 1.0.1',
    'Updates `b` from 1.0.0 to 2.0.0',
    '---',
    'updated-dependencies:',
    '- dependency-name: a',
    '  update-type: version-update:semver-patch',
    '- dependency-name: b',
    '  update-type: version-update:semver-major'
  ].join('\n')
  assert.strictEqual(parseVersionBump('Bump the npm group with 2 updates', message), 'major')
})

test('parseVersionBump sem metadados lê o título', () => {
  assert.strictEqual(parseVersionBump('Bump ora from 9.4.1 to 10.0.0', ''), 'major')
  assert.strictEqual(parseVersionBump('Bump ora from 9.4.1 to 9.4.2', undefined), 'patch')
})

test('isGitHubAction não confunde pacote npm com escopo com action', () => {
  assert.strictEqual(isGitHubAction('Bump actions/checkout from 4 to 5'), true)
  assert.strictEqual(isGitHubAction('Bump @aws-sdk/client-ec2 from 3.1 to 3.2'), false)
})
