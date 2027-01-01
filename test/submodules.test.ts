import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lintDiffAgainstGuardrails, parseDiffFiles } from '../src/core/agentHudEngine.ts';

const root = mkdtempSync(join(tmpdir(), 'agent-hud-sub-'));
const top = join(root, 'top');
const inner = join(top, 'libs', 'my sub');
afterAll(() => rmSync(root, { recursive: true, force: true }));

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'protocol.file.allow=always', ...args], { cwd, env, encoding: 'utf8' });
  expect(run.stderr.match(/fatal|error/) ?? '').toBe('');
  return run.stdout;
}

beforeAll(() => {
  const origin = join(root, 'origin');
  mkdirSync(origin);
  mkdirSync(top);
  git(origin, 'init', '-q');
  writeFileSync(join(origin, 'a'), 'a\n');
  git(origin, 'add', '.');
  git(origin, 'commit', '-qm', 'a');
  git(top, 'init', '-q');
  git(top, 'submodule', '--quiet', 'add', origin, 'libs/my sub');
  writeFileSync(join(top, 'ok.ts'), 'x\n');
  git(top, 'add', '.');
  git(top, 'commit', '-qm', 'top');
  writeFileSync(join(top, 'ok.ts'), 'y\n');
  writeFileSync(join(inner, 'a'), 'b\n');
  git(inner, 'commit', '-qam', 'b');
});

const paths = (form: string) => parseDiffFiles(git(top, 'diff', `--submodule=${form}`)).flatMap((f) => f.paths);

describe('submodules in a diff', () => {
  it('a moved submodule counts in every form that git can show it in', () => {
    expect(paths('short')).toEqual(['libs/my sub', 'ok.ts']);
    expect(paths('log')).toEqual(['libs/my sub', 'ok.ts']);
    expect(paths('diff')).toEqual(['libs/my sub/a', 'ok.ts']);
    expect(lintDiffAgainstGuardrails(git(top, 'diff', '--submodule=log'), ['ok.ts']).findings.map((f) => f.severity)).toEqual(['error']);
  });

  it('a submodule with uncommitted changes as well is counted once', () => {
    writeFileSync(join(inner, 'a'), 'c\n');
    expect(paths('log')).toEqual(['libs/my sub', 'ok.ts']);
    expect(paths('diff')).toEqual(['libs/my sub/a', 'ok.ts']);
  });
});
