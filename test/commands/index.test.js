// @ts-check

import { test } from 'bun:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Command } from 'commander'
import { installCommands } from '../../src/commands/index.js'

async function installedNames (/** @type {string | undefined} */ requested) {
  const program = new Command()
  await installCommands({ program, requested })
  return program.commands.map((command) => command.name())
}

test('every folder registers the command of its name, and only it', async () => {
  const folders = readdirSync(join(import.meta.dir, '../../src/commands'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

  for (const folder of folders) assert.deepEqual(await installedNames(folder), [folder])
  assert.deepEqual(await installedNames(undefined), folders.sort())
})

test('a typo loads everything', async () => {
  assert.deepEqual(await installedNames('naoexiste'), await installedNames(undefined))
})
