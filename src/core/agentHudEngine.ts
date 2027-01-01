export interface HudStep {
  id: string;
  agent: string;
  action: string;
  target: string;
  outcome: 'ok' | 'warn' | 'fail';
  tokens: number;
  durationMs: number;
  stateKind: 'dom' | 'disasm' | 'diff' | 'result';
  statePreview: string;
  beforeSnippet?: string;
  afterSnippet?: string;
  /** Line at which the snippets begin in the file; 1 if not given. */
  startLine?: number;
  /** Ready patch, for steps read from a transcript. */
  revertPatch?: string;
}

export interface HudSessionPreset {
  id: string;
  name: string;
  ecosystem: string;
  steps: HudStep[];
}

export const HUD_SESSIONS: HudSessionPreset[] = [
  {
    id: 'openclaw-os',
    name: 'openclaw Browser & OS Action Trace',
    ecosystem: 'openclaw · AutoGPT',
    steps: [
      { id: 's1', agent: 'openclaw', action: 'Navigate & Snapshot DOM', target: 'https://dashboard.local/billing', outcome: 'ok', tokens: 1840, durationMs: 420, stateKind: 'dom', statePreview: '<button data-testid="rotate-key">Rotate Signing Key</button>\n<status>Active Key: k_2026_01</status>' },
      { id: 's2', agent: 'openclaw', action: 'Click Interactive Element', target: '[data-testid="rotate-key"]', outcome: 'ok', tokens: 960, durationMs: 190, stateKind: 'dom', statePreview: '<modal role="dialog">Confirm rotation with 3600s grace window?</modal>' },
      { id: 's3', agent: 'openclaw', action: 'Patch Local Config File', target: 'config/keyring.json', outcome: 'ok', tokens: 1420, durationMs: 65, stateKind: 'diff', statePreview: 'Updated activeKeyId -> k_2026_02', beforeSnippet: '{\n  "activeKeyId": "k_2026_01",\n  "graceSec": 0\n}', afterSnippet: '{\n  "activeKeyId": "k_2026_02",\n  "graceSec": 3600\n}' },
      { id: 's4', agent: 'openclaw', action: 'Verify Health Probe', target: 'GET /api/health', outcome: 'ok', tokens: 780, durationMs: 88, stateKind: 'dom', statePreview: 'HTTP 200 OK · {"keyring":"k_2026_02","graceActive":true}' },
    ],
  },
  {
    id: 'rea-re',
    name: 'rea Binary Reverse-Engineering Call Graph',
    ecosystem: 'rea · deepseek-harness',
    steps: [
      { id: 'r1', agent: 'rea', action: 'Inspect Mach-O Load Image', target: 'vault_daemon (arm64)', outcome: 'ok', tokens: 2100, durationMs: 140, stateKind: 'disasm', statePreview: 'LC_SEGMENT_64 __TEXT 0x100000000..0x100048000\nEntry: _verify_ed25519_sig @ 0x100012a40' },
      { id: 'r2', agent: 'rea', action: 'Decompile Pseudo-C Procedure', target: '_verify_ed25519_sig', outcome: 'ok', tokens: 3420, durationMs: 610, stateKind: 'disasm', statePreview: 'int verify_ed25519_sig(uint8_t *msg, size_t len, uint8_t *sig) {\n  if (len == 0) return -1;\n  return crypto_sign_verify_detached(sig, msg, len, PUBKEY);\n}' },
      { id: 'r3', agent: 'rea', action: 'Trace Callers & Xrefs', target: '0x100012a40 -> 3 callers', outcome: 'warn', tokens: 1680, durationMs: 220, stateKind: 'disasm', statePreview: 'XREF 0x100014088: _handle_rpc_frame (missing length check)\nXREF 0x100018f10: _bootstrap_peer' },
    ],
  },
  {
    id: 'opencode-edit',
    name: 'opencode Parallel Multi-File Refactor',
    ecosystem: 'opencode · claw-code · superpowers',
    steps: [
      { id: 'o1', agent: 'opencode', action: 'Parallel Edit (worker-1)', target: 'src/rateLimit.ts', outcome: 'ok', tokens: 2240, durationMs: 310, stateKind: 'diff', statePreview: 'Switched fixed window -> atomic Lua ZSET', startLine: 12, beforeSnippet: 'export async function check(key: string, now: number, max: number) {\n  const rem = await redis.incr(key);\n  return rem <= max;', afterSnippet: 'export async function check(key: string, now: number, max: number) {\n  const rem = await redis.eval(SLIDING_LUA, 1, key, now, max);\n  return rem <= max;' },
      { id: 'o2', agent: 'opencode', action: 'Run Verification Suite', target: 'vitest run', outcome: 'fail', tokens: 1590, durationMs: 740, stateKind: 'diff', statePreview: 'FAIL expected 429, received 200 (missing ARGV[3])' },
      { id: 'o3', agent: 'opencode', action: 'Fix Lua Argument Count', target: 'src/rateLimit.ts', outcome: 'ok', tokens: 1380, durationMs: 240, stateKind: 'diff', statePreview: 'Passed crypto.randomUUID() as ARGV[3]', startLine: 12, beforeSnippet: 'export async function check(key: string, now: number, max: number) {\n  const rem = await redis.eval(SLIDING_LUA, 1, key, now, max);\n  return rem <= max;', afterSnippet: 'export async function check(key: string, now: number, max: number) {\n  const rem = await redis.eval(SLIDING_LUA, 1, key, now, max, crypto.randomUUID());\n  return rem <= max;' },
    ],
  },
];

/** A patch for `git apply` that undoes a step. Lines that both snippets begin or end with become its context. */
export function buildRevertPatch(step: HudStep): string {
  if (step.revertPatch) return step.revertPatch;
  if (step.beforeSnippet === undefined || step.afterSnippet === undefined) {
    return `# Step "${step.action}" has no recorded text edit to undo.`;
  }
  const before = step.beforeSnippet.split('\n');
  const after = step.afterSnippet.split('\n');
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < shorter - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const start = step.startLine ?? 1;
  const lines = [
    ...after.slice(0, head).map((l) => ` ${l}`),
    ...after.slice(head, after.length - tail).map((l) => `-${l}`),
    ...before.slice(head, before.length - tail).map((l) => `+${l}`),
    ...after.slice(after.length - tail).map((l) => ` ${l}`),
  ];
  return [`--- a/${step.target}`, `+++ b/${step.target}`, `@@ -${start},${after.length} +${start},${before.length} @@`, ...lines, ''].join('\n');
}

export interface SkillNode {
  id: string;
  name: string;
  source: string;
  triggers: string[];
  tools: string[];
  handoffs: string[];
  x: number;
  y: number;
}

export interface SkillConflict {
  id: string;
  skillA: string;
  skillB: string;
  overlappingTriggers: string[];
  severity: 'conflict' | 'overlap';
  reason: string;
}

export const DEMO_SKILLS: SkillNode[] = [
  { id: 'sk-super', name: 'superpowers/plan-execute', source: 'superpowers', triggers: ['plan', 'refactor', 'implement', 'test'], tools: ['edit_file', 'run_command'], handoffs: ['sk-karp'], x: 70, y: 70 },
  { id: 'sk-ecc', name: 'ECC/tdd-architect', source: 'ECC', triggers: ['test', 'refactor', 'tdd', 'coverage'], tools: ['edit_file', 'run_command'], handoffs: ['sk-karp'], x: 70, y: 210 },
  { id: 'sk-karp', name: 'karpathy/minimal-diff', source: 'andrej-karpathy-skills', triggers: ['review', 'diff', 'guardrail', 'refactor'], tools: ['read_file'], handoffs: [], x: 380, y: 140 },
  { id: 'sk-rea', name: 'rea/binary-triage', source: 'rea', triggers: ['mach-o', 'elf', 'decompile', 'reverse'], tools: ['inspect_macho', 'procedure_pseudo_code'], handoffs: ['sk-hermes'], x: 70, y: 350 },
  { id: 'sk-hermes', name: 'hermes/subagent-router', source: 'hermes-agent', triggers: ['delegate', 'parallel', 'plan'], tools: ['invoke_subagent'], handoffs: ['sk-super', 'sk-matt'], x: 380, y: 300 },
  { id: 'sk-matt', name: 'mattpocock/ts-strict', source: 'mattpocock/skills', triggers: ['typescript', 'types', 'generics', 'refactor'], tools: ['edit_file'], handoffs: [], x: 670, y: 210 },
];

/** Lowercases, trims and de-duplicates trigger keywords so "Test" and "test" collide once. */
function normalizeTriggers(triggers: string[]): string[] {
  return [...new Set(triggers.map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

export function detectSkillConflicts(skills: SkillNode[]): SkillConflict[] {
  const conflicts: SkillConflict[] = [];
  for (let i = 0; i < skills.length; i++) {
    for (let j = i + 1; j < skills.length; j++) {
      const a = skills[i];
      const b = skills[j];
      const bTriggers = new Set(normalizeTriggers(b.triggers));
      const shared = normalizeTriggers(a.triggers).filter((t) => bTriggers.has(t));
      if (shared.length > 0) {
        conflicts.push({
          id: `${a.id}::${b.id}`,
          skillA: a.name,
          skillB: b.name,
          overlappingTriggers: shared,
          severity: shared.length >= 2 ? 'conflict' : 'overlap',
          reason:
            shared.length >= 2
              ? `High trigger collision on [${shared.join(', ')}] — both skills compete for routing.`
              : `Shared trigger keyword "${shared[0]}" — clarify precedence in SKILL.md frontmatter.`,
        });
      }
    }
  }
  return conflicts;
}

export interface GuardrailFinding {
  id: string;
  rule: string;
  severity: 'error' | 'warn';
  detail: string;
}

const DEV_NULL = '/dev/null';

/** Undoes git's quoting of unusual paths: "a/caf\303\251.txt". */
function unquotePath(raw: string): string {
  const m = /^"((?:\\.|[^"\\])*)"/.exec(raw);
  if (!m) return raw.split('\t')[0].trimEnd();
  const bytes: number[] = [];
  const simple: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, v: 11, f: 12 };
  for (const [part] of m[1].matchAll(/\\[0-7]{3}|\\.|[^\\]+/g)) {
    if (/^\\[0-7]/.test(part)) bytes.push(parseInt(part.slice(1), 8));
    else if (part[0] === '\\') bytes.push(simple[part[1]] ?? part.charCodeAt(1));
    else bytes.push(...new TextEncoder().encode(part));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** "a/x" and "b/x" lose their prefix; "x" and "x" from --no-prefix stay, also when x begins with "a/". */
function dropPrefixes(from: string, to: string): [string, string] {
  const [a, b] = [/^([a-z])\/(.+)$/s.exec(from), /^([a-z])\/(.+)$/s.exec(to)];
  if (from === DEV_NULL) return [from, b && 'ab'.includes(b[1]) ? b[2] : to];
  if (to === DEV_NULL) return [a && 'ab'.includes(a[1]) ? a[2] : from, to];
  return a && b && a[1] !== b[1] ? [a[2], b[2]] : [from, to];
}

/** Both paths of a "diff --git" line, when they can be told apart: they are equal except for a rename. */
function gitHeaderPaths(rest: string): [string, string] | null {
  const quoted = /^("(?:\\.|[^"\\])*"|\S+) ("(?:\\.|[^"\\])*"|\S+)$/.exec(rest);
  if (quoted) return dropPrefixes(unquotePath(quoted[1]), unquotePath(quoted[2]));
  const half = (rest.length - 1) / 2;
  const [from, to] = [rest.slice(0, half), rest.slice(half + 1)];
  const plain = dropPrefixes(from, to);
  return Number.isInteger(half) && rest[half] === ' ' && plain[0] === plain[1] ? plain : null;
}

export interface DiffFile {
  /** Every path the change touches: two for a rename. */
  paths: string[];
  added: string[];
}

/**
 * A submodule as git shows it with diff.submodule=log, in one line or in two for the same path. With
 * diff.submodule=diff the changed files inside follow, and they are what counts.
 */
const SUBMODULE = /^Submodule (.+?) (?:[0-9a-f]{7,}\.{2,3}[0-9a-f]{7,}|contains (?:untracked|modified) content)/;

/** Files of a unified or git diff, also those without text lines: renames, mode changes, binary files. */
export function parseDiffFiles(diffText: string): DiffFile[] {
  const lines = diffText.split(/\r?\n/);
  const files: DiffFile[] = [];
  let git: [string, string] | null = null;
  let current: DiffFile | undefined;
  let oldLeft = 0;
  let newLeft = 0;
  const setPaths = (from: string, to: string) => {
    if (current) current.paths = [...new Set([from, to].filter((p) => p !== DEV_NULL && p !== ''))];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1] ?? '';
    // Hunk lengths decide what is content: a removed "-- x" and an added "++ y" look like a file header.
    // A header inside a hunk means that the lengths are wrong, as in many hand-written diffs.
    const inHunk = (oldLeft > 0 || newLeft > 0) && !line.startsWith('@@ ') && !line.startsWith('diff --git ') && !(line.startsWith('--- ') && next.startsWith('+++ ') && lines[i + 2]?.startsWith('@@ -'));
    if (inHunk) {
      if (line.startsWith('+')) current?.added.push(line.slice(1));
      if (!line.startsWith('+') && !line.startsWith('\\')) oldLeft--;
      if (!line.startsWith('-') && !line.startsWith('\\')) newLeft--;
      continue;
    }
    oldLeft = newLeft = 0;
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      if (!current) files.push((current = { paths: [], added: [] }));
      oldLeft = Number(hunk[1] ?? 1);
      newLeft = Number(hunk[2] ?? 1);
    } else if (/^diff --(?:git|cc|combined) /.test(line)) {
      git = line.startsWith('diff --git ') ? gitHeaderPaths(line.slice(11)) : null;
      files.push((current = { paths: [], added: [] }));
      if (git) setPaths(...git);
      else if (!line.startsWith('diff --git ')) setPaths(unquotePath(line.replace(/^diff --\w+ /, '')), '');
    } else if (current && /^(?:rename|copy) (?:from|to) /.test(line)) {
      // A copy leaves its source as it was.
      const path = unquotePath(line.replace(/^\w+ \w+ /, ''));
      if (line.startsWith('rename from ')) current.paths = [path];
      else if (line.startsWith('rename to ')) current.paths = [...new Set([...current.paths.slice(0, 1), path])];
      else if (line.startsWith('copy to ')) current.paths = [path];
    } else if (line.startsWith('--- ') && next.startsWith('+++ ')) {
      const [from, to] = [unquotePath(line.slice(4)), unquotePath(next.slice(4))];
      // Inside a git diff these lines name the file that "diff --git" has opened.
      if (!git || current?.added.length || !current) {
        if (!current || current.added.length || current.paths.length) files.push((current = { paths: [], added: [] }));
        setPaths(...dropPrefixes(from, to));
      }
      git = null;
      i++;
    } else if (SUBMODULE.test(line)) {
      const path = SUBMODULE.exec(line)![1];
      if (!next.startsWith('diff --git ') && !next.startsWith(`Submodule ${path} `)) files.push((current = { paths: [path], added: [] }));
      git = null;
    } else if (line.startsWith('+')) {
      current?.added.push(line.slice(1));
    }
  }
  return files;
}

/** An allowed entry is a file, the end of a path at a "/", or a folder when it ends with "/". */
function isInScope(file: string, allowed: string): boolean {
  const af = allowed.trim().replace(/^\.\//, '');
  if (!af) return false;
  if (af.endsWith('/')) return file.startsWith(af);
  return file === af || file.endsWith(`/${af}`);
}

const PENALTY = { error: 28, warn: 14 };
export const LARGE_DIFF_LINES = 40;

export function lintDiffAgainstGuardrails(diffText: string, allowedFiles: string[]): {
  score: number;
  findings: GuardrailFinding[];
  addedLines: number;
  files: number;
} {
  const files = parseDiffFiles(diffText);
  const findings: GuardrailFinding[] = [];
  const add = (rule: string, severity: GuardrailFinding['severity'], detail: string) => findings.push({ id: `g${findings.length}`, rule, severity, detail });
  let addedLines = 0;
  const outside = new Set<string>();

  for (const file of files) {
    const name = file.paths.at(-1) ?? 'diff';
    if (allowedFiles.length > 0) for (const path of file.paths) if (!allowedFiles.some((af) => isInScope(path, af))) outside.add(path);
    addedLines += file.added.length;
    for (const line of file.added) {
      const shown = line.trim().slice(0, 64);
      if (!/\.(?:md|mdx|txt|rst)$/i.test(name) && /\bclass\s+\w{0,80}?(?:Factory|Manager|Abstract|BaseStrategy|ProviderWrapper)/.test(line)) {
        add('Karpathy Rule: Avoid Premature Abstractions', 'warn', `Wrapper or factory class added in ${name}: "${shown}"`);
      }
      if (/\b(?:TODO|FIXME)\b|\bconsole\.log\(/.test(line)) add('Hygiene: No Stray Debug Logs / TODOs', 'warn', `Debug output or open note added in ${name}: "${shown}"`);
    }
  }
  for (const path of outside) add('CLAUDE.md: Touch Only Requested Files', 'error', `Unrequested edit detected in "${path}" (allowed scope: ${allowedFiles.join(', ')}).`);
  if (addedLines > LARGE_DIFF_LINES) add('Karpathy Rule: Surgical Minimal Diff', 'warn', `The patch adds ${addedLines} lines (more than ${LARGE_DIFF_LINES}); check that all of them are needed.`);
  findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));

  const penalty = findings.reduce((sum, f) => sum + PENALTY[f.severity], 0);
  return { score: Math.max(0, 100 - penalty), findings, addedLines, files: files.length };
}

export const SAMPLE_GUARDRAIL_DIFF = `--- a/src/rateLimit.ts
+++ b/src/rateLimit.ts
@@ -1,3 +1,7 @@
+export abstract class AbstractRateLimitFactory {
+  abstract createStrategy(): unknown;
+}
 export function checkLimit(count: number, max: number) {
+  console.log("debugging rate limit", count);
   return count <= max;
 }
--- a/README.md
+++ b/README.md
@@ -1,1 +1,2 @@
 # Rate Limiter
+Unrequested formatting rewrite of documentation...`;

export interface FlameSegment {
  id: string;
  label: string;
  tokens: number;
  color: string;
  prunable: boolean;
}

export const DEFAULT_FLAME_SEGMENTS: FlameSegment[] = [
  { id: 'f1', label: 'System + CLAUDE.md', tokens: 5200, color: '#38bdf8', prunable: false },
  { id: 'f2', label: 'Installed SKILL.md front matter', tokens: 18400, color: '#a78bfa', prunable: true },
  { id: 'f3', label: 'MCP Tool JSON Schemas', tokens: 27600, color: '#f59e0b', prunable: true },
  { id: 'f4', label: 'Unpruned Bash / Test Stdout', tokens: 34200, color: '#f43f5e', prunable: true },
  { id: 'f5', label: 'Active Code Context', tokens: 16800, color: '#10b981', prunable: false },
];

export const escapeXml = (text: string) =>
  text
    // Characters that XML 1.0 does not allow at all, even escaped.
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function skillSvg(skills: SkillNode[], conflicts: SkillConflict[]): string {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const inConflict = new Set(conflicts.flatMap((c) => [c.skillA, c.skillB]));
  const edges = skills
    .flatMap((s) => s.handoffs.map((id) => byId.get(id)).filter((t) => t !== undefined).map((t) => `<line x1="${s.x + 110}" y1="${s.y + 34}" x2="${t.x + 110}" y2="${t.y + 34}" stroke="#a78bfa" stroke-width="2" stroke-opacity="0.7"/>`))
    .join('');
  const nodes = skills
    .map((s) => {
      const stroke = inConflict.has(s.name) ? '#f59e0b' : '#34d399';
      return `<g transform="translate(${s.x},${s.y})"><rect width="224" height="72" rx="10" fill="#0F172A" stroke="${stroke}" stroke-width="2"/><text x="12" y="24" fill="#f8fafc" font-family="monospace" font-size="11" font-weight="700">${escapeXml(short(s.name, 30))}</text><text x="12" y="44" fill="#94a3b8" font-family="monospace" font-size="9.5">${escapeXml(short(s.triggers.join(', '), 35))}</text><text x="12" y="61" fill="${stroke}" font-family="monospace" font-size="9">${escapeXml(short(s.source, 36))}</text></g>`;
    })
    .join('');
  const height = Math.max(470, ...skills.map((s) => s.y + 100));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="940" height="${height}" viewBox="0 0 940 ${height}"><rect width="940" height="${height}" fill="#070B14"/>${edges}${nodes}</svg>`;
}

export const HUD_MODES = ['trace', 'skills', 'guardrail'] as const;
export type HudMode = (typeof HUD_MODES)[number];

/** Validates state decoded from a share-link hash, falling back to defaults for unknown values. */
export function resolveShareState(raw: unknown): { mode: HudMode; sessionId: string } {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode = HUD_MODES.find((m) => m === obj.mode) ?? 'trace';
  const session = HUD_SESSIONS.find((s) => s.id === obj.sessionId) ?? HUD_SESSIONS[0];
  return { mode, sessionId: session.id };
}
