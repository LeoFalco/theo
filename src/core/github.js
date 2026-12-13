// @ts-check

import { sleep } from '../utils/sleep.js'
import { requireGithubOrg } from './env.js'
import { $ } from './exec.js'
import { getOctokit } from './octokit.js'
import { warn } from './patch-console-log.js'

// first: 50, not 100: with the nested connections a page of 100 takes ~10s and sometimes fails with a 502
const LIST_PULL_REQUESTS = `#graphql
  query listPullRequests($searchQuery: String!, $cursor: String) {
    search(type: ISSUE, query: $searchQuery, first: 50, after: $cursor) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          number
          url
          mergedAt
          mergeable
          createdAt
          state
          title
          isDraft
          reviewDecision
          baseRefName
          headRefName
          repository { name }
          author {
            login
            ... on User { name }
          }
          labels(first: 100) { nodes { name } }
          reviews(last: 100, states: [APPROVED, CHANGES_REQUESTED]) {
            nodes {
              state
              author { login }
            }
          }
          commits(last: 1) {
            nodes {
              commit {
                status { state }
                statusCheckRollup {
                  contexts(first: 100) {
                    nodes {
                      ... on CheckRun { name conclusion }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`

/**
 * @param {Object} params
 * @param {string[]} params.authors
 * @param {string} params.qualifiers - search qualifiers, e.g. `is:open sort:created-desc`
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function searchPullRequests ({ authors, qualifiers }) {
  const organization = requireGithubOrg()

  const results = await Promise.all(authors.map(async (author) => {
    const searchQuery = `is:pr org:${organization} ${qualifiers} author:${author}`
    console.log(`Query [${author}]:`, searchQuery)
    const data = await getOctokit().graphql.paginate(LIST_PULL_REQUESTS, { searchQuery })

    console.log(`${author}: ${data.search.issueCount} pull requests encontrados`)

    return data.search.nodes
  }))

  const pulls = results.flat()

  console.log(`Total: ${pulls.length} pull requests encontrados para o time.`)

  return pulls
}

/**
 * The workflow run a push of `commitSha` started. GitHub creates it a few seconds after the push,
 * so it is polled for a while.
 * @param {string} commitSha
 * @returns {Promise<{ databaseId: number, url: string, name: string }>}
 */
export async function findPushRun (commitSha) {
  for (let attempt = 0; attempt <= 3; attempt++) {
    if (attempt > 0) warn(`Failed to get url, retrying ${attempt}`)
    await sleep(1000)
    const [run] = await $(['gh', 'run', 'list', '--commit', commitSha, '--event', 'push', '--json', 'databaseId,url,name'], { json: true })
    if (run) return run
  }
  throw new Error('Failed to get url after 3 retries')
}
