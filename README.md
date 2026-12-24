# agent-hud

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-a78bfa?style=flat-square)](https://omakasekim.github.io/agent-hud/)
[![Plugin: SKILL.md + CLI](https://img.shields.io/badge/Plugin-SKILL.md%20%2B%20CLI-10b981?style=flat-square)](plugin/SKILL.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8?style=flat-square)](LICENSE)

> **Check what a coding agent did, and the skills it uses.** A command line tool and a browser workbench for Claude Code transcripts, `SKILL.md` files and diffs.

## What it does

| Part | Your own data | Examples in the workbench |
| :--- | :--- | :--- |
| Action trace | Opens a Claude Code transcript (`.jsonl`): steps, failures, times, and a `git apply` patch that undoes each recorded edit | Three short invented sessions (browser agent, reverse engineering, parallel refactor) |
| Skills | Reads a folder of `SKILL.md` files: format problems, names used twice, descriptions that overlap, which skill names another | Six sample skills with trigger words |
| Guardrails | Checks any unified or git diff for files outside the allowed scope, wrapper classes, debug output and size | A sample diff |
| Tokens | From an opened transcript | Invented figures, marked as such |

Files are read in the browser tab or by the local command. Nothing is uploaded, and share links carry only the view and the chosen example. For a deeper replay of transcripts see [agent-replay](https://github.com/omakasekim/agent-replay).

## Command line

Needs Node.js 22.18 or newer, and no `npm install`. It writes no files.

```bash
git diff | node plugin/cli.mjs lint --allow src/ --allow test/
node plugin/cli.mjs skills ~/.claude/skills
node plugin/cli.mjs trace session.jsonl
node plugin/cli.mjs trace session.jsonl --revert | git apply --check
```

All but `--revert` take `--json`. `lint` exits with 1 when a file is out of scope, `skills` when it finds a problem or a name used twice, and all exit with 2 when the input cannot be read. To let an agent use it, copy `plugin/SKILL.md` into its skills folder and keep this repository at hand.

## Architecture
```mermaid
flowchart LR
  LOG[Claude Code transcript] --> HUD[Action Timeline & Revert Patcher]
  SK[SKILL.md files] --> TOPO[Problems & Overlap Graph]
  DIFF[Proposed Patch + CLAUDE.md] --> LINT[Karpathy Guardrail Linter]
  LOG --> TOK[Token Breakdown]
```

## Rules

**Diff scope**
- An allowed path matches a file when it is the same path or a trailing path segment of it: `rateLimit.ts` and `src/rateLimit.ts` both match `src/rateLimit.ts`, but `a.ts` does not match `src/data.ts`. A path that ends with `/` is a folder, counted from the top of the diff's paths.
- Every touched file counts: edits, deletions, both sides of a rename, mode changes and binary files. Paths are read with or without `a/` and `b/`, and with git's quoting.
- Hunk lengths decide what is content, so an added line that looks like a file header is not taken for one.
- Score: 100, minus 28 for each file out of scope and 14 for each other finding, not below 0. A patch counts as large from 41 added lines.

**Skills**
- A name has 1 to 64 lower-case letters, digits and single hyphens and equals its folder; a description is present and has at most 1024 characters.
- Two descriptions overlap when they share at least four words and 30% of the shorter one's words, common words left out. This finds candidates to read, not proven misrouting.

**Transcripts**
- Tokens of the first request and of replies are the values recorded in the file. The rest is estimated at 4 characters per token, and covers the whole session, also text that was later dropped from the context.
- The time of a step runs from the call to its result, so waiting for a permission is included.
- Edits made by shell commands are not recorded as edits and have no revert patch.

## Development
Requires Node.js 20.19+ or 22.12+ (Vite 8).
```bash
npm ci
npm test          # vitest
npm run typecheck
npm run build     # static workbench in dist/
```
