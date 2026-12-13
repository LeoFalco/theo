// @ts-check

import inquirer from 'inquirer'
import { listTeamMembers, listTeams } from './azure.js'
import { $ } from './exec.js'
import { TEAMS } from './constants.js'
import { requireGithubOrg } from './env.js'

/**
 * @typedef {Object} Team
 * @property {string} name
 * @property {string} [slug] - GitHub team slug, used to resolve its members
 */

/**
 * Teams come from the Azure DevOps project of an azure remote, else from the GITHUB_ORG organization.
 * When the forge cannot be queried, the local team list of src/core/constants.js is used instead.
 * @typedef {import('./remote.js').RemoteInfo | null} TeamSource
 */

/**
 * The team given by `--team` (name or slug), else the one the user picks from the list.
 *
 * @param {{ team?: string }} options
 * @param {TeamSource} source
 * @returns {Promise<{ name: string, members: string[] }>}
 */
export async function promptTeam (options, source) {
  const teams = await fetchTeams(source)

  const target = String(options?.team || '').toLowerCase()
  let team = target && teams.find((candidate) => candidate.name.toLowerCase() === target || candidate.slug?.toLowerCase() === target)

  if (!team) {
    if (options?.team) {
      console.warn(`Time ${options.team} não encontrado, por favor selecione um time da lista abaixo`)
    }

    // @ts-ignore
    const { name } = await inquirer.prompt([{
      type: 'select',
      message: 'Por favor selecione o time que deseja analisar',
      name: 'name',
      choices: teams.map((candidate) => candidate.name),
      default: teams[0].name
    }])
    team = teams.find((candidate) => candidate.name === name) || { name }
  }

  return { name: team.name, members: await resolveTeamMembers(source, team) }
}

/**
 * @param {TeamSource} source
 * @returns {Promise<Array<Team>>}
 */
async function fetchTeams (source) {
  const teams = source?.provider === 'azure'
    ? await listTeams(source)
    : await fetchGithubTeams()

  if (teams.length > 0) return teams.sort((a, b) => a.name.localeCompare(b.name))

  console.warn('Não foi possível consultar os times da organização, usando a lista local (src/core/constants.js)')
  return Object.keys(TEAMS).map((name) => ({ name }))
}

/**
 * @param {TeamSource} source
 * @param {Team} team
 * @returns {Promise<string[]>}
 */
async function resolveTeamMembers (source, team) {
  const remoteMembers = source?.provider === 'azure'
    ? await listTeamMembers(source, team.name)
    : await fetchGithubTeamMembers(team)

  if (remoteMembers.length > 0) return remoteMembers.sort()

  return [...(TEAMS[team.name] || [])]
}

/** @returns {Promise<Array<Team>>} */
async function fetchGithubTeams () {
  const result = await $(['gh', 'api', '--paginate', `/orgs/${requireGithubOrg()}/teams`], { loading: false, disableLog: true, reject: false, returnProperty: 'all' })
  if (!result.success || !result.stdout) return []

  return JSON.parse(result.stdout)
    .map((/** @type {any} */ team) => ({ name: String(team?.name || ''), slug: String(team?.slug || '') }))
    .filter((/** @type {Team} */ team) => team.name)
}

/**
 * @param {Team} team
 * @returns {Promise<string[]>}
 */
async function fetchGithubTeamMembers (team) {
  if (!team.slug) return []

  const result = await $(['gh', 'api', '--paginate', `/orgs/${requireGithubOrg()}/teams/${team.slug}/members`], { loading: false, disableLog: true, reject: false, returnProperty: 'all' })
  if (!result.success || !result.stdout) return []

  return JSON.parse(result.stdout)
    .map((/** @type {any} */ member) => String(member?.login || ''))
    .filter(Boolean)
}
