import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildRevertPatch, HUD_SESSIONS } from '../src/core/agentHudEngine.ts';
import { parseTranscript, revertAll } from '../src/core/transcript.ts';

const root = mkdtempSync(join(tmpdir(), 'agent-hud-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const env = { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CEILING_DIRECTORIES: root };

function apply(cwd: string, patch: string) {
  const run = spawnSync('git', ['apply', '-'], { cwd, env, input: patch, encoding: 'utf8' });
  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
}

/** Hunks as Claude Code records them, made by git from the two versions. */
function structuredPatch(before: string, after: string) {
  writeFileSync(join(root, 'old'), before);
  writeFileSync(join(root, 'new'), after);
  const out = spawnSync('git', ['diff', '--no-index', '--no-color', 'old', 'new'], { cwd: root, env, encoding: 'utf8' }).stdout;
  return out.split(/^(?=@@ )/m).slice(1).map((h) => {
    const [head, ...lines] = h.replace(/\n$/, '').split('\n');
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(head)!;
    return { oldStart: Number(m[1]), oldLines: Number(m[2] ?? 1), newStart: Number(m[3]), newLines: Number(m[4] ?? 1), lines };
  });
}

let n = 0;
const call = (name: string, input: object, result: object, extra: object = {}) => {
  const id = `toolu_${++n}`;
  return [
    { type: 'assistant', timestamp: '2026-12-24T00:00:00.000Z', cwd: join(root, 'p'), message: { id: `m${n}`, content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 7 } }, ...extra },
    { type: 'user', timestamp: '2026-12-24T00:00:01.500Z', toolUseResult: result, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] }, ...extra },
  ];
};
const jsonl = (entries: object[]) => entries.map((e) => JSON.stringify(e)).join('\n');

describe('transcript', () => {
  it('gives the tokens of a reply to its first tool call, also when text comes first and the count grows', () => {
    const line = (id: string, output_tokens: number, block: object) => ({ type: 'assistant', message: { id, content: [block], usage: { input_tokens: 1, output_tokens } } });
    const use = (id: string) => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } });
    const report = parseTranscript(jsonl([
      line('m-text', 3, { type: 'text', text: 'I will look.' }),
      line('m-text', 3, use('a')),
      line('m-text', 90, use('b')),
      line('m-only', 40, { type: 'text', text: 'Done.' }),
      line('m-next', 20, use('c')),
    ]));
    expect(report.session.steps.map((s) => s.tokens)).toEqual([90, 0, 20]);
    expect(report.outputTokens).toBe(150);
  });

  it('undoes every recorded edit with git apply, whatever the file names and line ends', () => {
    const cwd = join(root, 'p');
    const files: Array<[string, string, string]> = [
      ['src/a.ts', Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n') + '\n', Array.from({ length: 60 }, (_, i) => (i === 5 || i === 50 ? 'changed' : `line ${i}`)).join('\n') + '\n'],
      ['with space/b "q".txt', 'one\ntwo', 'one\nthree\ntwo'],
      ['tab\tname.txt', '-- dash\nx\n', '++ plus\nx\n'],
    ];
    const entries: object[] = [];
    for (const [path, before, after] of files) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), after);
      entries.push(...call('Edit', { file_path: join(cwd, path) }, { filePath: join(cwd, path), structuredPatch: structuredPatch(before, after) }));
    }
    // The same file edited a second time: the later edit has to be undone first.
    const [path, , second] = files[0];
    const third = second.replace('changed', 'changed again');
    writeFileSync(join(cwd, path), third);
    entries.push(...call('Edit', { file_path: join(cwd, path) }, { filePath: join(cwd, path), structuredPatch: structuredPatch(second, third) }));
    for (const [name, content] of [['new file.txt', 'a\nb'], ['new.txt', 'a\n']]) {
      writeFileSync(join(cwd, name), content);
      chmodSync(join(cwd, name), 0o644);
      entries.push(...call('Write', { file_path: join(cwd, name) }, { type: 'create', filePath: join(cwd, name), content, structuredPatch: [], originalFile: null }));
    }
    const { session } = parseTranscript(jsonl(entries));
    apply(cwd, revertAll(session.steps));
    for (const [name, before] of files) expect(readFileSync(join(cwd, name), 'utf8')).toBe(before);
    expect(existsSync(join(cwd, 'new.txt')) || existsSync(join(cwd, 'new file.txt'))).toBe(false);
  });

  it('counts the usage of a reply once and takes times, failures and gaps from the file', () => {
    const [use, result] = call('Bash', { command: 'false\nsecond line' }, {});
    const failed = { ...result, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${n}`, is_error: true, content: [{ type: 'text', text: 'x'.repeat(400) }] }] } };
    const again = { ...use, message: { ...(use as { message: object }).message, content: [{ type: 'text', text: 'abcd' }] } };
    const [lost] = call('Read', { file_path: '/x' }, {}, { isSidechain: true });
    const report = parseTranscript([jsonl([{ type: 'user', message: { content: 'Fix it' } }, use, again, failed, lost]), 'not json', '[]', 'null'].join('\n'));
    expect(report.session.name).toBe('Fix it');
    expect(report.session.steps[0]).toMatchObject({ action: 'Bash', target: 'false', outcome: 'fail', durationMs: 1500, tokens: 7 });
    expect(report.session.steps[1]).toMatchObject({ agent: 'subagent', outcome: 'warn', durationMs: 0 });
    expect(report.outputTokens).toBe(14);
    expect(report.skippedLines).toBe(3);
    expect(report.context.map((c) => [c.label, c.tokens])).toEqual([
      ['First request: system prompt, tools, first message (measured)', 100],
      ['Replies', 1],
      ['Tool call inputs', Math.ceil(JSON.stringify({ command: 'false\nsecond line' }).length / 4)],
      ['Bash results', 100],
    ]);
  });

  it('survives damaged and hostile records', () => {
    const odd = [null, 1, {}, { type: 'assistant' }, { type: 'assistant', message: { content: [null, 1, { type: 'tool_use' }, { type: 'tool_use', id: 'a', name: 5, input: 'x' }], usage: { output_tokens: -5 } } }, { type: 'user', toolUseResult: { filePath: '/x', structuredPatch: [{ oldStart: 1 }] }, message: { content: [{ type: 'tool_result', tool_use_id: 'a' }] } }];
    const report = parseTranscript(odd.map((e) => JSON.stringify(e)).join('\n'));
    expect(report.session.steps).toHaveLength(1);
    expect(report.session.steps[0].revertPatch).toBeUndefined();
    expect(report.outputTokens).toBe(0);
    expect(parseTranscript('').session.steps).toEqual([]);
  });

  it('the example revert patches apply to a file at the place they name', () => {
    for (const step of HUD_SESSIONS.flatMap((s) => s.steps).filter((s) => s.afterSnippet)) {
      const cwd = mkdtempSync(join(root, 'demo-'));
      const above = Array.from({ length: (step.startLine ?? 1) - 1 }, (_, i) => `// ${i}\n`).join('');
      const below = step.startLine ? '\n}\n' : '\n';
      mkdirSync(dirname(join(cwd, step.target)), { recursive: true });
      writeFileSync(join(cwd, step.target), above + step.afterSnippet + below);
      apply(cwd, buildRevertPatch(step));
      expect(readFileSync(join(cwd, step.target), 'utf8')).toBe(above + step.beforeSnippet + below);
    }
  });
});
