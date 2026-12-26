// @ts-check

import inquirer from 'inquirer'
import { relativeDay, saoPauloDay } from './date.js'

/** @param {string} input */
const dateValidator = (input) => Number.isNaN(new Date(input).getTime()) ? 'Data inválida' : true

/** @param {string} input */
const dateFilter = (input) => new Date(input).toISOString().slice(0, 10)

/**
 * @param {string} label
 * @param {string | undefined} value - the day given on the command line, prompted for when missing or invalid
 * @returns {Promise<string>} 'yyyy-MM-dd'
 */
export async function promptDate (label, value) {
  if (value) {
    const day = relativeDay(value)
    if (day) return day

    if (dateValidator(value) === true) return dateFilter(value)

    console.warn(`Data ${label} ${value} inválida, por favor informe uma data válida`)
  }

  const { day } = await inquirer.prompt([
    {
      type: 'input',
      name: 'day',
      message: `Informe a data ${label} no formato yyyy-mm-dd`,
      default: saoPauloDay(new Date()),
      validate: dateValidator,
      filter: dateFilter
    }
  ])

  console.log(`Data ${label} selecionada:`, day)

  return day
}

/**
 * @param {string} message
 * @param {{ default: boolean }} options - the answer of a bare enter
 * @returns {Promise<boolean>}
 */
export async function promptConfirm (message, options) {
  const { confirmed } = await inquirer.prompt([{ type: 'confirm', name: 'confirmed', message, default: options.default }])
  return confirmed
}
