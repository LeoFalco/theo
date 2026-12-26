// @ts-check

import chalk from 'chalk'
import { differenceInDays } from 'date-fns/differenceInDays'
import { parseISO } from 'date-fns/parseISO'
import { hyperlink, supportsHyperlinks } from './hyperlink.js'

/**
 * @param {string} text
 * @param {number} limit
 * @returns {string}
 */
export function truncate (text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit - 3)}...`
}

/**
 * A fresh pull request counts as one day.
 * @param {string} createdAt - iso date
 * @param {Date | number} [now]
 */
export function ageInDays (createdAt, now = Date.now()) {
  return Math.max(differenceInDays(now, parseISO(createdAt)), 1)
}

/**
 * The number of a pull request, linked to it. The underline tells the reader it is clickable, so it
 * is only drawn when the terminal renders the link.
 * @param {number} number
 * @param {string} url
 */
export function pullLink (number, url) {
  const id = `#${number}`
  return supportsHyperlinks() ? hyperlink(chalk.underline(id), url) : id
}

/**
 * Label shown in the Author/Membro columns. Azure identifies an author by e-mail
 * (`createdBy.uniqueName`) and GitHub by login, so the display name is preferred whenever
 * the provider gives us one; the identifier stays as the fallback.
 *
 * @param {{ name?: string, login?: string } | undefined} author
 * @returns {string}
 */
export function authorLabel (author) {
  return String(author?.name || author?.login || '')
}

/**
 * @param {string[]} members - logins, azure unique names or display names; none matches everyone
 * @returns {(pull: { author: { login?: string, name?: string } }) => boolean}
 */
export function teamFilter (members) {
  const set = new Set(members.map((member) => member.toLowerCase()))
  return ({ author }) => set.size === 0
    || set.has(String(author.login).toLowerCase())
    || set.has(String(author.name).toLowerCase())
}
