// @ts-check

import inquirer from 'inquirer'

const TIME_ZONE = 'America/Sao_Paulo'
const DAY_IN_MS = 24 * 60 * 60 * 1000

/**
 * @param {Date} date
 * @returns {string} 'yyyy-MM-dd HH:mm' in America/Sao_Paulo
 */
export function saoPauloDateTime (date) {
  // sv-SE is the locale that prints 'yyyy-MM-dd HH:mm:ss'
  return date.toLocaleString('sv-SE', { timeZone: TIME_ZONE }).slice(0, 16)
}

/**
 * @param {Date} date
 * @returns {string} 'yyyy-MM-dd' in America/Sao_Paulo
 */
export function saoPauloDay (date) {
  return saoPauloDateTime(date).slice(0, 10)
}

/**
 * @param {string} day - 'yyyy-MM-dd'
 * @param {number} amount
 * @returns {string} 'yyyy-MM-dd'
 */
export function addDays (day, amount) {
  return new Date(Date.parse(day) + amount * DAY_IN_MS).toISOString().slice(0, 10)
}

/**
 * Resolves the 'today' and 'yesterday' keywords to a day in America/Sao_Paulo.
 *
 * @param {string} value
 * @param {Date} [now]
 * @returns {string | null} 'yyyy-MM-dd', or null when the value is not a keyword
 */
export function relativeDay (value, now = new Date()) {
  const keyword = value.toLowerCase()
  if (keyword === 'today') return saoPauloDay(now)
  if (keyword === 'yesterday') return addDays(saoPauloDay(now), -1)
  return null
}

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
