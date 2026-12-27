// @ts-check

import inquirer from 'inquirer'
import { spyOn } from 'bun:test'

/**
 * Answers every prompt with what `reply` returns for its question.
 * @param {(question: Record<string, any>) => any} reply
 */
export function answerPrompts(reply) {
  return spyOn(inquirer, 'prompt').mockImplementation(
    /** @type {any} */ ((/** @type {any} */ [question]) => Promise.resolve({ [question.name]: reply(question) }))
  )
}
