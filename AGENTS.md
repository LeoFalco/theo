# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, Codex) when working with code in this repository. `CLAUDE.md` only imports it, so edit this file.

## Project Overview

`theo` is an ESM CLI toolkit (`theo` binary) for developer workflows, running on [Bun](https://bun.sh) only (no Node compatibility is kept). It automates Git operations and GitHub / Azure DevOps PR management.

## Commands

```bash
bun test                    # Run all tests (bun:test)
bun test test/path/file.test.js  # Run a single test file
bun run lint                # Lint with ESLint
bun run lint:fix            # Auto-fix lint issues
```

The CLI itself is run via `theo <command>` after installation, or directly with `bun src/index.js <command>` during development. The `theo` alias (`scripts/alias.*`) passes `--env-file=~/.theo/.env`: config comes only from theo's own `.env`, and Bun's default of loading the `.env` of the current directory (the user's project) is turned off. Prefer Bun APIs (`import.meta.dir`, `Bun.file`, `Bun.spawn`) over their Node equivalents.

## Architecture

### Command Auto-Discovery

Commands live in `src/commands/<name>/index.js`. Each must export a default object with an `install({ program })` method. The loader (`src/commands/index.js`) dynamically imports every subdirectory and calls `install()` on each, registering them with the Commander.js program.

Code that only one command uses lives in that command's folder (`opened` and `merged` keep one file per forge, `github.js` and `azure.js`, both returning the same pull shape that `index.js` renders). `src/core/` holds what several commands share; it never imports from `src/commands/`, and no command imports another.

### Core Utilities

- **`src/core/exec.js`** — The `$()` helper runs commands through `Bun.spawn` (no shell). It accepts either a command string or an already split `[file, ...args]` array. The string form goes through `parseCommandString`, which splits on spaces and turns `\ ` into a space inside the token (same rules as execa's, which it replaced), so any argument that may hold a filesystem path must be passed with the array form. Key options: `json: true` parses stdout as JSON, `returnProperty: 'all'` returns `{ exitCode, success, stdout, stderr }`, `reject: false` prevents throwing on non-zero exit, `loading: false` suppresses the spinner.
- **`src/core/git.js`** — Git helpers shared by the branch commands: `resolveDefaultBranch`, `isSharedBranch` (the guard every command that rewrites, force-pushes or deletes a branch must pass), `currentBranch`, `assertCleanWorkingTree`, `listRemoteBranches` and `pushRefs` (one push for many refs, reporting the rejected ones).
- **`src/core/remote.js`** — Detects the forge (GitHub or Azure DevOps) from the `origin` url.
- **`src/core/azure.js`** — Every `az` call: runs and decodes the cli, lists, shows and approves pull requests, fetches policy evaluations, and interprets votes, CI and merge state. See the Azure CLI quirks below.
- **`src/core/github.js`** — GitHub pull request search (GraphQL, with checks, reviews and labels) and the run of a pushed commit.
- **`src/core/constants.js`** — Team member lists organized by team (GRID, FSM split into Projetos and Sustentação, plus QUALITY). Adding/removing members here affects all commands that filter by team.
- **`src/core/env.js`** — Exports config read from `process.env`. It loads no file itself: the values come from the `--env-file=~/.theo/.env` that the `theo` alias passes to Bun. `GITHUB_ORG` is the GitHub organization queried by `repos`, `opened` and `merged`; it has no default, so use `requireGithubOrg()` at call sites to fail with an actionable message when it is unset. See `.env.example`.
- **`src/core/patch-console-log.js`** — Provides `error`, `info`, `warn` helpers with colored prefixes.

### Key Commands

- **`merge`** — Core command. Merges the current branch's PR using `gh pr merge` with fallback strategies (normal → auto; with `--admin`, admin is tried first). The admin merge skips failing checks and missing reviews, so it never runs unless asked for.
- **`rebase`** — Rebases current branch on the default branch; optionally force-pushes (`-p`).
- **`pr view [id]`** — Shows a pull request, by number or, without the argument, the one of the current branch. Detects the forge from the `origin` url (`src/core/remote.js`): GitHub is delegated to `gh pr view`, Azure DevOps is queried through `az repos pr list` (by branch) or `az repos pr show` (by id) and rendered locally. Azure ids are unique per organization, not per repository, so the by-id path takes the repository from the payload to build the url.
- **`pr approve [id]`** — Approves a pull request, by number or, without the argument, the one of the current branch. GitHub is delegated to `gh pr review --approve`, Azure DevOps to `az repos pr set-vote --vote approve`. On Azure a branch with more than one active pull request is an error asking for the number.
- **`pr list`** — Azure DevOps only. Lists the pull requests of the current repository as a table (labels, merge conflict, CI and review votes). The CI column needs one `az repos pr policy list` call per pull request, run with limited concurrency (`fetchDetails` in `src/core/azure.js`). The `#` cell and the footer url are OSC 8 hyperlinks (`src/utils/hyperlink.js`), drawn only on terminals known to render them — `FORCE_HYPERLINK=1` overrides the detection.

### Azure CLI quirks

`src/core/azure.js` wraps every `az` call and works around two behaviours found on Windows:

- `az` writes **windows-1252**, not UTF-8, so its stdout is read as raw bytes and decoded by `decodeAzureOutput` (strict UTF-8 first, windows-1252 as fallback). Reading it as UTF-8 corrupts every accented character.
- `az repos pr list` **drops every non-ASCII character** unless the command also passes `--query`. `listPullRequests` and `showPullRequest` always project the given `fields` with `--query`; it is not only about payload size.

## Code Style

ESLint with `neostandard` — no semicolons, 2-space indentation, single quotes. Run `bun run lint:fix` before committing.

## Cross-Platform

The CLI runs on Linux, macOS and Windows, and CI exercises all three. Keep it that way:

- Build filesystem paths with `node:path` and `os.homedir()`, never with `process.env.HOME` or hardcoded separators.
- Pass paths to `$()` through the array form so backslashes survive.
- Import modules resolved at runtime with `pathToFileURL`; the ESM loader rejects bare Windows paths.
- `scripts/install.sh` installs on Linux and macOS, `scripts/install.ps1` on Windows. Changes to one usually belong in the other.
- `.gitattributes` pins the working tree to LF so shell scripts stay executable when checked out on Windows.
- `.claude/skills/*` are git symlinks (mode `120000`) into `.agents/skills/`, the canonical location that Codex reads directly; add a new skill there and link it from `.claude/skills/`. Git for Windows clones with `core.symlinks=false` by default, which checks them out as plain text files holding the target path — the skills then never load. Fix the clone, not the links: `git config core.symlinks true`, delete the stale files and `git checkout -- .claude/skills`. Creating the symlinks needs Windows Developer Mode (or an elevated shell).

## External Dependencies

The tool requires `gh` (GitHub CLI) authenticated via `gh auth login` and Git to be available in PATH. Commands that touch Azure DevOps repositories additionally require the Azure CLI (`az`) with the `azure-devops` extension, authenticated via `az login`.
