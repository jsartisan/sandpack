# pstack in this repo

The working method comes from
[pstack](https://github.com/cursor/plugins/tree/main/pstack), through the
[pstack-claude](https://github.com/michael-denyer/pstack-claude) port, which
translates it for Claude Code. Its skills are vendored into `.agents/skills/`
and its agents into `.agents/agents/`, under plain names such as `poteto-mode`,
`how` and `poteto-agent`. `.claude/skills`, `.claude/agents` and `.claude/rules`
are symlinks into `.agents/`. `.agents/pstack/UPSTREAM` pins the version and
`.agents/pstack/MANIFEST` lists the vendored paths. Do not edit a vendored file
by hand, because the next sync overwrites it. Record a disagreement in this
file instead. To take a newer upstream, run `.agents/pstack/sync.sh`, which
commits the update on a `pstack-sync/<tag>` branch.

- Use `poteto-mode` for any task that touches more than one file, involves a
  design choice, or is a bug or performance issue whose cause is not yet known.
- Claude project thread sessions load neither `.claude/skills`,
  `.claude/agents` nor the SessionStart hooks, but they do load
  `~/.claude/skills` and `~/.claude/agents`. The cloud environment's setup
  script runs `scripts/link-repo-skills.sh`, which symlinks every vendored
  skill and agent there. In a session that is already running, run
  `bash scripts/link-repo-skills.sh --copy` instead. Until the copied agents
  register, spawn `general-purpose` in place of `poteto-agent` and tell it to
  read `.agents/skills/poteto-mode/SKILL.md` before any work. `CLAUDE.md`
  imports that file, so poteto-mode is in context from the start of every
  session anyway.
- Model choices live in `.agents/pstack-models.md`, which `CLAUDE.md` imports.
