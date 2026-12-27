// @ts-check

import { UserError } from './errors.js'

/** @returns {string} */
export function requireGithubOrg() {
  const organization = process.env.GITHUB_ORG
  if (!organization) {
    throw new UserError('GITHUB_ORG is not set, define it in ~/.theo/.env (see ~/.theo/.env.example)')
  }

  return organization
}
