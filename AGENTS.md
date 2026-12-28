# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, Codex) when working with code in this repository. `CLAUDE.md` only imports it, so edit this file.

## Project Overview

`theo` is an ESM CLI toolkit (`theo` binary) for developer workflows, running on [Bun](https://bun.sh) only (no Node compatibility is kept). It automates Git operations and GitHub / Azure DevOps PR management.

## Commands

```bash
bun run test                # Run all tests (bun:test), with the timeout the git ones need on Windows
bun test test/path/file.test.js  # Run a single test file
bun run lint                # Lint with bun lint and check the formatting with bun fmt and Prettier
bun run lint:fix            # Auto-fix lint issues and format
bun run check               # Type check with bun check
bun run compile             # Compile a standalone executable to dist/theo (experimental)
bun run preflight           # Lint, type check and tests in parallel, to run before opening a pull request
```

The CLI itself is run via `theo <command>` after installation, or directly with `bun src/index.js <command>` during development. The `theo` alias (`scripts/alias.*`) passes `--env-file=~/.theo/.env`: config comes only from theo's own `.env`, and Bun's default of loading the `.env` of the current directory (the user's project) is turned off. Prefer Bun APIs (`import.meta.dir`, `Bun.file`, `Bun.spawn`) over their Node equivalents. Before using a Bun API you are not sure about, check its page in the official docs, indexed at https://bun.com/llms.txt.

## Architecture

### Command Auto-Discovery

A command lives in the folder of its name: `src/commands/<name>/index.js` registers `theo <name>` and exports `install({ program })`. The loader (`src/commands/index.js`) finds the folders by itself and, when the first argument is one of them, imports only that one. Commands are plain modules, `install` plus an `action` function, no classes.

Code that only one command uses lives in that command's folder (`opened` and `merged` keep one file per forge, `github.js` and `azure.js`, both returning the same pull shape that `index.js` renders). `src/core/` holds what several commands share about git, the forges and processes; `src/utils/` holds the generic helpers (tables, prompts, progress, links, concurrency). `core` never imports from `src/commands/`, `utils` imports neither, and no command imports another.

### Core Utilities

- **`src/core/exec.js`** — Runs commands through `Bun.spawn` (no shell), always given as a `[file, ...args]` array. `$()` is for a command that has to succeed: it throws on failure and returns the stdout (`json: true` parses it). `run()` never throws and returns `{ success, exitCode, stdout, stderr }`, a missing executable included. `log` is `'spinner'` (default, leaves a gray line on success), `'line'` or `'none'`.
- **`src/core/git.js`** — Git helpers shared by the branch commands. `refuseSharedBranch` is the guard every command that rewrites, force-pushes or deletes a branch must pass (`isSharedBranch` when filtering many). `updateBaseBranch` brings the base up to date wherever it is checked out, `applyOrAbort` undoes a rebase or cherry-pick that conflicts, `ownAuthorFilter` tells the commits of the user apart, `listRefs` reads fields of `git for-each-ref` and `commitsNotIn` tells the commits whose patch is not on another branch yet. `forcePush` pushes one branch with a lease, `forcePushBranches` and `deleteRemoteBranches` many in one push, reporting the rejected ones, and `fastForward` updates a local branch without a checkout.
- **`src/core/worktrees.js`** — Lists the worktrees and decides which ones may be removed.
- **`src/core/remote.js`** — Detects the forge (GitHub or Azure DevOps) from the `origin` url.
- **`src/core/pulls.js`** — What a pull request has in common on both forges: the CI status and author types, the author label, the age, the link and the latest one of each branch.
- **`src/core/azure.js`** — Every `az` call: runs and decodes the cli, lists, shows and approves pull requests, fetches policy evaluations, and interprets votes, CI and merge state. See the Azure CLI quirks below.
- **`src/core/github.js`** — GitHub pull request search (GraphQL, with checks, reviews and labels), the interpretation of the checks (`summarizeChecks`), the pull requests of the current repository, teams and the run of a pushed commit. The CI status has the same values on both forges: `approved`, `rejected`, `running` or `none`.
- **`src/core/teams.js`** — The team prompt, over the teams of either forge.
- **`src/core/constants.js`** — Team member lists organized by team (GRID, FSM split into Projetos and Sustentação, plus QUALITY). Adding/removing members here affects all commands that filter by team.
- **`src/core/env.js`** — `requireGithubOrg()` returns `GITHUB_ORG`, the GitHub organization queried by `repos`, `opened` and `merged`, or fails with an actionable message: it has no default. It loads no file itself: the values come from the `--env-file=~/.theo/.env` that the `theo` alias passes to Bun. See `.env.example`.
- **`src/core/log.js`** — Every message of theo goes through it, never through `console` with colors: `info` (ℹ, what is happening), `success` (✔, what was asked is done), `warn` (⚠, skipped or needs attention), `error` (✖, could not do it, sets the exit code to 1), `trace` (gray, commands and queries behind the scenes) and `heading` (title of a table or list). All but `heading` go to stderr. Plain `console.log` is only for data, on stdout: tables, lists, urls to pipe and `--json`. A batch command that could not do one of the items the user approved warns about it and sets `process.exitCode = 1`; cancelling at a confirmation exits with 0. Messages, prompts and table headers are in English, in sentence case and without a final period; failures start with `Could not`, and one says what to do next when there is something to do. Counts go through `plural` (`src/utils/plural.js`). A `UserError`, failed commands included, is printed without its stack trace unless `THEO_DEBUG=1` is set.

### Key Commands

- **`merge`** — Core command. Merges the current branch's PR using `gh pr merge` with fallback strategies (normal → auto; with `--admin`, admin is tried first). The admin merge skips failing checks and missing reviews, so it never runs unless asked for. A shared branch (`develop -> main`) is merged but not deleted.
- **`rebase`** — Rebases current branch on the default branch; optionally force-pushes (`-p`), which is refused on a shared branch.
- **`pr view [id]`** — Shows a pull request, by number or, without the argument, the one of the current branch. Detects the forge from the `origin` url (`src/core/remote.js`): GitHub is delegated to `gh pr view`, Azure DevOps is queried through `az repos pr list` (by branch) or `az repos pr show` (by id) and rendered locally. Azure ids are unique per organization, not per repository, so the by-id path takes the repository from the payload to build the url.
- **`pr approve [id]`** — Approves a pull request, by number or, without the argument, the one of the current branch. GitHub is delegated to `gh pr review --approve`, Azure DevOps to `az repos pr set-vote --vote approve`. On Azure a branch with more than one active pull request is an error asking for the number.
- **`pr list`** — Azure DevOps only. Lists the pull requests of the current repository as a table (labels, merge conflict, CI and review votes). The CI column needs one `az repos pr policy list` call per pull request, run with limited concurrency (`withPolicyEvaluations` in `src/core/azure.js`). The `#` cell and the footer url are OSC 8 hyperlinks (`src/utils/hyperlink.js`), drawn only on terminals known to render them — `FORCE_HYPERLINK=1` overrides the detection.

### Azure CLI quirks

Behaviours already handled in `src/core/azure.js`, the encoding ones found on Windows:

- `az` writes **windows-1252**, not UTF-8, so `src/core/exec.js` decodes every output as strict UTF-8 first, with windows-1252 as fallback. Reading it as UTF-8 corrupts every accented character.
- `az repos pr list` and `show` always return `labels` empty, and the listing has no date filter: `searchPullRequests` goes through `az devops invoke` for the commands that need either.
- `az repos pr list` **drops every non-ASCII character** unless the command also passes `--query`. `listPullRequests` and `showPullRequest` always project the given `fields` with `--query`; it is not only about payload size.

## Tests

Tests check behavior through the exported functions. `test/helpers/repo.js` creates a real git repository with an `origin`, and `test/helpers/spawn.js` fakes the processes theo starts (`gh`, `az`) at `Bun.spawn`; the ones it returns `undefined` for, such as git, run for real. `test/helpers/github.js` answers the pull request search of octokit and `test/helpers/prompt.js` the prompts. Do not mock theo's own modules: `mock.module` leaks into the other test files.

## Code Style

The tools are the ones built into Bun and need Bun 1.5, although theo itself still runs on 1.4. `bun fmt` formats the JavaScript files (`.prettierrc.json`: no semicolons, 2-space indentation, single quotes, 120 columns), Prettier formats the JSON, Markdown and YAML ones, `bun lint` checks the code (`[lint.rules]` in `bunfig.toml`, on top of its default rules) and `bun check` checks the types of the files with `// @ts-check`. The husky `pre-commit` hook runs them on the staged files through `lint-staged` (`package.json`); it does not see the files that import them, so CI still checks everything. CI also compiles the executable and runs it: `install.sh` does not use it, and it does not read `~/.theo/.env` by itself.

## Cross-Platform

The CLI runs on Linux, macOS and Windows, and CI exercises all three. Keep it that way:

- Build filesystem paths with `node:path` and `os.homedir()`, never with `process.env.HOME` or hardcoded separators.
- Import modules resolved at runtime with `pathToFileURL`; the ESM loader rejects bare Windows paths.
- `scripts/install.sh` installs on Linux and macOS, `scripts/install.ps1` on Windows. Changes to one usually belong in the other.
- `.gitattributes` pins the working tree to LF so shell scripts stay executable when checked out on Windows.
- `.claude/skills/*` are git symlinks (mode `120000`) into `.agents/skills/`, the canonical location that Codex reads directly; add a new skill there and link it from `.claude/skills/`. Git for Windows clones with `core.symlinks=false` by default, which checks them out as plain text files holding the target path — the skills then never load. Fix the clone, not the links: `git config core.symlinks true`, delete the stale files and `git checkout -- .claude/skills`. Creating the symlinks needs Windows Developer Mode (or an elevated shell).

## External Dependencies

The tool requires `gh` (GitHub CLI) authenticated via `gh auth login` and Git to be available in PATH. Commands that touch Azure DevOps repositories additionally require the Azure CLI (`az`) with the `azure-devops` extension, authenticated via `az login`.
