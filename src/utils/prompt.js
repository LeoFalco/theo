// @ts-check

import inquirer from 'inquirer'

/**
 * @param {string} message
 * @param {{ default: boolean }} options - the answer of a bare enter
 * @returns {Promise<boolean>}
 */
export async function promptConfirm (message, options) {
  const { confirmed } = await inquirer.prompt([{ type: 'confirm', name: 'confirmed', message, default: options.default }])
  return confirmed
}
