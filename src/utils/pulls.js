// @ts-check

import { differenceInDays } from 'date-fns/differenceInDays'
import { parseISO } from 'date-fns/parseISO'

/**
 * @param {string | undefined} text
 * @param {number} limit
 * @returns {string}
 */
export function truncate (text, limit) {
  const value = String(text || '')

  if (value.length <= limit) return value

  return `${value.slice(0, limit - 3)}...`
}

/**
 * @param {string | undefined} createdAt - iso date
 * @param {Date | number} [now]
 */
export function ageInDays (createdAt, now = Date.now()) {
  // an unparseable date yields NaN, which Math.max would propagate
  return Math.max(differenceInDays(now, parseISO(String(createdAt || ''))) || 0, 1)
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
 * @param {string[]} [members] - logins, azure unique names or display names
 * @returns {(author: { login?: string, name?: string } | undefined) => boolean}
 */
export function teamFilter (members = []) {
  const set = new Set(members.map((member) => String(member || '').toLowerCase()))
  return (author) => set.size === 0
    || set.has(String(author?.login || '').toLowerCase())
    || set.has(String(author?.name || '').toLowerCase())
}
