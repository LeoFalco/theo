// @ts-check

import inquirer from 'inquirer'
import { relativeDay, saoPauloDay } from './date.js'

/** @param {string} input */
const dateValidator = (input) => Number.isNaN(new Date(input).getTime()) ? 'Data inválida' : true

/** @param {string} input */
const dateFilter = (input) => new Date(input).toISOString().slice(0, 10)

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
