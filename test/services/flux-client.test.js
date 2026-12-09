import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { post } from '../../src/services/flux/flux-client.js'

describe('flux post', () => {
  const originalFetch = globalThis.fetch
  const originalToken = process.env.FLUX_TOKEN
  let consoleError

  beforeEach(() => {
    process.env.FLUX_TOKEN = 'token'
    consoleError = spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    consoleError.mockRestore()
    if (originalToken === undefined) delete process.env.FLUX_TOKEN
    else process.env.FLUX_TOKEN = originalToken
  })

  test('throws on GraphQL errors returned with HTTP 200', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ errors: [{ message: 'boom' }] }), { status: 200 })
    await expect(post({ query: '' })).rejects.toThrow('Flux GraphQL error: boom')
  })

  test('throws when FLUX_TOKEN is unset', async () => {
    delete process.env.FLUX_TOKEN
    let called = false
    globalThis.fetch = async () => {
      called = true
    }
    await expect(post({ query: '' })).rejects.toThrow('FLUX_TOKEN não configurado')
    expect(called).toBe(false)
  })

  test('throws with status and body on non-2xx', async () => {
    globalThis.fetch = async () => new Response('nope', { status: 500 })
    await expect(post({ query: '' })).rejects.toThrow('Flux request failed with status 500: nope')
  })

  test('sends the token and returns the parsed json', async () => {
    let init
    globalThis.fetch = async (_url, options) => {
      init = options
      return new Response(JSON.stringify({ data: { ok: 1 } }))
    }
    expect(await post({ query: 'q' })).toEqual({ data: { ok: 1 } })
    expect(init.headers.Authorization).toBe('token')
    expect(init.headers['Content-Type']).toBe('application/json')
  })
})
