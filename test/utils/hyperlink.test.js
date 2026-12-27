// @ts-check

import assert from 'node:assert'
import { stripVTControlCharacters } from 'node:util'
import { afterEach, test } from 'bun:test'
import { hyperlink, supportsHyperlinks } from '../../src/utils/hyperlink.js'
import { table } from '../../src/utils/table.js'

const PULL_REQUEST_URL = 'https://dev.azure.com/org/project/_git/repo/pullrequest/42'

const { FORCE_HYPERLINK } = process.env
afterEach(() => {
  if (FORCE_HYPERLINK === undefined) delete process.env.FORCE_HYPERLINK
  else process.env.FORCE_HYPERLINK = FORCE_HYPERLINK
})

test('should link with an osc 8 sequence, or return the text on a terminal without support', () => {
  process.env.FORCE_HYPERLINK = '1'
  assert.equal(hyperlink('#42', PULL_REQUEST_URL), `\u001B]8;;${PULL_REQUEST_URL}\u0007#42\u001B]8;;\u0007`)

  process.env.FORCE_HYPERLINK = '0'
  assert.equal(hyperlink('#42', PULL_REQUEST_URL), '#42')
})

test('should keep the table aligned, the escape sequences take no width', () => {
  const render = () =>
    table(
      [
        ['id', id => hyperlink(id, PULL_REQUEST_URL)],
        ['title', () => 'title']
      ],
      ['#42', '#7']
    )

  process.env.FORCE_HYPERLINK = '1'
  const linked = render()
  process.env.FORCE_HYPERLINK = '0'

  assert.equal(stripVTControlCharacters(linked), stripVTControlCharacters(render()))
})

test('should not link outside a tty', () => {
  assert.equal(supportsHyperlinks({ env: { WT_SESSION: '1' }, isTty: false }), false)
})

test('should not link on dumb terminals nor on ci', () => {
  assert.equal(supportsHyperlinks({ env: { TERM: 'dumb', WT_SESSION: '1' }, isTty: true }), false)
  assert.equal(supportsHyperlinks({ env: { CI: 'true', WT_SESSION: '1' }, isTty: true }), false)
})

test('should link on the terminals that implement osc 8', () => {
  assert.equal(supportsHyperlinks({ env: { WT_SESSION: '1' }, isTty: true }), true)
  assert.equal(supportsHyperlinks({ env: { TERM_PROGRAM: 'vscode' }, isTty: true }), true)
  assert.equal(supportsHyperlinks({ env: { TERM_PROGRAM: 'iTerm.app' }, isTty: true }), true)
  assert.equal(supportsHyperlinks({ env: { VTE_VERSION: '6003' }, isTty: true }), true)
})

test('should not link on unknown terminals', () => {
  assert.equal(supportsHyperlinks({ env: { TERM_PROGRAM: 'Apple_Terminal' }, isTty: true }), false)
  assert.equal(supportsHyperlinks({ env: { VTE_VERSION: '4205' }, isTty: true }), false)
  assert.equal(supportsHyperlinks({ env: {}, isTty: true }), false)
})

test('should honour FORCE_HYPERLINK over the detection', () => {
  assert.equal(supportsHyperlinks({ env: { FORCE_HYPERLINK: '1' }, isTty: false }), true)
  assert.equal(supportsHyperlinks({ env: { FORCE_HYPERLINK: '0', WT_SESSION: '1' }, isTty: true }), false)
})
