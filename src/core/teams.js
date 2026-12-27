// @ts-check

import inquirer from 'inquirer'
import * as azure from './azure.js'
import * as github from './github.js'
import { TEAMS } from './constants.js'

/**
 * @typedef {Object} Team
 * @property {string} name
 * @property {string} [slug] - GitHub only
 */

/**
 * The team given by `--team` (name or slug), else the one the user picks from the list.
 *
 * Teams come from the Azure DevOps project of an azure remote, else from the GITHUB_ORG organization.
 * When the forge cannot be queried, the local team list of src/core/constants.js is used instead.
 *
 * @param {string | undefined} requested
 * @param {import('./remote.js').RemoteInfo | null} remoteInfo
 * @returns {Promise<{ name: string, members: string[] }>}
 */
export async function promptTeam(requested, remoteInfo) {
  const source =
    remoteInfo?.provider === 'azure'
      ? {
          listTeams: () => azure.listTeams(remoteInfo),
          listTeamMembers: (/** @type {Team} */ team) => azure.listTeamMembers(remoteInfo, team.name)
        }
      : github

  /** @type {Team[]} */
  const forgeTeams = (await source.listTeams()).sort((a, b) => a.name.localeCompare(b.name))
  const isLocal = forgeTeams.length === 0
  if (isLocal)
    console.warn('Não foi possível consultar os times da organização, usando a lista local (src/core/constants.js)')
  const teams = isLocal ? Object.keys(TEAMS).map(name => ({ name })) : forgeTeams

  const team = findTeam(teams, requested) ?? (await selectTeam(teams))
  const members = isLocal ? [] : await source.listTeamMembers(team)

  return { name: team.name, members: (members.length > 0 ? members : [...(TEAMS[team.name] || [])]).sort() }
}

/**
 * @param {Team[]} teams
 * @param {string | undefined} requested
 */
function findTeam(teams, requested) {
  if (!requested) return undefined

  const target = requested.toLowerCase()
  const team = teams.find(({ name, slug }) => name.toLowerCase() === target || slug?.toLowerCase() === target)
  if (!team) console.warn(`Time ${requested} não encontrado, por favor selecione um time da lista abaixo`)
  return team
}

/**
 * @param {Team[]} teams
 * @returns {Promise<Team>}
 */
async function selectTeam(teams) {
  const { team } = await inquirer.prompt([
    {
      type: 'select',
      message: 'Por favor selecione o time que deseja analisar',
      name: 'team',
      choices: teams.map(candidate => ({ name: candidate.name, value: candidate }))
    }
  ])
  return team
}
