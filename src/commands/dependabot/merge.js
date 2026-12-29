import chalk from 'chalk'
import { CHECKS_SELECTION, searchPullRequests, summarizeChecks } from '../../core/github.js'
import { getOctokit } from '../../core/octokit.js'
import { requireGithubRemote } from '../../core/remote.js'
import { heading, info, warn } from '../../core/log.js'
import { plural } from '../../utils/plural.js'
import { withProgress } from '../../utils/progress.js'
import { promptCheckbox } from '../../utils/prompt.js'
import { forEachPull } from './batch.js'
import { assessRisk } from './risk.js'

const { green, yellow, red, gray } = chalk

const RISK_COLORS = { low: green, medium: yellow, high: red }

const riskLabel = ({ risk, reason }) => `${RISK_COLORS[risk](`[${risk}]`)} ${gray(`— ${reason}`)}`

const SELECTION = `
  number
  title
  headRefOid
  repository { name isFork }
  labels(first: 20) { nodes { name } }
  files(first: 100) { nodes { path } }
  firstCommit: commits(first: 1) { nodes { commit { message } } }
  ${CHECKS_SELECTION}
`

const describeCheck = ({ name, title, summary, context, description }) =>
  [name ?? context, title, summary?.split('\n')[0], description].filter(Boolean).join(' — ')

async function approvePr(owner, repoName, prNumber, sha) {
  const octokit = await getOctokit()
  await octokit.rest.pulls.createReview({
    owner,
    repo: repoName,
    pull_number: prNumber,
    commit_id: sha,
    event: 'APPROVE',
    body: '✅ Auto-approved by theo dependabot merge (low risk)'
  })
}

// O sha é o head cujo CI foi lido: se o Dependabot fez rebase depois, o GitHub responde 409.
async function mergePr(owner, repoName, prNumber, sha) {
  const octokit = await getOctokit()
  await octokit.rest.pulls.merge({
    owner,
    repo: repoName,
    pull_number: prNumber,
    sha,
    merge_method: 'squash'
  })
}

async function fetchPulls({ owner, repository }, { all }) {
  info(all ? `Scanning all repos of ${owner}` : `Scanning current repo: ${owner}/${repository}`)

  const scope = all ? `org:${owner} archived:false` : `repo:${owner}/${repository}`
  const pulls = await withProgress('Searching Dependabot PRs...', () =>
    searchPullRequests(`${scope} is:pr is:open author:app/dependabot sort:created-asc`, SELECTION)
  )

  return all ? pulls.filter(pr => !pr.repository.isFork) : pulls
}

function assessPulls(pulls) {
  const candidates = []

  for (const [repoName, prs] of Map.groupBy(pulls, pr => pr.repository.name)) {
    heading(`${repoName} (${plural(prs.length, 'Dependabot PR')})`)

    for (const pr of prs) {
      const { status: ci, failed } = summarizeChecks(pr)
      const assessment = assessRisk({
        title: pr.title,
        labels: pr.labels.nodes.map(label => label.name),
        files: pr.files.nodes.map(file => file.path),
        commitMessage: pr.firstCommit.nodes[0]?.commit.message ?? '',
        ci
      })

      console.log(`  #${pr.number} ${pr.title}`, riskLabel(assessment))
      for (const check of failed) console.log(gray(`    └ ${describeCheck(check)}`))

      candidates.push({ repo: repoName, pr: pr.number, title: pr.title, headRefOid: pr.headRefOid, ci, ...assessment })
    }
  }

  return candidates
}

export async function mergeAction(options) {
  const current = await requireGithubRemote()
  const { owner } = current
  const candidates = assessPulls(await fetchPulls(current, options))

  if (candidates.length === 0) {
    info('No Dependabot PRs found')
    return
  }

  const mergeable = candidates.filter(c => c.ci !== 'rejected')
  const skipped = candidates.length - mergeable.length

  console.log('')
  if (skipped > 0) warn(`Skipped ${plural(skipped, 'PR')} with failing CI`)

  if (mergeable.length === 0) {
    info('No mergeable PRs left')
    return
  }

  const selected = await promptCheckbox(
    'Select PRs to approve and merge',
    mergeable.map(c => ({
      name: `${c.repo}#${c.pr} ${c.title} ${riskLabel(c)}`,
      value: c,
      checked: c.risk === 'low'
    }))
  )

  if (selected.length === 0) {
    info('No PRs selected, nothing was merged')
    return
  }

  await forEachPull(
    selected,
    { label: entry => `${entry.repo}#${entry.pr}`, outcome: 'Merged' },
    async (entry, step) => {
      step('approving and merging')
      await approvePr(owner, entry.repo, entry.pr, entry.headRefOid)
      await mergePr(owner, entry.repo, entry.pr, entry.headRefOid)
      return 'approved and merged'
    }
  )
}
