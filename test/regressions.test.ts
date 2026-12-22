import { describe, expect, it } from 'vitest';
import { detectSkillConflicts, lintDiffAgainstGuardrails, resolveShareState, type SkillNode } from '../src/core/agentHudEngine.ts';

const scopeErrors = (diff: string, allowed: string[]) =>
  lintDiffAgainstGuardrails(diff, allowed).findings.filter((f) => f.rule.includes('Touch Only Requested Files'));

describe('guardrail linter scope checks', () => {
  it('matches allowed files on path boundaries, not raw suffixes', () => {
    const diff = '--- a/src/data.ts\n+++ b/src/data.ts\n@@ -1 +1 @@\n-a\n+b';
    expect(scopeErrors(diff, ['a.ts'])).toHaveLength(1);
    expect(scopeErrors(diff, ['data.ts'])).toHaveLength(0);
    expect(scopeErrors(diff, ['src/data.ts'])).toHaveLength(0);
  });

  it('flags deletion of an unrequested file (+++ /dev/null)', () => {
    const diff = [
      '--- a/src/rateLimit.ts', '+++ b/src/rateLimit.ts', '@@ -1 +1 @@', '-a', '+b',
      '--- a/config/secrets.json', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-{', '-}',
    ].join('\n');
    const errs = scopeErrors(diff, ['src/rateLimit.ts']);
    expect(errs).toHaveLength(1);
    expect(errs[0].detail).toContain('config/secrets.json');
  });

  it('reads headers from --no-prefix diffs and strips header timestamps', () => {
    const diff = '--- src/other.ts\t2026-12-01 10:00:00\n+++ src/other.ts\t2026-12-01 10:00:01\n@@ -1 +1 @@\n-a\n+b';
    const errs = scopeErrors(diff, ['src/rateLimit.ts']);
    expect(errs).toHaveLength(1);
    expect(errs[0].detail).toContain('"src/other.ts"');
  });

  it('counts an added line that starts with "++" inside a hunk instead of treating it as a file header', () => {
    const diff = '--- a/src/loop.ts\n+++ b/src/loop.ts\n@@ -1,1 +1,2 @@\n i = 0;\n+++i;';
    const report = lintDiffAgainstGuardrails(diff, ['src/loop.ts']);
    expect(report.addedLines).toBe(1);
    expect(scopeErrors(diff, ['src/loop.ts'])).toHaveLength(0);
  });
});

describe('skill trigger conflicts', () => {
  const node = (id: string, triggers: string[]): SkillNode => ({ id, name: id, source: id, triggers, tools: [], handoffs: [], x: 0, y: 0 });

  it('compares triggers case-insensitively and ignores duplicates within one skill', () => {
    const conflicts = detectSkillConflicts([node('a', ['test', 'test', 'Plan']), node('b', [' Test'])]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].overlappingTriggers).toEqual(['test']);
    expect(conflicts[0].severity).toBe('overlap');
  });
});

describe('share state', () => {
  it('drops unknown modes and session ids from a share link', () => {
    expect(resolveShareState({ mode: 'bogus', sessionId: 'nope' })).toEqual({ mode: 'trace', sessionId: 'openclaw-os' });
    expect(resolveShareState({ mode: 'skills', sessionId: 'rea-re' })).toEqual({ mode: 'skills', sessionId: 'rea-re' });
    expect(resolveShareState(null)).toEqual({ mode: 'trace', sessionId: 'openclaw-os' });
    expect(resolveShareState('x' as unknown)).toEqual({ mode: 'trace', sessionId: 'openclaw-os' });
  });
});
