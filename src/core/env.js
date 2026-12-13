// @ts-check

import { UserError } from './errors.js'

// Organização do GitHub usada nas consultas de PRs, checks e repositórios.
// Obrigatoriamente configurada via .env, sem valor padrão. Veja .env.example.
export const GITHUB_ORG = process.env.GITHUB_ORG

/**
 * @returns {string}
 */
export function requireGithubOrg () {
  if (!GITHUB_ORG) {
    throw new UserError('GITHUB_ORG não configurada. Defina GITHUB_ORG no arquivo .env na raiz do projeto (veja .env.example).')
  }

  return GITHUB_ORG
}
