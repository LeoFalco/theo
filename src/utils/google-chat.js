// @ts-check

import { requireGoogleChatWebhookUrl } from '../core/env.js'

/**
 * @param {string} text
 */
export async function sendToGoogleChat (text) {
  const response = await fetch(requireGoogleChatWebhookUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ text })
  })

  if (!response.ok) {
    throw new Error(`Falha ao enviar mensagem para o Google Chat: ${response.status} ${await response.text()}`)
  }

  console.log('')
  console.log('Mensagem enviada para o Google Chat!')
}

/**
 * @param {string} title
 * @returns {string} the title without what breaks a chat link, cut at 70 characters
 */
export function chatTitle (title) {
  const cleanTitle = title.replace(/<>/g, '-').replace(/\p{Emoji_Presentation}/gu, '').replace(/\s+/g, ' ').trim()
  return cleanTitle.length > 70 ? cleanTitle.substring(0, 70) + '...' : cleanTitle
}
