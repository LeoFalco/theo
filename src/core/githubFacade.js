// @ts-check

import { getOctokit } from './octokit.js'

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

class GithubFacade {
  async getCurrentUser () {
    return await getOctokit().rest.users.getAuthenticated()
  }

  /**
   * @param {object} params
   * @param {string} params.owner
   * @param {string} params.repo
   * @param {string} [params.branch]
   */
  async listWorkflowJobs ({ owner, repo, branch = 'master' }) {
    return await getOctokit().rest.actions
      .listWorkflowRunsForRepo({
        owner,
        repo,
        branch,
        per_page: 2,
        page: 1
      })
      .then((response) => response.data.workflow_runs)
      .then((runs) => {
        return runs.filter((run) => !run.head_commit?.committer?.email?.startsWith('fieldney@'))
      })
      .then((runs) => runs[0])
  }

  /**
   * @param {object} params
   * @param {string} params.organization
   * @param {string[]} params.assignees
   * @param {string} params.state - 'OPEN' or 'MERGED'
   * @param {string} params.from - 'YYYY-MM-DD'
   * @param {string} params.to - 'YYYY-MM-DD'
   */
  async listPullRequestsV2 (params) {
    const state = params.state.toLowerCase()

    const results = await Promise.all(
      params.assignees.map(async (assignee) => {
        const searchQuery = state === 'merged'
          ? `is:pr org:${params.organization} is:${state} merged:${params.from}..${params.to} sort:merged-desc author:${assignee}`
          : `is:pr org:${params.organization} is:${state} created:${params.from}..${params.to} sort:created-desc author:${assignee}`
        console.log(`Query [${assignee}]:`, searchQuery)
        const data = await getOctokit().graphql.paginate(LIST_PULL_REQUESTS, { searchQuery })

        console.log(`${assignee}: ${data.search.issueCount} pull requests encontrados`)

        return data.search.nodes
      })
    )

    const pulls = results.flat()

    pulls.sort((a, b) => String(a.mergedAt).localeCompare(String(b.mergedAt)))

    const filteredPulls = params.state === 'MERGED' ? pulls.filter((pull) => pull.mergedAt) : pulls

    console.log(`Total: ${filteredPulls.length} pull requests encontrados para o time.`)

    for (const pull of filteredPulls) {
      const contexts = pull.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []
      // StatusContext nodes come back empty (commit statuses are read from commit.status.state); the helpers
      // in utils.js expect the REST shape of a check run: lowercase conclusion, null while running
      pull.checks = contexts
        .filter((context) => context.name)
        .map((context) => ({ name: context.name, conclusion: context.conclusion?.toLowerCase() ?? null }))
    }

    return filteredPulls
  }
}

const githubFacade = new GithubFacade()

export { githubFacade }
