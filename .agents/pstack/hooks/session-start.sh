#!/bin/sh
set -eu

# Each runtime's hooks file passes its own name.
runtime="${1:-}"

case "$runtime" in
  claude)
    sheet="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/pstack-models.md"
    # A sheet committed with the project replaces the user's in that project.
    # Claude Code may start in a subdirectory, so look at the repository root.
    if [ -n "${CLAUDE_PROJECT_DIR:-}" ]; then
      root=$(git -C "$CLAUDE_PROJECT_DIR" rev-parse --show-toplevel 2>/dev/null) || root=$CLAUDE_PROJECT_DIR
      [ ! -f "$root/.claude/pstack-models.md" ] || sheet="$root/.claude/pstack-models.md"
    fi
    reader="$(dirname "$0")/../../skills/setup-pstack/scripts/read-sheet.sh"
    ;;
  *)
    echo "session-start.sh: unknown runtime '${1:-}' (expected claude)" >&2
    exit 2
    ;;
esac

# A sheet that cannot be decoded counts as missing, so injection stays on.
found=0
if [ -f "$sheet" ] && [ -r "$sheet" ] && normalized=$(sh "$reader" "$sheet"); then
  found=1
else
  normalized=
fi
# PSTACK_SESSION_HOOK=off reaches sessions whose home starts empty, such as
# Claude Code cloud sessions, where no user sheet survives.
if [ "${PSTACK_SESSION_HOOK:-}" = off ] || printf '%s\n' "$normalized" | grep -qx 'session hook: off'; then
  exit 0
fi

cat "$(dirname "$0")/session-start-context.md"
