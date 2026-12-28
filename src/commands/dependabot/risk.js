// @ts-check

const MANIFEST_PATTERNS = [
  'go.mod',
  'go.sum',
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'bun.lock',
  'yarn.lock',
  'pnpm-lock.yaml',
  'Gemfile',
  'Gemfile.lock',
  'requirements.txt',
  'poetry.lock',
  'Pipfile',
  'Pipfile.lock',
  'pyproject.toml',
  'uv.lock',
  'setup.py',
  'setup.cfg',
  'composer.json',
  'composer.lock',
  'Cargo.toml',
  'Cargo.lock',
  'build.gradle',
  'pom.xml'
]

/** @param {string} filename */
function isManifestFile(filename) {
  const base = filename.slice(filename.lastIndexOf('/') + 1)
  if (MANIFEST_PATTERNS.includes(base)) return true
  if (filename.startsWith('.github/workflows/')) return true
  if (base.startsWith('Dockerfile')) return true
  return false
}

/** @param {string} text */
function parseVersionBumpFromText(text) {
  const match = text.match(/from\s+v?(\d+)(?:\.(\d+))?(?:\.(\d+))?\s+to\s+v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i)
  if (!match) return 'unknown'

  const [, oldMaj, oldMin, oldPatch, newMaj, newMin, newPatch] = match.map((/** @type {string | undefined} */ v) =>
    v !== undefined ? Number(v) : undefined
  )

  if (oldMaj !== newMaj) return 'major'
  if (oldMin !== newMin) return 'minor'
  if (oldPatch !== newPatch) return 'patch'
  return 'unknown'
}

/** @param {string} text */
function parseVersionBumpFromMetadata(text) {
  const updateTypes = [...text.matchAll(/update-type:\s*version-update:semver-(\w+)/g)].map(m => m[1])

  if (updateTypes.length === 0) return 'unknown'
  if (updateTypes.includes('major')) return 'major'
  if (updateTypes.includes('minor')) return 'minor'
  if (updateTypes.every(t => t === 'patch')) return 'patch'
  return 'unknown'
}

/** @param {string} text */
function isCalVerBump(text) {
  const match = text.match(/from\s+v?(\d{4})\.\d+(?:\.\d+)?\s+to\s+v?(\d{4})\.\d+/i)
  if (!match) return false
  return [match[1], match[2]].every(ano => Number(ano) >= 1990 && Number(ano) <= 2100)
}

/**
 * Os metadados vêm primeiro: num PR agrupado eles listam todos os updates, o texto só o primeiro.
 * @param {string} title
 * @param {string} commitMessage
 */
function parseVersionBump(title, commitMessage) {
  // Versão em data (certifi 2025.1.31 para 2026.10.18): trocar o ano não é quebra, mesmo com o Dependabot dizendo semver-major.
  if (isCalVerBump(title)) return 'minor'
  const fromMetadata = parseVersionBumpFromMetadata(commitMessage)
  if (fromMetadata !== 'unknown') return fromMetadata
  const bump = parseVersionBumpFromText(title)
  if (bump !== 'unknown') return bump
  return parseVersionBumpFromText(commitMessage)
}

/**
 * "Bump @scope/pkg" também tem barra: só o prefixo actions/ identifica uma action
 * @param {string} title
 */
function isGitHubAction(title) {
  return title.includes('actions/')
}

/**
 * Pelo nome da dependência erra: "langchain" contém "chai".
 * @param {string} commitMessage
 */
function isDevelopmentDep(commitMessage) {
  const types = [...commitMessage.matchAll(/dependency-type:\s*(\S+)/g)].map(m => m[1])
  return types.length > 0 && types.every(t => t === 'direct:development')
}

/**
 * @param {Object} pull
 * @param {string} pull.title
 * @param {string[]} pull.labels
 * @param {string[]} pull.files
 * @param {string} pull.commitMessage - of the first commit, where Dependabot writes its metadata
 * @param {import('../../core/pulls.js').CiStatus} pull.ci
 * @returns {{ risk: 'low' | 'medium' | 'high', reason: string }}
 */
export function assessRisk({ title, labels, files, commitMessage, ci }) {
  const bump = parseVersionBump(title, commitMessage)

  if (bump === 'major') return { risk: 'high', reason: `major version bump, ${CI_LABELS[ci]}` }
  if (bump === 'unknown') return { risk: 'medium', reason: 'could not parse version bump' }
  if (ci === 'rejected') return { risk: 'medium', reason: CI_LABELS[ci] }
  if (!files.every(isManifestFile)) return { risk: 'high', reason: 'unexpected files changed' }
  if (ci !== 'approved') return { risk: 'medium', reason: `${bump} bump, ${CI_LABELS[ci]}` }
  if (bump === 'patch') return { risk: 'low', reason: 'patch bump, CI passing' }

  const lowRiskKind = isGitHubAction(title)
    ? 'action'
    : isDevelopmentDep(commitMessage)
      ? 'dev dep'
      : labels.some(label => label.toLowerCase().includes('security')) && 'security'

  return lowRiskKind
    ? { risk: 'low', reason: `minor ${lowRiskKind} bump, CI passing` }
    : { risk: 'medium', reason: 'minor bump, CI passing' }
}

const CI_LABELS = {
  approved: 'CI passing',
  rejected: 'CI failing',
  running: 'CI pending',
  none: 'no CI'
}
