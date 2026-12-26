// @ts-check

import assert from 'node:assert'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'bun:test'
import { $, run } from '../../src/core/exec.js'

const PRINT_ARGV = 'console.log(JSON.stringify(process.argv.slice(1)))'

test('should keep separators and spaces of an argument passed as an array', async () => {
  const path = join('C:', 'Program Files', 'theo', '.git')

  const output = await $(['bun', '-e', PRINT_ARGV, path], { log: 'none' })

  assert.deepEqual(JSON.parse(output), [path])
})

// az writes windows-1252 when its stdout is a pipe on windows
test('should decode utf-8, and windows-1252 when the output is not utf-8', async () => {
  const print = (/** @type {number[]} */ ...bytes) => $(['bun', '-e', `process.stdout.write(Buffer.from([${bytes}]))`], { log: 'none' })

  assert.equal(await print(...Buffer.from('ações “x”', 'utf8')), 'ações “x”')
  assert.equal(await print(0x61, 0xE7, 0xF5, 0x65, 0x73, 0x20, 0x93, 0x78, 0x94), 'ações “x”')
})

test('should throw with the exit code and stderr when the command fails', async () => {
  const failing = $(['bun', '-e', 'console.error("boom"); process.exit(3)'], { log: 'none' })

  await assert.rejects(failing, /exit code 3[\s\S]*boom/)
})

test('run should return the exit code instead of throwing', async () => {
  const result = await run(['bun', '-e', 'process.exit(2)'], { log: 'none' })

  assert.equal(result.exitCode, 2)
  assert.equal(result.success, false)
})

test('run should report a missing command as a failure', async () => {
  const result = await run(['theo-command-that-does-not-exist'], { log: 'none' })

  assert.equal(result.success, false)
})

function createShim () {
  const dir = mkdtempSync(join(tmpdir(), 'theo-'))
  writeFileSync(join(dir, 'theo-shim.cmd'), '@echo %1\r\n')
  return dir
}

test.if(process.platform === 'win32')('should run a .cmd shim by its path', async () => {
  const dir = createShim()

  assert.equal(await $([join(dir, 'theo-shim.cmd'), 'hello'], { log: 'none' }), 'hello')
})

test.if(process.platform === 'win32')('should run a .cmd shim found in PATH, like az', async () => {
  const dir = createShim()
  // Windows names the variable Path; writing PATH would add a second key next to it
  const key = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH'
  const previousPath = process.env[key]
  process.env[key] = `${dir};${previousPath}`
  try {
    assert.equal(await $(['theo-shim', 'hello'], { log: 'none' }), 'hello')
  } finally {
    process.env[key] = previousPath
  }
})
