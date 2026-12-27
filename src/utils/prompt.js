// @ts-check

import inquirer from 'inquirer'

/**
 * @param {string} message
 * @param {{ default: boolean }} options - the answer of a bare enter
 * @returns {Promise<boolean>}
 */
export async function promptConfirm(message, options) {
  const { confirmed } = await inquirer.prompt([
    { type: 'confirm', name: 'confirmed', message, default: options.default }
  ])
  return confirmed
}

/**
 * @template Value
 * @param {string} message
 * @param {Array<{ name: string, value: Value, checked?: boolean }>} choices
 * @returns {Promise<Value[]>} the values of the checked ones
 */
export async function promptCheckbox(message, choices) {
  const { selected } = await inquirer.prompt([{ type: 'checkbox', name: 'selected', message, choices }])
  return selected
}
