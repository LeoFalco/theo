// @ts-check

import chalk from 'chalk'
import { differenceInDays } from 'date-fns/differenceInDays'
import { parseISO } from 'date-fns/parseISO'
import { hyperlink, supportsHyperlinks } from '../utils/hyperlink.js'

/**
 * What a pull request has in common on both forges.
 * @typedef {'approved' | 'rejected' | 'running' | 'none'} CiStatus
 * @typedef {'open' | 'draft' | 'merged' | 'closed'} PullState
 * @typedef {{ login?: string, name?: string }} Author - on Azure the login is the e-mail
 */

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
 * The display name of the author, which not every GitHub user fills in, or else the login.
 * @param {Author | undefined} author
 * @returns {string}
 */
export function authorLabel (author) {
  return String(author?.name || author?.login || '')
}

/**
 * @template {{ branch: string, number: number }} Pull
 * @param {Pull[]} pulls
 * @returns {Map<string, Pull>} the most recent pull request of each branch
 */
export function latestByBranch (pulls) {
  /** @type {Map<string, Pull>} */
  const latest = new Map()
  for (const pull of pulls) {
    if (pull.number > (latest.get(pull.branch)?.number ?? 0)) latest.set(pull.branch, pull)
  }
  return latest
}
