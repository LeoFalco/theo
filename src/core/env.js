// @ts-check

// Organização do GitHub usada nas consultas de PRs, checks e repositórios.
// Obrigatoriamente configurada via .env, sem valor padrão. Veja .env.example.
export const GITHUB_ORG = process.env.GITHUB_ORG

/**
 * Retorna a organização configurada ou falha com uma mensagem acionável.
 * @returns {string}
 */
export function requireGithubOrg () {
  if (!GITHUB_ORG) {
    throw new Error('GITHUB_ORG não configurada. Defina GITHUB_ORG no arquivo .env na raiz do projeto (veja .env.example).')
  }

  return GITHUB_ORG
}

export const GOOGLE_CHAT_WEBHOOK_URL = process.env.GOOGLE_CHAT_WEBHOOK_URL

/**
 * @returns {string}
 */
export function requireGoogleChatWebhookUrl () {
  if (!GOOGLE_CHAT_WEBHOOK_URL) {
    throw new Error('GOOGLE_CHAT_WEBHOOK_URL não configurada. Defina GOOGLE_CHAT_WEBHOOK_URL no arquivo .env na raiz do projeto (veja .env.example).')
  }

  return GOOGLE_CHAT_WEBHOOK_URL
}
