import type { SkillConflict, SkillNode } from './agentHudEngine.ts';

/** Reads SKILL.md files: front matter, format problems and skills that a request could be sent to by mistake. */

export interface SkillFile { path: string; text: string }
export interface SkillProblem { path: string; detail: string }

type Fields = Record<string, string | string[]>;

/** A value without its quotes and without a comment after it. Empty for YAML's ways to say nothing. */
function unquote(raw: string): string {
  const s = raw.trim();
  const double = /^("(?:[^"\\]|\\.)*")(?:\s+#.*)?$/s.exec(s);
  if (double) {
    try {
      return JSON.parse(double[1]) as string;
    } catch {
      return double[1].slice(1, -1);
    }
  }
  const single = /^'((?:[^']|'')*)'(?:\s+#.*)?$/s.exec(s);
  if (single) return single[1].replace(/''/g, "'");
  const plain = s.replace(/(?:^|\s)#.*$/, '').trimEnd();
  return /^(?:~|null|Null|NULL)$/.test(plain) ? '' : plain;
}

/** The part of YAML that front matter uses: strings (plain, quoted, folded, literal) and lists of strings. */
export function parseFrontmatter(source: string): Fields | null {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return null;
  const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
  if (end < 0) return null;
  const fields: Fields = Object.create(null) as Fields;
  for (let i = 1; i < end; i++) {
    const m = /^([\w-]+):(?:\s+(.*)|\s*)$/.exec(lines[i]);
    if (!m) continue;
    const value = (m[2] ?? '').trim();
    const block: string[] = [];
    while (i + 1 < end && (/^\s/.test(lines[i + 1]) || lines[i + 1] === '' || (value === '' && /^- /.test(lines[i + 1])))) block.push(lines[++i]);
    const items = block.filter((l) => l.trim() !== '' && !(value === '' && /^\s*#/.test(l)));
    if (/^[>|](?:[+-]?\d?|\d[+-])(?:\s+#.*)?$/.test(value)) {
      const text = block.map((l) => l.trim());
      fields[m[1]] = (value[0] === '|' ? text.join('\n') : text.join(' ').replace(/ {2,}/g, '\n')).trim();
    } else if (value === '' && items.length > 0 && items.every((l) => /^\s*- /.test(l))) {
      fields[m[1]] = items.map((l) => unquote(l.replace(/^\s*- /, '')));
    } else if (/^\[.*\]$/.test(value)) {
      fields[m[1]] = value.slice(1, -1).split(',').map(unquote).filter(Boolean);
    } else {
      fields[m[1]] = unquote([value, ...items.map((l) => l.trim())].join(' '));
    }
  }
  return fields;
}

// Words that nearly every description has and that say nothing about its subject.
const COMMON = new Set(
  'about after also analyze another any anything asks based before being both build called create creating does doing each edit every example existing file files first from give have help helps into invoke like made make making many more most need needs never only other output over read same should show skill some such task tasks than that the their them then there these they thing this those through tool tools trigger triggers under until update used user users uses using want wants whenever when where whether which while will with within without work working works write writing your always'.split(' '),
);

export function keywords(description: string): string[] {
  const words = description.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.+#-]*/gu) ?? [];
  const kept = words.map((w) => w.replace(/[.-]+$/, '')).filter((w) => w.length > 3 && !COMMON.has(w)).map((w) => (/[^s]s$/.test(w) && w.length > 4 ? w.slice(0, -1) : w));
  return [...new Set(kept)];
}

const list = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v ? v.split(/,\s*|\s+/) : []);

export interface SkillReport { skills: SkillNode[]; problems: SkillProblem[]; conflicts: SkillConflict[] }

/** At least this many shared words, and at least this share of the shorter description, count as an overlap. */
const MIN_SHARED = 4;
const MIN_SHARE = 0.3;

export function analyzeSkillFiles(files: SkillFile[]): SkillReport {
  const problems: SkillProblem[] = [];
  const parsed: Array<{ node: SkillNode; words: string[]; body: string; path: string }> = [];
  for (const { path, text } of files) {
    const report = (detail: string) => problems.push({ path, detail });
    const fields = parseFrontmatter(text);
    if (!fields) {
      report('no front matter between two --- lines at the top');
      continue;
    }
    const folder = path.split('/').slice(-2, -1)[0] ?? '';
    const name = typeof fields.name === 'string' ? fields.name : '';
    const description = typeof fields.description === 'string' ? fields.description : '';
    if (!name) report('no name');
    else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) report(`name "${name.slice(0, 80)}" must be 1 to 64 lower-case letters, digits and single hyphens`);
    else if (folder && folder !== name) report(`name "${name}" differs from its folder "${folder}"`);
    if (!description) report('no description, so an agent cannot know when to use it');
    else if (description.length > 1024) report(`description has ${description.length} characters; at most 1024 are allowed`);
    const explicit = list(fields.triggers);
    const words = keywords(description);
    parsed.push({
      path,
      words,
      body: text,
      node: { id: path, name: name || folder || path, source: folder || path, triggers: explicit.length ? explicit : words.slice(0, 6), tools: list(fields['allowed-tools']), handoffs: [], x: 0, y: 0 },
    });
  }

  const columns = 3;
  parsed.forEach(({ node, body }, i) => {
    node.x = 40 + (i % columns) * 300;
    node.y = 30 + Math.floor(i / columns) * 130;
    const named = new Set(body.match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) ?? []);
    node.handoffs = parsed.filter((o) => o.node !== node && o.node.name !== node.name && named.has(o.node.name)).map((o) => o.node.id);
  });

  const conflicts: SkillConflict[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const words = new Set(parsed[i].words);
    for (let j = i + 1; j < parsed.length; j++) {
      const [a, b] = [parsed[i], parsed[j]];
      const shared = b.words.filter((w) => words.has(w));
      const share = shared.length / Math.max(1, Math.min(a.words.length, b.words.length));
      const same = a.node.name === b.node.name;
      if (!same && (shared.length < MIN_SHARED || share < MIN_SHARE)) continue;
      conflicts.push({
        id: `${a.node.id}::${b.node.id}`,
        skillA: a.node.name,
        skillB: b.node.name,
        overlappingTriggers: shared,
        severity: same ? 'conflict' : 'overlap',
        reason: same ? `Both files use the name "${a.node.name}": ${a.path} and ${b.path}.` : `The descriptions share ${Math.round(share * 100)}% of the shorter one's words: ${shared.slice(0, 12).join(', ')}.`,
      });
    }
  }
  conflicts.sort((a, b) => (a.severity === b.severity ? b.overlappingTriggers.length - a.overlappingTriggers.length : a.severity === 'conflict' ? -1 : 1));
  return { skills: parsed.map((p) => p.node), problems, conflicts };
}
