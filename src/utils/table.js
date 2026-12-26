// @ts-check

import chalk from 'chalk'
import chalkTable from 'chalk-table'

/**
 * @template Row
 * @param {Array<[header: string, cell: (row: Row) => string | number]>} columns
 * @param {Row[]} rows
 * @returns {string}
 */
export function table (columns, rows) {
  return chalkTable(
    { columns: columns.map(([header], index) => ({ field: String(index), name: chalk.cyan(header) })) },
    rows.map((row) => Object.fromEntries(columns.map(([, cell], index) => [index, cell(row)])))
  )
}
