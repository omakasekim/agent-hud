import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { lintDiffAgainstGuardrails, parseDiffFiles } from '../src/core/agentHudEngine.ts';

const dir = mkdtempSync(join(tmpdir(), 'agent-hud-cli-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('files of a diff', () => {
  it('sees renames, mode changes and binary files, which have no +++ line', () => {
    const diff = [
      'diff --git a/src/old name.ts b/lib/new.ts', 'similarity index 100%', 'rename from src/old name.ts', 'rename to lib/new.ts',
      'diff --git a/run.sh b/run.sh', 'old mode 100644', 'new mode 100755',
      'diff --git a/logo with space.png b/logo with space.png', 'index 1..2 100644', 'Binary files a/logo with space.png and b/logo with space.png differ',
      'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"', '--- "a/caf\\303\\251.ts"', '+++ "b/caf\\303\\251.ts"', '@@ -1 +1 @@', '-a', '+b',
    ].join('\n');
    expect(parseDiffFiles(diff).map((f) => f.paths)).toEqual([['src/old name.ts', 'lib/new.ts'], ['run.sh'], ['logo with space.png'], ['café.ts']]);
    expect(lintDiffAgainstGuardrails(diff, ['lib/']).findings).toHaveLength(4);
  });

  it('content that looks like a header is content, and hides nothing', () => {
    const diff = '--- a/src/a.sql\n+++ b/src/a.sql\n@@ -1,2 +1,3 @@\n--- a/other.ts\n+++ b/allowed.ts\n+x\n keep\n--- a/evil.ts\n+++ b/evil.ts\n@@ -1 +1 @@\n-a\n+b\n';
    expect(parseDiffFiles(diff)).toEqual([{ paths: ['src/a.sql'], added: ['++ b/allowed.ts', 'x'] }, { paths: ['evil.ts'], added: ['b'] }]);
  });

  it('a --no-prefix diff keeps a real folder named "a"', () => {
    expect(parseDiffFiles('--- a/x.ts\n+++ a/x.ts\n@@ -1 +1 @@\n-a\n+b')[0].paths).toEqual(['a/x.ts']);
  });

  it('scores down to 0, and stays fast on long lines', () => {
    const many = Array.from({ length: 9 }, (_, i) => `--- a/f${i}\n+++ b/f${i}\n@@ -1 +1 @@\n-a\n+b`).join('\n');
    expect(lintDiffAgainstGuardrails(many, ['only.ts']).score).toBe(0);
    const start = performance.now();
    lintDiffAgainstGuardrails(`--- a/x\n+++ b/x\n@@ -0,0 +1,2 @@\n+${'class A'.repeat(100_000)}\n+class ${'A'.repeat(500_000)}`, []);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('command line', () => {
  const cli = (args: string[], input = '') => {
    const run = spawnSync(process.execPath, ['plugin/cli.mjs', ...args], { encoding: 'utf8', input });
    return { code: run.status, out: run.stdout, err: run.stderr };
  };

  it('lint reads standard input and fails for files out of scope', () => {
    const diff = '--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1 @@\n-a\n+b\n';
    expect(cli(['lint', '--allow', 'src/'], diff).code).toBe(0);
    const run = cli(['lint', '--allow', 'lib/', '--json'], diff);
    expect(run.code).toBe(1);
    expect(JSON.parse(run.out)).toMatchObject({ files: 1, score: 72 });
  });

  it('skills finds files in folders and keeps control characters out of the terminal', () => {
    mkdirSync(join(dir, 's/one'), { recursive: true });
    writeFileSync(join(dir, 's/one/SKILL.md'), '---\nname: "\\u001b[31mx"\ndescription: d\n---\n');
    const run = cli(['skills', join(dir, 's')]);
    expect(run.code).toBe(1);
    expect(run.out).not.toContain('\u001b');
    expect(run.out).toContain('1 SKILL.md files, 1 problems');
  });

  it('wrong usage exits with 2 and a short message', () => {
    for (const args of [['nope'], ['lint'], ['skills'], ['skills', join(dir, 'missing')], ['trace'], ['trace', join(dir, 'missing')], ['trace', 'package.json'], ['toString'], ['--bogus']]) {
      const run = cli(args);
      expect(run.code, args.join(' ')).toBe(2);
      expect(run.err).toMatch(/^agent-hud: [^\n]+\n$/);
    }
  });
});
