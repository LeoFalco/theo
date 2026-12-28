// @ts-check

import assert from 'node:assert'
import os from 'node:os'
import { EC2 } from '@aws-sdk/client-ec2'
import { afterEach, mock, spyOn, test } from 'bun:test'
import { syncMySshIngress } from '../../src/commands/bastion/ec2.js'

afterEach(() => mock.restore())

const mine = `${os.userInfo().username} @ ${os.hostname()}`

/**
 * Syncs from the ip 2.2.2.2 a group that has the given ssh rules.
 * @param {Array<{ CidrIp: string, Description?: string }>} IpRanges
 * @returns {Promise<string[]>} the changes made to the group, in order
 */
async function sync(IpRanges) {
  /** @type {string[]} */
  const changes = []
  const record = (/** @type {string} */ change) =>
    /** @type {any} */ (
      (/** @type {any} */ { IpPermissions: [permission] }) => {
        changes.push(
          `${change} ${permission.IpRanges.map((/** @type {{ CidrIp: string, Description?: string }} */ { CidrIp, Description = '' }) => `${CidrIp} ${Description}`.trim())}`
        )
      }
    )
  const reply = (/** @type {any} */ response) => /** @type {any} */ (() => Promise.resolve(response))
  const group = { GroupId: 'sg-1', GroupName: 'Bastion host (developer)' }

  spyOn(globalThis, 'fetch').mockImplementation(reply(new Response('2.2.2.2\n')))
  spyOn(EC2.prototype, 'describeInstances').mockImplementation(
    reply({ Reservations: [{ Instances: [{ SecurityGroups: [group] }] }] })
  )
  spyOn(EC2.prototype, 'describeSecurityGroups').mockImplementation(
    reply({ SecurityGroups: [{ IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges }] }] })
  )
  spyOn(EC2.prototype, 'authorizeSecurityGroupIngress').mockImplementation(record('authorize'))
  spyOn(EC2.prototype, 'revokeSecurityGroupIngress').mockImplementation(record('revoke'))

  await syncMySshIngress()
  return changes
}

test('authorizes the current ip before revoking the old ones of this machine, never the rules of others', async () => {
  assert.deepEqual(
    await sync([
      { CidrIp: '1.1.1.1/32', Description: mine },
      { CidrIp: '3.3.3.3/32', Description: 'bia @ desktop' },
      { CidrIp: '4.4.4.4/32' }
    ]),
    [`authorize 2.2.2.2/32 ${mine}`, 'revoke 1.1.1.1/32']
  )
})

test('changes nothing when the current ip is already the only one of this machine', async () => {
  assert.deepEqual(await sync([{ CidrIp: '2.2.2.2/32', Description: mine }]), [])
})

test('only revokes when the current ip is already authorized next to an old one', async () => {
  assert.deepEqual(
    await sync([
      { CidrIp: '2.2.2.2/32', Description: mine },
      { CidrIp: '1.1.1.1/32', Description: mine }
    ]),
    ['revoke 1.1.1.1/32']
  )
})
