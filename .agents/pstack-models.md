# pstack model configuration

Per-role model overrides for the vendored pstack skills. Each skill names its
defaults, most in a Models section, and the values here replace them. This
repo does not use Fable, so every role that defaults to `fable` runs on `opus`,
and the review panels drop their Fable seat. Do not pass `model: "fable"` to the `Agent`
tool.

feature, refactoring: opus
bug-fix: opus
perf-issue: opus
hillclimb: opus
judgment and prose: opus
strongest judgment: opus
arena runners: opus, sonnet, haiku
arena cross-judge pool: opus, sonnet, haiku
swarm workers: opus
interrogate reviewers: opus, sonnet, haiku
thermos reviewers: opus
no-comments reviewer: opus

default effort: session
