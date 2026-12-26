import { EC2, waitUntilInstanceRunning, waitUntilInstanceStopped } from '@aws-sdk/client-ec2'
import { fromIni } from '@aws-sdk/credential-providers'
import os from 'node:os'

const INSTANCE_ID = 'i-04884a513b9b40bdb'
const BASTION_SG_NAME = 'Bastion host (developer)'
const SSH = { IpProtocol: 'tcp', FromPort: 22, ToPort: 22 }

const ONLY_BASTION = { InstanceIds: [INSTANCE_ID] }

const ec2 = new EC2({
  region: 'sa-east-1',
  credentials: fromIni({ profile: 'bastion' })
})

export async function getInstance () {
  const { Reservations: [reservation] } = await ec2.describeInstances(ONLY_BASTION)
  return reservation.Instances[0]
}

export async function startInstance () {
  const { StartingInstances: [instance] } = await ec2.startInstances(ONLY_BASTION)
  const previousState = instance.PreviousState.Name

  console.log(`\n- Instance state is ${previousState}`)

  if (previousState !== 'running') {
    await waitUntilInstanceRunning({ client: ec2, maxWaitTime: 120 }, ONLY_BASTION)
    console.log('\n- Waiting 10 seconds for instance to be ready for ssh connections...')
    await Bun.sleep(10_000)
  }

  return getInstance()
}

export async function stopInstance () {
  const { StoppingInstances: [instance] } = await ec2.stopInstances(ONLY_BASTION)
  const previousState = instance.PreviousState.Name

  console.log(`\n- Instance state is ${previousState}`)

  if (previousState !== 'stopped') {
    await waitUntilInstanceStopped({ client: ec2, maxWaitTime: 120 }, ONLY_BASTION)
  }
}

export async function setSecurityGroups (groupIds) {
  await ec2.modifyInstanceAttribute({ InstanceId: INSTANCE_ID, Groups: groupIds })
}

export async function syncMySshIngress () {
  const ipResponse = await fetch('https://checkip.amazonaws.com')
  if (!ipResponse.ok) throw new Error(`checkip.amazonaws.com failed with status ${ipResponse.status}`)
  const cidr = `${(await ipResponse.text()).trim()}/32`
  const description = `${os.userInfo().username} @ ${os.hostname()}`

  const { SecurityGroups: linked } = await getInstance()
  const groupId = linked.find(sg => sg.GroupName === BASTION_SG_NAME)?.GroupId
  if (!groupId) {
    throw new Error(`Bastion SG "${BASTION_SG_NAME}" not attached to instance ${INSTANCE_ID}`)
  }

  const { SecurityGroups: [group] } = await ec2.describeSecurityGroups({ GroupIds: [groupId] })
  const sshRanges = group.IpPermissions
    .filter(p => p.IpProtocol === SSH.IpProtocol && p.FromPort === SSH.FromPort && p.ToPort === SSH.ToPort)
    .flatMap(p => p.IpRanges || [])

  const alreadyAuthorized = sshRanges.some(range => range.CidrIp === cidr)
  const staleRanges = staleSshRanges(sshRanges, description, cidr)

  if (alreadyAuthorized && staleRanges.length === 0) {
    console.log(`- SSH ingress already authorized for ${cidr} on ${groupId}`)
    return
  }

  // authorize before revoking: a failure here must not leave the group without access
  if (!alreadyAuthorized) {
    await ec2.authorizeSecurityGroupIngress({
      GroupId: groupId,
      IpPermissions: [{ ...SSH, IpRanges: [{ CidrIp: cidr, Description: description }] }]
    })
  }

  if (staleRanges.length > 0) {
    await ec2.revokeSecurityGroupIngress({
      GroupId: groupId,
      IpPermissions: [{ ...SSH, IpRanges: staleRanges }]
    })
  }

  console.log(`- SSH ingress updated on ${groupId}: ${cidr} (${description})`)
}

export function staleSshRanges (sshRanges, description, cidr) {
  return sshRanges
    .filter(range => range.Description === description && range.CidrIp !== cidr)
    .map(range => ({ CidrIp: range.CidrIp }))
}

export async function listSecurityGroups () {
  const { SecurityGroups: linked } = await getInstance()
  const groups = await ec2.describeSecurityGroups({ MaxResults: 1000 })

  if (groups.NextToken) {
    console.warn('Security group list is truncated: there is a next page that was not read')
  }

  const linkedIds = linked.map(group => group.GroupId)
  return { linked, notLinked: groups.SecurityGroups.filter(group => !linkedIds.includes(group.GroupId)) }
}
