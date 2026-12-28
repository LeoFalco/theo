// @ts-check

import chalk from 'chalk'
// @ts-expect-error the package has no types
import chalkTable from 'chalk-table'

/**
 * @param {string} text
 * @param {number} limit
 * @returns {string}
 */
export function truncate(text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit - 3)}...`
}

/**
 * @template Row
 * @param {Array<[header: string, cell: (row: Row) => string | number]>} columns
 * @param {Row[]} rows
 * @returns {string}
 */
export function table(columns, rows) {
  return chalkTable(
    { columns: columns.map(([header], index) => ({ field: String(index), name: chalk.cyan(header) })) },
    rows.map(row => Object.fromEntries(columns.map(([, cell], index) => [index, cell(row)])))
  )
}
