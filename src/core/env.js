// @ts-check

import { UserError } from './errors.js'

/** @returns {string} */
export function requireGithubOrg() {
  const organization = process.env.GITHUB_ORG
  if (!organization) {
    throw new UserError(
      'GITHUB_ORG não configurada. Defina GITHUB_ORG no arquivo ~/.theo/.env (veja ~/.theo/.env.example).'
    )
  }

  return organization
}
