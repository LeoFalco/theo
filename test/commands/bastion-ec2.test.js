// @ts-check

import assert from 'node:assert'
import { test } from 'bun:test'
import { staleSshRanges } from '../../src/commands/bastion/ec2.js'

test('should revoke only the caller rules that point to another ip', () => {
  const permissions = [{
    IpRanges: [
      { CidrIp: '1.1.1.1/32', Description: 'ana @ laptop' },
      { CidrIp: '2.2.2.2/32', Description: 'ana @ laptop' },
      { CidrIp: '3.3.3.3/32', Description: 'bia @ desktop' },
      { CidrIp: '4.4.4.4/32' }
    ]
  }, {}]

  assert.deepEqual(staleSshRanges(permissions, 'ana @ laptop', '2.2.2.2/32'), [{ CidrIp: '1.1.1.1/32' }])
})
