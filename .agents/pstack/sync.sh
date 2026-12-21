#!/usr/bin/env bash
# Vendors pstack-claude (https://github.com/michael-denyer/pstack-claude) into
# .agents/, without the plugin's `pstack:` namespace.
# Re-runnable: it deletes only what the previous run wrote (MANIFEST), never a
# skill of our own.
#
#   .agents/pstack/sync.sh                 newest pstack-claude tag, committed
#                                          on a new pstack-sync/<tag> branch
#   .agents/pstack/sync.sh v0.9.57         that pstack-claude tag
#   .agents/pstack/sync.sh --in-place ...  vendor into the working tree, no
#                                          branch or commit
set -euo pipefail

ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
HERE="$ROOT/.agents/pstack"
SKILLS="$ROOT/.agents/skills"
AGENTS="$ROOT/.agents/agents"
MANIFEST="$HERE/MANIFEST"
UPSTREAM="$HERE/UPSTREAM"

PSTACK_REPO=https://github.com/michael-denyer/pstack-claude

# Upstream skills to leave out, each replaced by one of ours (.agents/rules/pstack.md).
SKIP=""

# Plugin wording the rewrite below must leave no trace of.
PLUGIN_TERMS='pstack:[a-z]|<plugin>|CLAUDE_PLUGIN_ROOT|installed plugin|plugin namespace'

# This repo runs only Claude Code, so the rewrite drops pstack's Codex and
# GitHub Copilot guidance. Pi's `openai-codex` provider name is a model alias,
# not the Codex runtime.
OTHER_RUNTIME_TERMS='[Cc]odex|[Cc]opilot'

# Every runtime besides Claude Code and Pi, as upstream names it in headings,
# table rows and "On <runtime>, read ..." pointers.
DROPPED_RUNTIMES='Codex|GitHub Copilot|Muse|MiniMax Code|Antigravity|OMP|Kimi Code CLI|Grok Build|OpenCode 2|Vibe|DeepSeek Harness|Freehand|Gemini CLI|Prime Agent'

IN_PLACE=0
TAG=
for arg in "$@"; do
  case "$arg" in
    --in-place) IN_PLACE=1 ;;
    v*) TAG="$arg" ;;
    *)
      echo "usage: sync.sh [--in-place] [v<pstack-claude version>]" >&2
      exit 2
      ;;
  esac
done

if [ "$IN_PLACE" = 0 ] && [ -n "$(git -C "$ROOT" status --porcelain)" ]; then
  echo "working tree is dirty; commit or stash first, or pass --in-place" >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [ -z "$TAG" ]; then
  TAG="$(git ls-remote --tags --refs --sort=-v:refname "$PSTACK_REPO" 'v*' | head -1 | sed 's|.*refs/tags/||')"
fi
git -c advice.detachedHead=false clone -q --depth 1 --branch "$TAG" "$PSTACK_REPO" "$TMP/pstack-claude"
SRC="$TMP/pstack-claude/plugins/pstack"
PSTACK_COMMIT="$(git -C "$TMP/pstack-claude" log -1 --format='%H %cs')"

if [ -f "$MANIFEST" ]; then
  while IFS= read -r path; do
    [ -n "$path" ] && rm -rf "${ROOT:?}/$path"
  done <"$MANIFEST"
fi
: >"$MANIFEST"
mkdir -p "$SKILLS" "$AGENTS" "$HERE/hooks"

vendor_skill() {
  local name
  name="$(basename "$1")"
  if [ -e "$SKILLS/$name" ]; then
    echo "$name collides with a skill that is not vendored; rename one or add it to SKIP" >&2
    exit 1
  fi
  cp -R "$1" "$SKILLS/$name"
  echo ".agents/skills/$name" >>"$MANIFEST"
}

for dir in "$SRC"/skills/*/; do
  case " $SKIP " in *" $(basename "$dir") "*) continue ;; esac
  vendor_skill "$dir"
done

for agent in "$SRC"/agents/*.md; do
  cp "$agent" "$AGENTS/"
  echo ".agents/agents/$(basename "$agent")" >>"$MANIFEST"
done

cp "$SRC/hooks/session-start.sh" "$SRC/hooks/session-start-context.md" "$HERE/hooks/"
perl -0pi -e '
  s{^# Resolve an environment home override.*?\n\}\n\n}{}ms;
  s{^# Each runtime\x27s hooks file passes its own name\. MiniMax.*?\nfi\n}{# Each runtime\x27s hooks file passes its own name.\nruntime="\$\{1:-\}"\n}ms;
  s/^  (?:agy|minimax|codex|copilot|muse|vibe)\)\n.*?^    ;;\n//msg;
  s/\n(?:#[^\n]*\n)*if \[ "\$runtime" = (?:agy|copilot|muse|minimax|vibe) \]; then\n.*?\nfi\n//sg;
  s/^  \[ "\$runtime" != agy \] \|\| printf[^\n]*\n//mg;
  s/\(expected [^)]*\)/(expected claude)/;
  s/^(# PSTACK_SESSION_HOOK=off reaches [^\n]*\n# [^\n]*?sheet survives\.) Off drops the\n.*?\noff=0\n(if [^\n]*\n)  case "\$runtime" in\n.*?\n  esac\n/$1\n$2  exit 0\n/ms;
  s/\n# Orca sets ORCA_TERMINAL_HANDLE.*\z//s;
  s{"\$\{CLAUDE_PLUGIN_ROOT\}/hooks/}{"\$(dirname "\$0")/}g;
  s{\$\{CLAUDE_PLUGIN_ROOT\}/skills/}{\$(dirname "\$0")/../../skills/}g;
  s/^# (?:A literal plugin path|Literal plugin paths)[^\n]*\n//mg;
' "$HERE/hooks/session-start.sh"
echo ".agents/pstack/hooks" >>"$MANIFEST"

for mapping in codex-tools copilot-tools muse-tools minimax-tools agy-tools omp-tools kimi-tools grok opencode-tools vibe-tools dsh-tools freehand-tools; do
  rm "$SKILLS/poteto-mode/references/$mapping.md"
done
# Orca seats run Codex and Antigravity workers beside Claude Code panels.
rm "$SKILLS/poteto-mode/references/orca-seats.md"
# Codex reads agents/openai.yaml for its skill picker.
while IFS= read -r path; do
  [ -f "$ROOT/$path/agents/openai.yaml" ] || continue
  rm "$ROOT/$path/agents/openai.yaml"
  rmdir "$ROOT/$path/agents" 2>/dev/null || true
done <"$MANIFEST"
rm "$SKILLS/setup-pstack/copilot.md" "$SKILLS/poteto-mode/scripts/codex-session-effort.mjs"
DROPPED_RUNTIMES="$DROPPED_RUNTIMES" perl -0pi -e '
  s/^## (?:$ENV{DROPPED_RUNTIMES})\n.*?(?=^## |\z)//msg;
' "$SKILLS/setup-pstack/references/runtimes.md"

vendored_files() {
  while IFS= read -r path; do
    find "$ROOT/$path" -type f \( -name '*.md' -o -name 'check-plan.mjs' \)
  done <"$MANIFEST"
}

vendored_files | while IFS= read -r file; do
  perl -pi -e '
    s/\bpstack:(?=[a-z])//g;
    s/ Plugin agents register under the plugin namespace\. The bare name `poteto-agent` errors\.//;
    s/^- The plugin\x27s four agents register under the plugin namespace: /- The four pstack agents are /;
    s{<plugin>/skills/}{.agents/skills/}g;
    s{(?<=[`\s(])skills/(?=[a-z<])}{.agents/skills/}g;
    s/installed plugin/vendored pstack/g;
    s/the plugin(?:\x27s)? (`SessionStart` )?hook/the $1hook/g;
    s{stamped from `plugins/pstack/models\.json` \(edit there, rerun `tools/generate\.mjs`\)}{stamped from pstack-claude\x27s `plugins/pstack/models.json`}g;
  ' "$file"
  DROPPED_RUNTIMES="$DROPPED_RUNTIMES" perl -pi -e '
    my $drop = $ENV{DROPPED_RUNTIMES};
    $_ = "" if /^On (?:$drop), read the \[platform mapping\]/;
    $_ = "" if /^\| (?:$drop)\b[^|]*\|/;
    $_ = "" if /^`<codex-home>` is /;
    s/ On (?:$drop), read \[`references\/[a-z-]+\.md`\]\(references\/[a-z-]+\.md\) instead\.//g;
    s/ No one of these mappings is a cross-runtime map\./ That mapping is not a cross-runtime map./;
    s/ On Codex, read \[`references\/codex-tools\.md`\]\(references\/codex-tools\.md\) for the Codex equivalent of a Claude tool, model, or skill named by these workflows\.//;
    s/read the \[Codex mapping\]\(\.\.\/poteto-mode\/references\/codex-tools\.md\) or \[Pi mapping\]/read the [Pi mapping]/;
    s/Claude Code, Codex, and other runtimes/Claude Code and other runtimes/g;
    s/Claude Code (?:and|or) Codex (`?SessionStart`? hook)/Claude Code $1/g;
    s/, Codex\x27s sessions and archived sessions under `\$CODEX_HOME` \(default `~\/\.codex`\),/,/;
    s/(That is `effort` on the Claude Code `Agent` call) and `reasoning_effort` on Codex\x27s `spawn_agent`\.(?: On Codex, pass `model` and `reasoning_effort` only as the platform mapping\x27s schema check allows\.)? On Muse it is[^.]*\./$1./;
    s/ On Codex they are left out of the model\x27s skill list and read by path through the \[Codex mapping\]\([^)]*\)\.//;
    s/Pi first looks for the Codex default/Pi first looks for the OpenAI default/;
    s/On Claude Code, and on Codex,.*? when the runtime passes the variable to its hooks, an environment/On Claude Code, an environment/;
    s/keeps the hook off on Claude Code, and on Codex,.*? read only the sheet\./keeps the hook off on Claude Code; the Pi extension reads only the sheet./;
    s/on Claude Code, or on Codex,.*? when the runtime passes the variable to its hooks, say/on Claude Code, say/;
    s/MiniMax Code passes its hooks a fixed set of variables, and the Pi.*? read only the sheet, so do not report it there\./The Pi extension reads only the sheet, so do not report it there./;
    s/ On Codex this requires active-turn metadata or an explicit effort choice\.//;
    s/the Claude Code, Codex, [^.]*? plugins and to the pstack Pi extension/the Claude Code hook and the pstack Pi extension/;
  ' "$file"
done

if leftovers="$({ vendored_files; echo "$HERE/hooks/session-start.sh"; } | xargs grep -nE "$PLUGIN_TERMS|COPILOT_")"; then
  echo "plugin wording survived the rewrite; extend the rules in sync.sh:" >&2
  echo "$leftovers" >&2
  exit 1
fi

if leftovers="$({ vendored_files; echo "$HERE/hooks/session-start.sh"; } | xargs grep -nE "$OTHER_RUNTIME_TERMS" | grep -v 'openai-codex')"; then
  echo "Codex or Copilot guidance survived the rewrite; extend the rules in sync.sh:" >&2
  echo "$leftovers" >&2
  exit 1
fi

{
  echo "source: $PSTACK_REPO"
  echo "version: $TAG"
  echo "commit: $PSTACK_COMMIT"
  echo "skipped: $SKIP"
} >"$UPSTREAM"

cd "$ROOT"

SUMMARY="pstack-claude $TAG: $(grep -c '^.agents/skills/' "$MANIFEST") skills, $(grep -c '^.agents/agents/' "$MANIFEST") agents"
if [ "$IN_PLACE" = 1 ]; then
  echo "$SUMMARY"
elif [ -z "$(git status --porcelain)" ]; then
  echo "$SUMMARY, already up to date"
else
  git switch -q -c "pstack-sync/$TAG"
  git add -A .agents
  git commit -q -m "chore(agents): sync pstack-claude $TAG" -m "$SUMMARY"
  echo "$SUMMARY, committed on pstack-sync/$TAG. Push it and open a PR."
fi
