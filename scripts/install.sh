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

# if theo directory not exists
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
if ! command -v bun >/dev/null 2>&1 && [ ! -x ~/.bun/bin/bun ]; then
  echo "▷ Installing bun..."
  curl -fsSL https://bun.sh/install | bash >> /dev/null
fi
BUN=$(command -v bun || echo ~/.bun/bin/bun)

echo "▷ Installing dependencies..."
if ! "$BUN" install --frozen-lockfile >> /dev/null; then
  echo "▷ Could not install the dependencies."
  exit 1
fi
echo "▷ Installed dependencies."
cd - >> /dev/null

show_changelog

if [ -f ~/.bashrc ]; then
  if ! grep -q "\.theo" ~/.bashrc; then
    echo "▷ Adding theo to bashrc..."
    printf '\nsource ~/.theo/scripts/alias.sh\n' >> ~/.bashrc
    echo "▷ Added theo to bashrc."
  else
    echo "▷ theo already added to bashrc."
  fi
fi

if [ -f ~/.zshrc ]; then
  if ! grep -q "\.theo" ~/.zshrc; then
    echo "▷ Adding theo to zshrc..."
    echo
    printf '\nsource ~/.theo/scripts/alias.sh\n' >> ~/.zshrc
    echo "▷ Added theo to zshrc."
  else
    echo "▷ theo already added to zshrc."
  fi
fi

if [ -f ~/.config/fish/config.fish ]; then
  if ! grep -q "\.theo" ~/.config/fish/config.fish; then
    echo "▷ Adding theo to fish..."
    printf '\nsource ~/.theo/scripts/alias.fish.sh\n' >> ~/.config/fish/config.fish
    echo "▷ Added theo to fish."
  else
    echo "▷ theo already added to fish."
  fi
fi

echo "▷ theo installed."
echo "▷ Restart your terminal to use theo."
