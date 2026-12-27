import chalk from 'chalk'
import clipboard from 'clipboardy'
import { oraPromise as loadingSpinner } from 'ora'
import { heading, info, success } from '../../core/log.js'
import {
  getInstance,
  listSecurityGroups,
  setSecurityGroups,
  startInstance,
  stopInstance,
  syncMySshIngress
} from './ec2.js'

const { green, red } = chalk

export function install({ program }) {
  const bastion = program.command('bastion').description('Manage the FSM bastion EC2 instance')

  bastion.command('start', { isDefault: true }).description('Starts the instance').action(start)

  bastion.command('stop').description('Stops the instance').action(stop)

  bastion.command('state').description('Shows the instance state').action(state)

  bastion.command('ip').description('Authorize current public IP for SSH on the bastion SG').action(syncIp)

  bastion
    .command('group')
    .description('assign security groups')
    .option('-a, --add <id>', 'add group by id')
    .option('-r, --remove <id>', 'remove group by id')
    .option('-s, --search <searchTerm>', 'search for not linked groups')
    .action(group)
}

async function start() {
  const instance = await loadingSpinner(startInstance(), {
    text: 'Starting instance...',
    failText: 'Could not start the instance',
    successText: 'Instance started'
  })

  await syncIp()

  const sshCommand = `ssh -i ~/.ssh/developer.pem ubuntu@${instance.PublicDnsName} -o ServerAliveInterval=60`

  console.log('')
  console.log(sshCommand)
  console.log('')
  clipboard.writeSync(sshCommand)
  success('SSH command copied to the clipboard')
}

async function stop() {
  await loadingSpinner(stopInstance(), {
    text: 'Stopping instance...',
    failText: 'Could not stop the instance',
    successText: 'Instance stopped'
  })
}

async function state() {
  const {
    State: { Name: name }
  } = await getInstance()
  const color = name === 'running' ? green : red
  info(`Instance state is ${color(name)}`)
}

async function syncIp() {
  await loadingSpinner(syncMySshIngress(), {
    text: 'Authorizing current IP for SSH...',
    failText: 'Could not authorize the current IP',
    successText: 'SSH ingress in sync with the current IP'
  })
}

async function group({ add, remove, search = '' }) {
  const { linked, notLinked } = await listSecurityGroups()
  const matching = notLinked.filter(group => group.GroupId.includes(search) || group.GroupName.includes(search))

  printGroups('Linked groups', linked.length, linked)
  printGroups('Not linked groups', notLinked.length, matching)

  const currentIds = linked.map(group => group.GroupId)
  const newIds = [...new Set([...currentIds, ...(add ? [add] : [])])].filter(id => id !== remove)

  if (newIds.join() === currentIds.join()) {
    info('Nothing to change')
    return
  }

  info(`Current groups: ${currentIds.join(', ')}`)
  info(`New groups: ${newIds.join(', ')}`)

  await setSecurityGroups(newIds)

  success('Security groups updated')
}

function printGroups(title, total, groups) {
  heading(`${title} (${total})`)
  for (const group of groups) console.log(`  ${group.GroupId} ${group.GroupName}`)
}
