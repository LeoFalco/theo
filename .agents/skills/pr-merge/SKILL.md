---
name: pr-merge
description:
  Use this skill when asked to merge the pull request of the current branch
  (merge PR, complete PR, finish PR, land PR). It checks CI and review,
  confirms with the user and merges through `theo merge`.
---

# Pull Request Merge

Merges the pull request of the current branch with this repository's own
command, `theo merge`. Do not call `gh pr merge` directly: `theo merge` already
picks the strategy (normal → auto, or admin first with `--admin`), cancels the runs still in progress
and cleans up the local branch.

## Workflow

1. **Find the PR**: it must exist and be open.

   ```bash
   gh pr view --json number,title,url,state,isDraft,reviewDecision,mergeable
   ```

   Stop if there is no PR, if it is a draft, or if `mergeable` is
   `CONFLICTING`. Never merge from the default branch.

2. **Check CI**:

   ```bash
   gh pr checks
   ```

   A failing check stops the merge: report which one failed. Checks still
   running do not stop it, `--wait` below covers them.

3. **Confirm with the user**: show the PR number, title, review decision and
   check status, then ask before merging. Ask through the agent's own
   question tool when it has one (`AskUserQuestion` in Claude Code, or the
   equivalent in another agent), so the user confirms by picking an option;
   fall back to a plain question in the reply. The `--confirm` flag in the next
   step skips the command's own prompt, so this question is the only
   confirmation. A merge is not reversible: ask every time, even if the user
   approved an earlier merge in the same session.

4. **Merge**: run from the repository root. The `theo` shell function may not
   exist in a non-interactive shell, so call the entry point the same way it
   does.

   ```bash
   bun --env-file="$HOME/.theo/.env" src/index.js merge --confirm --wait
   ```

   - Add `--approve` only if the user asked to approve the PR as well.
   - Add `--admin` only if the user asked to bypass the checks.

5. **Report**: say whether the merge completed, is pending (auto-merge
   enabled, waiting on checks) or failed, with the command output on failure.
   On success the command has already switched to the default branch, pulled
   and deleted the local branch; do not repeat that.

## Principles

- **Never merge without the user's confirmation in this turn.**
- **Never bypass a failing check on your own**: `--admin` is the user's call.
- **Accuracy**: "pending" is not "merged". Report what the command printed.
