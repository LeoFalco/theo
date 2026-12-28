// @ts-check

import { Octokit } from 'octokit'
import { $ } from './exec.js'

/** @type {Promise<Octokit> | undefined} */
let octokit

/** @returns {Promise<Octokit>} the one client of the process, authenticated as the user of gh */
export function getOctokit() {
  octokit ??= createOctokit()
  return octokit
}

async function createOctokit() {
  try {
    // connects while gh answers
    fetch.preconnect('https://api.github.com')
  } catch {
    // Bun 1.4 refuses the default port of https
  }
  return new Octokit({ auth: process.env.GH_TOKEN || (await $(['gh', 'auth', 'token'], { log: 'none' })) })
}
