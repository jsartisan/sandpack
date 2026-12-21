# Claude Code

pstack reads its per-role models from this sheet:

@.agents/pstack-models.md

poteto-mode, the working method that `.agents/rules/pstack.md` says to use, is
loaded here, because Claude project thread sessions load neither
`.claude/skills` nor the SessionStart hooks. Its relative links, such as
`../<name>/SKILL.md` and `playbooks/`, resolve from
`.agents/skills/poteto-mode/`:

@.agents/skills/poteto-mode/SKILL.md
