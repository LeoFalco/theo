// @ts-check

import chalk from 'chalk'

const { blue, bold, gray, green, red, yellow } = chalk

// Messages go to stderr: stdout is only for data, so that it can be piped or redirected.

/**
 * The next lines start under the text of the first one.
 * @param {string} symbol
 * @param {string} message
 */
const format = (symbol, message) => `${symbol} ${message.trimEnd().replaceAll('\n', '\n  ')}`

/** @param {string} message - what is happening, or a neutral outcome */
export const info = message => console.error(format(blue('ℹ'), message))

/** @param {string} message - something the user asked for is done */
export const success = message => console.error(format(green('✔'), message))

/** @param {string} message - something was skipped or needs attention, the command goes on */
export const warn = message => console.warn(format(yellow('⚠'), message))

/** @param {string} message - the command could not do what was asked, so it exits with 1 */
export const error = message => {
  console.error(format(red('✖'), message))
  process.exitCode = 1
}

/** @param {string} message - what runs behind the scenes, such as a command line */
export const trace = message => console.error(gray(`> ${message}`))

/** @param {string} title - of a table or list printed right after, on stdout like them */
export const heading = title => console.log(`\n${bold(title)}`)
