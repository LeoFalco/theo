#!/usr/bin/env sh

echo "▷ Installing theo..."

# migrate from the old fc-tools installation
migrate_rc_file() {
  rc_file=$1
  [ -f "$rc_file" ] || return 0
  if grep -q "\.fc-tools" "$rc_file"; then
    echo "▷ Removing old fc-tools entries from $rc_file..."
    sed -i.bak '/\.fc-tools/d' "$rc_file"
    echo "▷ Removed old fc-tools entries from $rc_file (backup at $rc_file.bak)."
  fi
}

migrate_rc_file ~/.bashrc
migrate_rc_file ~/.zshrc
migrate_rc_file ~/.config/fish/config.fish

show_changelog() {
  [ -n "$OLD_HEAD" ] || return 0
  NEW_HEAD=$(git -C ~/.theo rev-parse HEAD)
  [ -z "$NEW_HEAD" ] || [ "$OLD_HEAD" = "$NEW_HEAD" ] && return 0

  echo "▷ What is new in this update:"
  echo

  git -C ~/.theo log --no-merges --format='%s' "$OLD_HEAD..$NEW_HEAD" | awk '
    /^feat/         { feat  = feat  "  * " $0 "\n"; next }
    /^fix/          { fix   = fix   "  * " $0 "\n"; next }
    /^perf/         { perf  = perf  "  * " $0 "\n"; next }
    /^chore\(deps/  { deps  = deps  "  * " $0 "\n"; next }
    /^chore/        { chore = chore "  * " $0 "\n"; next }
    /^docs/         { docs  = docs  "  * " $0 "\n"; next }
                    { other = other "  * " $0 "\n" }
    END {
      if (feat  != "") { print "New functionality:"; printf "%s", feat }
      if (fix   != "") { print "Fixes:";             printf "%s", fix }
      if (perf  != "") { print "Performance:";       printf "%s", perf }
      if (deps  != "") { print "Dependencies:";      printf "%s", deps }
      if (chore != "") { print "Chore:";             printf "%s", chore }
      if (docs  != "") { print "Docs:";              printf "%s", docs }
      if (other != "") { print "Other:";             printf "%s", other }
    }
  '

  echo
  echo "▷ Full changelog: https://github.com/LeoFalco/theo/commits/main"
}

if [ -d ~/.fc-tools ]; then
  echo "▷ The old ~/.fc-tools directory is no longer used and can be removed with 'rm -rf ~/.fc-tools'."
fi

if [ ! -d ~/.theo ]; then
  echo "▷ Cloning theo..."
  git clone https://github.com/LeoFalco/theo.git ~/.theo --depth 1
  echo "▷ Cloned theo."
else
  echo "▷ theo already cloned."
  cd ~/.theo
  echo "▷ Updating theo..."

  OLD_HEAD=$(git rev-parse HEAD)
  # the default branch was renamed: move clones still on master, --ff-only below protects local commits
  if [ "$(git rev-parse --abbrev-ref HEAD)" = "master" ] && git branch -m master main; then
    git config branch.main.merge refs/heads/main
  fi
  # ~/.theo may be a development checkout: never move a branch or discard edits
  if [ -n "$(git status --porcelain --untracked-files=no)" ] || [ "$(git rev-parse --abbrev-ref HEAD)" != "main" ]; then
    echo "▷ ~/.theo has uncommitted changes or is not on the main branch, not updating."
    echo "▷ Commit or stash the changes, run 'git -C ~/.theo checkout main' and try again."
    exit 1
  fi
  if ! git pull --ff-only origin main; then
    echo "▷ Could not fast-forward ~/.theo to origin/main, not updating."
    exit 1
  fi

  echo "▷ Updated theo."
  cd - >> /dev/null
fi

cd ~/.theo
OFFICIAL_BUN=${BUN_INSTALL:-$HOME/.bun}/bin/bun
BUN=$(command -v bun || echo "$OFFICIAL_BUN")
if [ ! -x "$BUN" ]; then
  echo "▷ Installing bun..."
  curl -fsSL https://bun.sh/install | bash >> /dev/null
elif [ "$BUN" = "$OFFICIAL_BUN" ]; then
  echo "▷ Updating bun..."
  # this script may be the stdin (curl | sh), bun must not read it
  if "$BUN" upgrade < /dev/null > /dev/null 2>&1; then
    echo "▷ Updated bun to $("$BUN" --version)."
  else
    echo "▷ Could not update bun, keeping $("$BUN" --version). Try again with 'bun upgrade'."
  fi
else
  echo "▷ bun was not installed by its own installer, update it with your package manager."
fi

echo "▷ Installing dependencies..."
if ! "$BUN" install --frozen-lockfile >> /dev/null; then
  echo "▷ Could not install the dependencies."
  exit 1
fi
echo "▷ Installed dependencies."
cd - >> /dev/null

show_changelog

add_to_shell() {
  shell_name=$1 rc_file=$2 alias_file=$3
  [ -f "$rc_file" ] || return 0
  if grep -q "\.theo" "$rc_file"; then
    echo "▷ theo already added to $shell_name."
  else
    echo "▷ Adding theo to $shell_name..."
    printf '\nsource ~/.theo/scripts/%s\n' "$alias_file" >> "$rc_file"
    echo "▷ Added theo to $shell_name."
  fi
}

add_to_shell bashrc ~/.bashrc alias.sh
add_to_shell zshrc ~/.zshrc alias.sh
add_to_shell fish ~/.config/fish/config.fish alias.fish.sh

echo "▷ theo installed."
echo "▷ Restart your terminal to use theo."
