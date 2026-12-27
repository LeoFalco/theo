// @ts-check

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setDefaultTimeout } from 'bun:test'

// every step is a git process, slow to start on Windows
setDefaultTimeout(30_000)

/**
 * A git repository with one commit pushed to a bare `origin`, set as the current directory.
 * @param {string} [defaultBranch]
 */
export function createRepo (defaultBranch = 'main') {
  const originalCwd = process.cwd()
  // native: only it expands the 8.3 short names of Windows (RUNNER~1), as git does
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'theo-')))
  const remote = join(root, 'remote.git')
  const dir = join(root, 'work')

  const gitAt = (/** @type {string} */ cwd) => (/** @type {string[]} */ ...args) => {
    const result = Bun.spawnSync(['git', ...args], { cwd })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    return result.stdout.toString().trim()
  }
  const git = gitAt(dir)

  const configure = (/** @type {ReturnType<typeof gitAt>} */ run) => {
    run('config', 'user.name', 't')
    run('config', 'user.email', 't@t')
    // the global config of the developer may sign or annotate every tag
    run('config', 'commit.gpgSign', 'false')
    run('config', 'tag.gpgSign', 'false')
    run('config', 'tag.forceSignAnnotated', 'false')
    run('config', 'branch.autoSetupMerge', 'true')
    run('config', 'core.logAllRefUpdates', 'true')
    run('config', 'status.showUntrackedFiles', 'normal')
  }

  gitAt(root)('init', '--bare', '-b', defaultBranch, remote)
  gitAt(root)('init', '-b', defaultBranch, dir)
  configure(git)

  /** Writes and commits a file. */
  const commit = (/** @type {string} */ file, content = file) => {
    writeFileSync(join(dir, file), content)
    git('add', file)
    git('commit', '-m', content)
  }

  commit('base.txt')
  git('remote', 'add', 'origin', remote)
  git('push', 'origin', defaultBranch)
  process.chdir(dir)

  return {
    root,
    dir,
    git,
    commit,
    remoteGit: gitAt(remote),
    /** Another clone of origin, for the pushes of a colleague. */
    clone () {
      const path = join(root, 'colleague')
      gitAt(root)('clone', '-q', '-o', 'origin', remote, path)
      configure(gitAt(path))
      return gitAt(path)
    },
    cleanup () {
      process.chdir(originalCwd)
      rmSync(root, { recursive: true, force: true })
    }
  }
}
