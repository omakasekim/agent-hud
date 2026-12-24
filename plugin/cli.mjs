#!/usr/bin/env node
// Runs the workbench's own engine in the terminal. Reads only what it is given, writes no files, uses no network.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { lintDiffAgainstGuardrails } from '../src/core/agentHudEngine.ts';
import { analyzeSkillFiles } from '../src/core/skillFiles.ts';
import { parseTranscript, revertAll } from '../src/core/transcript.ts';

const USAGE = `agent-hud: check what a coding agent did, and the skills it uses

  git diff | node plugin/cli.mjs lint [FILE | -] [--allow PATH]... [--json]
      Files outside the allowed paths, wrapper classes, debug output and very large patches.
      PATH is a file, the end of a path (rateLimit.ts), or a folder when it ends with /.
  node plugin/cli.mjs skills FOLDER... [--json]
      Format problems in SKILL.md files, names used twice, and descriptions that overlap.
  node plugin/cli.mjs trace SESSION.jsonl [--revert | --json]
      Steps, failures and token use of a Claude Code transcript. --revert prints a patch that undoes
      its recorded edits, for: git apply --check

Exit codes: 0 fine, 1 lint found files out of scope or skills found a problem, 2 wrong usage or unreadable input`;

class UsageError extends Error {}

/** Text from a transcript, diff or skill must not be able to control the terminal. */
const plain = (text) => String(text).replace(/[\p{Cc}\p{Cf}]/gu, '?');
const read = (file) => readFileSync(file === '-' ? 0 : file, 'utf8');

function lint([file = '-', extra], values) {
  if (extra !== undefined) throw new UsageError(`unexpected argument "${extra}"`);
  const report = lintDiffAgainstGuardrails(read(file), values.allow ?? []);
  if (report.files === 0) throw new UsageError('no diff in the input');
  const code = report.findings.some((f) => f.severity === 'error') ? 1 : 0;
  if (values.json) return { text: JSON.stringify(report, null, 2), code };
  return { text: [`Score ${report.score}/100, ${report.files} files, ${report.addedLines} added lines`, ...report.findings.map((f) => `  ${f.severity.toUpperCase().padEnd(5)} ${f.rule}: ${plain(f.detail)}`)].join('\n'), code };
}

function findSkills(folders) {
  const files = [];
  const seen = new Set();
  const visit = (folder) => {
    // Skills are often linked into place; the real path keeps a loop of links from running forever.
    const real = realpathSync(folder);
    if (seen.has(real)) return;
    seen.add(real);
    for (const name of readdirSync(folder).sort()) {
      if (name === 'node_modules' || name === '.git') continue;
      const path = join(folder, name);
      const info = statSync(path, { throwIfNoEntry: false });
      if (info?.isDirectory()) visit(path);
      else if (info?.isFile() && name === 'SKILL.md') files.push({ path, text: readFileSync(path, 'utf8') });
    }
  };
  for (const folder of folders) {
    if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new UsageError(`not a folder: ${folder}`);
    visit(folder);
  }
  return files;
}

function skills(folders, values) {
  if (folders.length === 0) throw new UsageError('skills needs at least one folder');
  const files = findSkills(folders);
  if (files.length === 0) throw new UsageError(`no SKILL.md under ${folders.join(', ')}`);
  const report = analyzeSkillFiles(files);
  const code = report.problems.length > 0 || report.conflicts.some((c) => c.severity === 'conflict') ? 1 : 0;
  if (values.json) return { text: JSON.stringify({ files: files.length, problems: report.problems, conflicts: report.conflicts }, null, 2), code };
  return {
    text: [
      `${files.length} SKILL.md files, ${report.problems.length} problems, ${report.conflicts.length} overlaps`,
      ...report.problems.map((p) => `  PROBLEM  ${plain(p.path)}: ${plain(p.detail)}`),
      ...report.conflicts.map((c) => `  ${c.severity.toUpperCase().padEnd(8)} ${plain(c.skillA)} and ${plain(c.skillB)}: ${plain(c.reason)}`),
    ].join('\n'),
    code,
  };
}

function trace([file, extra], values) {
  if (!file || extra !== undefined) throw new UsageError('trace needs one transcript file');
  const { session, context, outputTokens, skippedLines } = parseTranscript(read(file));
  if (session.steps.length === 0 && context.length === 0) throw new UsageError('no Claude Code conversation in this file');
  if (values.revert) return { text: revertAll(session.steps).replace(/\n$/, ''), code: 0 };
  if (values.json) return { text: JSON.stringify({ steps: session.steps, context, outputTokens, skippedLines }, null, 2), code: 0 };
  const failed = session.steps.filter((s) => s.outcome === 'fail').length;
  return {
    text: [
      `${session.steps.length} tool calls, ${failed} failed, ${session.steps.filter((s) => s.revertPatch).length} edits, ${outputTokens} output tokens${skippedLines ? `, ${skippedLines} unreadable lines` : ''}`,
      ...session.steps.map((s, i) => `  ${String(i + 1).padStart(4)}  ${s.outcome === 'warn' ? '----' : s.outcome.toUpperCase().padEnd(4)}  ${String((s.durationMs / 1000).toFixed(1)).padStart(7)}s  ${plain(s.action)}  ${plain(s.target).slice(0, 100)}`),
      'Tokens that went through the main conversation (4 characters counted as one, unless marked as measured):',
      ...context.map((c) => `  ${String(c.tokens).padStart(8)}  ${plain(c.label)}`),
    ].join('\n'),
    code: 0,
  };
}

const COMMANDS = { lint, skills, trace };

try {
  const flag = { type: 'boolean' };
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { allow: { type: 'string', multiple: true }, json: flag, revert: flag, help: { ...flag, short: 'h' } },
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
  } else {
    if (!Object.hasOwn(COMMANDS, command)) throw new UsageError(`unknown command "${command}"; try --help`);
    const out = COMMANDS[command](rest, values);
    console.log(out.text);
    process.exitCode = out.code;
  }
} catch (err) {
  if (!(err instanceof UsageError) && !String(err.code).startsWith('ERR_PARSE_ARGS') && !err.syscall) throw err;
  console.error(`agent-hud: ${plain(err.message)}`);
  process.exitCode = 2;
}
