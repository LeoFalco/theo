import chalk from 'chalk'
import clipboard from 'clipboardy'
import { oraPromise as loadingSpinner } from 'ora'
import { getInstance, listSecurityGroups, setSecurityGroups, startInstance, stopInstance, syncMySshIngress } from './ec2.js'

const { blue, green, red } = chalk

export function install ({ program }) {
  const bastion = program
    .command('bastion')
    .description('Manage the FSM bastion EC2 instance')

  bastion
    .command('start', { isDefault: true })
    .description('Starts the instance')
    .action(start)

  bastion
    .command('stop')
    .description('Stops the instance')
    .action(stop)

  bastion
    .command('state')
    .description('Shows the instance state')
    .action(state)

  bastion
    .command('ip')
    .description('Authorize current public IP for SSH on the bastion SG')
    .action(syncIp)

  bastion
    .command('group')
    .description('assign security groups')
    .option('-a, --add <id>', 'add group by id')
    .option('-r, --remove <id>', 'remove group by id')
    .option('-s, --search <searchTerm>', 'search for not linked groups')
    .action(group)
}

async function start () {
  const instance = await loadingSpinner(startInstance(), {
    text: 'Starting instance...',
    failText: 'Failed to start instance',
    successText: 'Instance started!'
  })

  await syncIp()

  const sshCommand = `ssh -i ~/.ssh/developer.pem ubuntu@${instance.PublicDnsName} -o ServerAliveInterval=60`

  console.log('')
  console.log(sshCommand)
  console.log('')
  console.log(blue('SSH connection command copied to clipboard!'))

  clipboard.writeSync(sshCommand)
}

async function stop () {
  await loadingSpinner(stopInstance(), {
    text: 'Stopping instance...',
    failText: 'Failed to stop instance',
    successText: 'Instance stopped!'
  })
}

async function state () {
  const { State: { Name: name } } = await getInstance()
  const color = name === 'running' ? green : red
  console.log(blue(`instance state is ${color(name)}`))
}

async function syncIp () {
  await loadingSpinner(syncMySshIngress(), {
    text: 'Authorizing current IP for SSH...',
    failText: 'Failed to authorize current IP',
    successText: 'SSH ingress in sync with current IP!'
  })
}

async function group ({ add, remove, search = '' }) {
  const { linked, notLinked } = await listSecurityGroups()
  const matching = notLinked.filter(group => group.GroupId.includes(search) || group.GroupName.includes(search))

  printGroups('Linked groups:', linked.length, linked)
  printGroups('Not linked groups:', notLinked.length, matching)

  const currentIds = linked.map(group => group.GroupId)
  const newIds = [...new Set([...currentIds, ...(add ? [add] : [])])].filter(id => id !== remove)

  if (newIds.join() === currentIds.join()) {
    console.log('nothing to change')
    return
  }

  console.log('currentGroupIds', currentIds)
  console.log('newGroupIds', newIds)

  await setSecurityGroups(newIds)

  console.log('groups set')
}

function printGroups (title, total, groups) {
  console.log(title, total)
  for (const group of groups) console.log(` - ${group.GroupId} ${group.GroupName}`)
}
