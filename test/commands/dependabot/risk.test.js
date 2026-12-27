// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { assessRisk } from '../../../src/commands/dependabot/risk.js'

/** @param {Array<[name: string, type: string, bump: string]>} dependencies */
const metadata = dependencies =>
  `updated-dependencies:\n${dependencies
    .map(
      ([name, type, bump]) =>
        `- dependency-name: ${name}\n  dependency-type: direct:${type}\n  update-type: version-update:semver-${bump}\n`
    )
    .join('')}`

const risk = (/** @type {Partial<Parameters<typeof assessRisk>[0]>} */ pull) =>
  assessRisk({
    title: 'Bump ora from 9.4.1 to 9.4.2',
    labels: [],
    files: ['package.json'],
    commitMessage: '',
    ci: 'approved',
    ...pull
  }).risk

test('a patch with green CI is low risk', () => {
  assert.equal(risk({}), 'low')
  assert.equal(risk({ files: ['server/uv.lock', 'server/pyproject.toml', '.github/workflows/ci.yml'] }), 'low')
})

test('a patch is not low risk without a green CI or when it touches source code', () => {
  assert.equal(risk({ ci: 'running' }), 'medium')
  assert.equal(risk({ ci: 'none' }), 'medium')
  assert.equal(risk({ ci: 'rejected' }), 'medium')
  assert.equal(risk({ files: ['package.json', 'src/index.js'] }), 'high')
})

test('a major is high risk', () => {
  assert.equal(risk({ title: 'Bump ora from 9.4.1 to 10.0.0' }), 'high')
})

test('a grouped pull request takes its biggest bump, not the first of the text', () => {
  const commitMessage = `Updates \`a\` from 1.0.0 to 1.0.1\n${metadata([
    ['a', 'production', 'patch'],
    ['b', 'production', 'major']
  ])}`
  assert.equal(risk({ title: 'Bump the npm group with 2 updates', commitMessage }), 'high')
})

test('a new year in a calendar version is not a major, even when Dependabot says so', () => {
  const commitMessage = metadata([['certifi', 'production', 'major']])
  assert.equal(risk({ title: 'bump certifi from 2025.1.31 to 2026.10.18 in /server', commitMessage }), 'medium')
})

test('a minor is low risk only for actions, development dependencies and security updates', () => {
  const title = 'Bump langchain from 0.1.0 to 0.2.0'
  const minor = (/** @type {string} */ type) => metadata([['langchain', type, 'minor']])

  assert.equal(risk({ title, commitMessage: minor('production') }), 'medium')
  assert.equal(risk({ title, commitMessage: minor('development') }), 'low')
  assert.equal(risk({ title, labels: ['Security'] }), 'low')
  assert.equal(risk({ title: 'Bump actions/checkout from 4.1 to 4.2' }), 'low')
  assert.equal(risk({ title: 'Bump @aws-sdk/client-ec2 from 3.1 to 3.2' }), 'medium')
  assert.equal(risk({ title, commitMessage: minor('development') + minor('production') }), 'medium')
})
