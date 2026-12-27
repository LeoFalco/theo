// @ts-check

import { spyOn } from 'bun:test'
import { getOctokit } from '../../src/core/octokit.js'

/**
 * Answers every pull request search with `nodes`.
 * @param {Array<Record<string, any>>} nodes
 */
export async function fakeSearch (nodes) {
  process.env.GH_TOKEN ||= 'test'
  process.env.GITHUB_ORG = 'contoso'
  return spyOn((await getOctokit()).graphql, 'paginate').mockResolvedValue({ search: { nodes } })
}
