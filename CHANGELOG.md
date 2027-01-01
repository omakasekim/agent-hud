# Changelog

All notable changes to agent-hud are documented in this file.

## [0.2.1] - 2027-01-02

### Fixed
- Guardrails: with `diff.submodule=log` git shows a moved submodule as one line of text, and `lint` passed it although it was out of scope.
- Skills: a comment after a quoted name or after `>-` was read as part of the value, so a valid `SKILL.md` was reported as broken. A description that is only a comment, `~` or `null` counted as present.
- Transcripts: a reply that starts with text or thinking gave its tool calls no tokens, and a token count that grows over the lines of one reply was read too low.

## [0.2.0] - 2026-12-24

### Added
- The command line tool now does the work: `lint` checks a diff, `skills` checks a folder of `SKILL.md` files, `trace` summarises a Claude Code transcript and prints a patch that undoes its edits. Before, it printed the branch name and a link.
- The workbench opens a Claude Code transcript and a skills folder. Until now it could only show built-in examples; these are now marked as example data.
- An allowed scope can be a folder (`src/`).

### Fixed
- Guardrails: renames, mode changes and binary files were not checked at all, and quoted paths were misread. Added lines that look like a file header could hide or invent a file. The file list now equals git's own on 400 random repositories with renames, odd names and seven kinds of diff options.
- The score never went below 15. The "for a targeted bugfix" remark was a guess.
- Revert patches began at line 1 without context, so `git apply` refused them for any edit further down.
- The SVG and PNG export showed the skill graph in every view, and names with `<` or `&` made it invalid. Each view now exports its own data.
- Ctrl+R and Cmd+1 triggered the app's own shortcuts; Share and PNG export reported success even when they failed; Space on a focused button also started the replay.

## [0.1.0] - 2026-12-22

First tagged release. `package.json` previously said `1.0.0`, but that version was never tagged or published; it is renumbered to `0.1.0` to follow the project's pre-1.0 versioning.

### Fixed
- **Guardrail scope check matched raw suffixes**: `allowed: a.ts` whitelisted `src/data.ts`, because the check was `file.endsWith(allowed)`. Matching now requires the same path or a `/`-bounded suffix.
- **Deleting an unrequested file went unflagged**: a `+++ /dev/null` header did not match the `+++ b/<path>` pattern, so the file was never scope-checked. Deletions are now checked against the `--- a/<path>` side.
- **`--no-prefix` diffs and timestamped headers were ignored**: `+++ src/x.ts` and `+++ b/x.ts<TAB>2026-...` headers are now parsed (prefix optional, timestamp dropped).
- **Added lines starting with `++` were miscounted**: an added `++i;` (diff line `+++i;`) was treated as a file header and not counted. Headers are now recognised only as a `--- `/`+++ ` pair.
- **Skill trigger collisions were case-sensitive and counted duplicates**: `Test` vs `test` was missed, and a skill listing `test` twice turned one shared keyword into a `conflict`. Triggers are now trimmed, lowercased and de-duplicated.
- **Share links with an unknown mode showed an empty workbench**: hash state is now validated (`resolveShareState`), falling back to the trace view and the first session.

### Security
- Dev toolchain: `vite` 5.4 -> 8.4, `vitest` 2.1 -> 5.1, `@vitejs/plugin-react` 4.7 -> 6.3. Clears all 6 `npm audit` findings (3 critical: tinypool prototype-pollution RCE GHSA-5gmw-xhrv-c9v3 / GHSA-85c8-ppgw-ccpr; 3 moderate: vitest mocker GHSA-82fw-gwwq-j7x9 / GHSA-qxg6-89mg-rqv8, esbuild dev server GHSA-67mh-4wv8-2f99). `npm audit`: 6 -> 0.

### Changed
- Production bundle: JS 185.07 kB -> 178.86 kB (gzip 57.80 -> 57.25 kB), CSS 17.46 kB -> 15.97 kB with the same 246 rules; build time 641 ms -> 287 ms.
- Node.js 20.19+ or 22.12+ is now required for development (Vite 8).
- `plugin/SKILL.md` now describes what `plugin/cli.mjs` actually prints (git branch and workbench URL); the analyses run in the web workbench.
- Tests: 3 -> 9.
