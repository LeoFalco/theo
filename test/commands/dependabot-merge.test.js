import { test } from 'bun:test'
import assert from 'node:assert'
import { getOctokit } from '../../src/core/octokit.js'
import { assessRisk, getCiStatus, isGitHubAction, isManifestFile, mergePr, parseVersionBump } from '../../src/commands/dependabot/merge.js'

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

test('parseVersionBump trata versão em data como minor, mesmo com metadado semver-major', () => {
  const message = 'updated-dependencies:\n- dependency-name: certifi\n  update-type: version-update:semver-major'
  assert.strictEqual(parseVersionBump('chore(deps): bump certifi from 2025.1.31 to 2026.10.18 in /server', message), 'minor')
  assert.strictEqual(parseVersionBump('Bump starlette from 0.46.1 to 1.3.1', ''), 'major')
})

test('isManifestFile reconhece os arquivos de projeto Python com uv', () => {
  assert.strictEqual(isManifestFile('whatsapp-mcp-server/uv.lock'), true)
  assert.strictEqual(isManifestFile('whatsapp-mcp-server/pyproject.toml'), true)
  assert.strictEqual(isManifestFile('src/index.js'), false)
})

test('mergePr fixa o sha cujo CI foi lido', async () => {
  process.env.GH_TOKEN ||= 'test'
  const { hook } = getOctokit()
  let sent
  const capture = (_request, options) => {
    sent = options
    return { data: {} }
  }
  hook.wrap('request', capture)
  try {
    await mergePr('org', 'repo', 7, 'abc123')
    assert.strictEqual(sent.sha, 'abc123')
  } finally {
    hook.remove('request', capture)
  }
})

const metadata = deps => 'updated-dependencies:\n' + deps.map(([name, type]) =>
  `- dependency-name: ${name}\n  dependency-version: 0.2.0\n  dependency-type: ${type}\n  update-type: version-update:semver-minor\n`).join('')

test('assessRisk não trata como dev uma dependência de produção cujo nome contém um padrão de dev', () => {
  const pr = { title: 'Bump langchain from 0.1.0 to 0.2.0', labels: [] }
  const { risk } = assessRisk(pr, 'passing', true, metadata([['langchain', 'direct:production']]))
  assert.notStrictEqual(risk, 'low')
})

test('assessRisk dá risco baixo a minor de dependência de desenvolvimento com CI verde', () => {
  const pr = { title: 'Bump eslint from 9.0.0 to 9.1.0', labels: [] }
  const { risk } = assessRisk(pr, 'passing', true, metadata([['eslint', 'direct:development']]))
  assert.strictEqual(risk, 'low')
})

test('assessRisk não trata como dev um PR agrupado que mistura desenvolvimento e produção', () => {
  const pr = { title: 'Bump the npm group with 2 updates', labels: [] }
  const message = metadata([['eslint', 'direct:development'], ['langchain', 'direct:production']])
  const { risk } = assessRisk(pr, 'passing', true, message)
  assert.notStrictEqual(risk, 'low')
})
