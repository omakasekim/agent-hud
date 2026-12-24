---
name: agent-hud
description: >
  Checks a diff for files outside the requested scope, finds format problems and overlaps in SKILL.md files, and summarises Claude Code transcripts with patches that undo recorded edits. Use before handing over a change, when skills compete with each other, or to see what a past session did.
license: MIT
---

# agent-hud

Run the commands from a clone of https://github.com/omakasekim/agent-hud (Node.js 22.18 or newer, no install step). They write no files and use no network.

## Before handing over a change
```bash
git diff | node plugin/cli.mjs lint --allow src/feature/ --allow test/feature.test.ts --json
```
Allow the files the user asked for. Exit code 1 means that other files are touched: undo those edits or explain them. Warnings (wrapper classes, debug output, more than 40 added lines) are hints to look at, not errors.

## When skills compete or do not load
```bash
node plugin/cli.mjs skills path/to/skills --json
```
Fix the listed problems first, then names used twice. An overlap means that two descriptions share many words: read both and make clear when each applies.

## What a session did
```bash
node plugin/cli.mjs trace session.jsonl
node plugin/cli.mjs trace session.jsonl --revert | git apply --check
```
`--revert` covers edits made with the edit and write tools, not those made by shell commands. Apply it only after the user agrees.

## In the browser
https://omakasekim.github.io/agent-hud/ shows the same with graphs. Sessions and token figures marked as example data are invented.
