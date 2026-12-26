// @ts-check

import { UserError } from './errors.js'

/**
 * Organização do GitHub usada nas consultas de PRs, checks e repositórios.
 * @returns {string}
 */
export function requireGithubOrg () {
  const organization = process.env.GITHUB_ORG
  if (!organization) {
    throw new UserError('GITHUB_ORG não configurada. Defina GITHUB_ORG no arquivo ~/.theo/.env (veja ~/.theo/.env.example).')
  }

  return organization
}
