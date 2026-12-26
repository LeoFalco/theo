// @ts-check

import chalk from 'chalk'
import { $, run } from '../../core/exec.js'
import { requireGithubOrg } from '../../core/env.js'
import { mapWithConcurrency } from '../../utils/concurrency.js'
import { table } from '../../utils/table.js'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const ADMIN = 'admin'
// da mais alta para a mais baixa
const MERGE_PERMISSIONS = [ADMIN, 'maintain', 'push']

// severidades do Dependabot, da mais grave para a menos grave
/** @type {Array<{ key: Severity, color: (text: string) => string }>} */
const SEVERITIES = [
  { key: 'critical', color: chalk.magenta },
  { key: 'high', color: chalk.red },
  { key: 'medium', color: chalk.yellow },
  { key: 'low', color: chalk.blue }
]

/**
 * @typedef {'critical' | 'high' | 'medium' | 'low'} Severity
 * @typedef {{ total: number } & Record<Severity, number>} Counts
 * @typedef {{ repo: string, permission: string, counts: Counts | null, failed: boolean }} Row
 */

/**
 * @param {Object} param
 * @param {import('commander').Command} param.program
 */
export function install ({ program }) {
  program
    .command('repos')
    .description('list organization repositories you can merge into')
    .action(action)
}

async function action () {
  const org = requireGithubOrg()
  const mergeableRepos = await fetchMergeableRepos(org)

  if (mergeableRepos.length === 0) {
    console.log(chalk.yellow(`Nenhum repositório da org ${org} com permissão de merge`))
    return
  }

  const rows = await mapWithConcurrency(mergeableRepos, 8, (row) => withVulnerabilities(org, row))
  rows.sort(bySeverityDesc)

  printTable(rows)

  const totals = sumTotals(rows)
  printSummary(totals, await readPreviousTotals())

  if (rows.some((row) => row.failed)) {
    console.log('')
    console.log(chalk.dim('Snapshot nao atualizado: alguma consulta ao Dependabot falhou.'))
    return
  }
  await writePreviousTotals(totals)
}

/**
 * @param {Counts} totals
 * @param {Counts | null} previous
 */
function printSummary (totals, previous) {
  console.log('')
  console.log(chalk.cyan('Vulnerabilidades (total):'))

  for (const { key, color } of SEVERITIES) {
    const delta = formatDelta(totals[key], previous?.[key])
    console.log(`  ${color(key.padEnd(8))} ${totals[key]}${delta}`)
  }

  const totalDelta = formatDelta(totals.total, previous?.total)
  console.log(
    `  ${chalk.bold('total'.padEnd(8))} ${chalk.bold(totals.total)}${totalDelta}`
  )
}

/**
 * @param {string} org
 * @returns {Promise<Array<{ repo: string, permission: string }>>}
 */
async function fetchMergeableRepos (org) {
  /** @type {any[]} */
  const repos = await $(['gh', 'api', '--paginate', '/user/repos?affiliation=organization_member'], { json: true, log: 'line' })

  return repos
    .filter(({ owner }) => owner.login.toLowerCase() === org.toLowerCase())
    .map(({ name, permissions }) => ({ repo: name, permission: MERGE_PERMISSIONS.find((permission) => permissions[permission]) ?? '' }))
    .filter(({ permission }) => permission)
    .sort((a, b) => a.repo.localeCompare(b.repo))
}

/**
 * So consulta o Dependabot quando o usuario e admin (a API exige esse acesso).
 * `failed` sinaliza falha de API para nao gravar o snapshot.
 * @param {string} org
 * @param {{ repo: string, permission: string }} row
 * @returns {Promise<Row>}
 */
async function withVulnerabilities (org, row) {
  if (row.permission !== ADMIN) return { ...row, counts: null, failed: false }
  return { ...row, ...await countVulnerabilities(org, row.repo) }
}

/** @param {(severity: Severity) => number} count */
function bySeverity (count) {
  return /** @type {Record<Severity, number>} */ (Object.fromEntries(SEVERITIES.map(({ key }) => [key, count(key)])))
}

/**
 * @param {Array<{ counts: Counts | null }>} rows
 * @returns {Counts}
 */
export function sumTotals (rows) {
  const sum = (/** @type {keyof Counts} */ key) => rows.reduce((total, { counts }) => total + (counts?.[key] ?? 0), 0)
  return { total: sum('total'), ...bySeverity(sum) }
}

/**
 * @param {number} current
 * @param {number | undefined} previous
 * @returns {string}
 */
export function formatDelta (current, previous) {
  if (previous === undefined) return ''

  const diff = current - previous
  if (diff === 0) return ''
  if (diff > 0) return chalk.green(` (+${diff})`)
  return chalk.red(` (-${Math.abs(diff)})`)
}

const SNAPSHOT_PATH = join(homedir(), '.config', 'theo', 'repos-vulnerabilities.json')

/** @returns {Promise<Counts | null>} */
async function readPreviousTotals () {
  try {
    const content = await readFile(SNAPSHOT_PATH, { encoding: 'utf8' })
    const parsed = JSON.parse(content)
    if (parsed && typeof parsed.total === 'number') return parsed
    return null
  } catch {
    return null
  }
}

/**
 * @param {Counts} totals
 * @returns {Promise<void>}
 */
async function writePreviousTotals (totals) {
  await mkdir(dirname(SNAPSHOT_PATH), { recursive: true })
  await writeFile(SNAPSHOT_PATH, JSON.stringify(totals))
}

/**
 * @param {{ counts: Counts | null }} a
 * @param {{ counts: Counts | null }} b
 * @returns {number}
 */
function bySeverityDesc (a, b) {
  if (!a.counts) return b.counts ? 1 : 0
  if (!b.counts) return -1

  for (const { key } of SEVERITIES) {
    const diff = b.counts[key] - a.counts[key]
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * Diferencia "sem dados" (Dependabot desligado / sem acesso: 404 ou 403) de
 * "falha de API" (rede, 5xx, rate limit), para nao envenenar a baseline.
 * @param {string} org
 * @param {string} repo
 * @returns {Promise<{ counts: Counts | null, failed: boolean }>}
 */
async function countVulnerabilities (org, repo) {
  const result = await run(['gh', 'api', '--paginate', `/repos/${org}/${repo}/dependabot/alerts?state=open&per_page=100`], { log: 'line' })

  if (!result.success) {
    const noData = /HTTP (404|403)/.test(result.stderr)
    return { counts: null, failed: !noData }
  }

  /** @type {Array<{ security_advisory: { severity: string } }>} */
  const alerts = JSON.parse(result.stdout)
  const count = (/** @type {string} */ severity) => alerts.filter((alert) => alert.security_advisory.severity === severity).length
  return { counts: { total: alerts.length, ...bySeverity(count) }, failed: false }
}

/**
 * @param {Row} row
 * @returns {string}
 */
function formatVulnerabilities ({ permission, counts }) {
  if (permission !== ADMIN) return chalk.dim('-')
  if (counts === null) return chalk.dim('n/d')
  if (counts.total === 0) return chalk.green('0')

  const breakdown = SEVERITIES
    .filter(({ key }) => counts[key] > 0)
    .map(({ key, color }) => color(`${counts[key]} ${key}`))
    .join(', ')

  return `${chalk.bold(counts.total)} (${breakdown})`
}

/** @param {Row[]} rows */
function printTable (rows) {
  console.log('')
  console.log(table([
    ['Repo', (row) => row.repo],
    ['Permissão', (row) => row.permission],
    ['Vulnerabilidades', formatVulnerabilities]
  ], rows))
  console.log('')
  console.log(chalk.dim(`${rows.length} repositórios`))
}
