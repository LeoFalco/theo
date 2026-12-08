// @ts-check

import inquirer from 'inquirer'
import { fetchTeams, resolveTeamMembers } from '../core/teams.js'
import { dateFilter, dateValidator, notNullValidator } from '../core/validators.js'
import { relativeDay, saoPauloDay } from './date.js'

/**
 * Resolves the team to analyze, researching the teams of the organization at
 * selection time (github org teams via `gh`, azure devops teams via `az`).
 *
 * @param {Object} options
 * @param {string | undefined} options.team
 * @param {import('../core/teams.js').TeamSource} source
 * @returns {Promise<{ name: string, slug?: string, members: string[] }>}
 */
export async function promptTeam (options, source) {
  const teams = await fetchTeams(source)

  if (teams.length === 0) {
    throw new Error('Nenhum time encontrado para a organização.')
  }

  const picked = options?.team && teams.find((team) => matchesTeam(team, options.team))

  if (!picked) {
    if (options?.team) {
      console.warn(`Time ${options.team} não encontrado, por favor selecione um time da lista abaixo`)
    }

    // @ts-ignore
    const { team } = await inquirer.prompt([
      {
        type: 'select',
        message: 'Por favor selecione o time que deseja analisar',
        name: 'team',
        choices: teams.map((team) => team.name),
        default: teams[0]?.name,
        validate: notNullValidator('Por favor selecione um time')
      }
    ])

    const selected = teams.find((candidate) => candidate.name === team)

    return {
      name: team,
      slug: selected?.slug,
      members: await resolveTeamMembers(source, selected || { name: team })
    }
  }

  return {
    name: picked.name,
    slug: picked.slug,
    members: await resolveTeamMembers(source, picked)
  }
}

/**
 * @param {import('../core/teams.js').Team} team
 * @param {string} name
 * @returns {boolean}
 */
function matchesTeam (team, name) {
  const target = String(name || '').toLowerCase()
  return team.name.toLowerCase() === target || (team.slug || '').toLowerCase() === target
}

/**
 * @param {{ from?: string, to?: string }} options
 * @param {'from' | 'to'} field
 * @param {string} label
 * @returns {Promise<string>}
 */
async function promptDate (options, field, label) {
  const value = options[field]

  if (value) {
    const day = relativeDay(value)
    if (day) return day

    if (dateValidator(value) === true) {
      return dateFilter(value)
    }

    console.warn(`Data ${label} ${value} inválida, por favor informe uma data válida`)
  }

  // @ts-ignore
  const answers = await inquirer.prompt([
    {
      type: 'input',
      name: field,
      message: `Informe a data ${label} no formato yyyy-mm-dd`,
      default: saoPauloDay(new Date()),
      validate: dateValidator,
      filter: dateFilter
    }
  ])

  console.log(`Data ${label} selecionada:`, answers[field])

  return answers[field]
}

/**
 * @param {{ from?: string }} options
 */
export function promptFrom (options) {
  return promptDate(options, 'from', 'inicial')
}

/**
 * @param {{ to?: string }} options
 */
export function promptTo (options) {
  return promptDate(options, 'to', 'final')
}

/**
 * @param {Object} options
 * @param {boolean} [options.confirm]
 * @param {string} [options.message]
 * @param {boolean} [options.default]
 */
export async function promptConfirm (options) {
  if (options.confirm) return true

  const answer = await inquirer.prompt({
    type: 'confirm',
    name: 'confirm',
    message: options.message ?? 'Você tem certeza que deseja prosseguir?',
    default: options.default ?? true
  })

  return answer.confirm
}
