import type { FlameSegment, HudSessionPreset, HudStep } from './agentHudEngine.ts';

/** Reads a Claude Code transcript (one JSON object per line). Only what the file records is reported. */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

export interface TranscriptReport {
  session: HudSessionPreset;
  /** What went through the main conversation: the first request as measured, the rest estimated from text length. */
  context: FlameSegment[];
  outputTokens: number;
  skippedLines: number;
}

const PREVIEW = 2000;
const clip = (s: string, max = PREVIEW) => (s.length > max ? `${s.slice(0, max)}\n... ${s.length - max} more characters` : s);

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (isObject(b) ? (b.type === 'text' ? text(b.text) : `[${text(b.type)}]`) : '')).join('\n');
}

/** The input field that says best what a tool call was about. */
function targetOf(input: Json): string {
  for (const key of ['file_path', 'notebook_path', 'command', 'pattern', 'url', 'query', 'path', 'skill', 'description']) {
    if (text(input[key])) return text(input[key]).split('\n')[0].slice(0, 200);
  }
  return '';
}

const ESCAPES: Record<string, string> = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '"': '\\"', '\\': '\\\\' };
/** A path as git writes it in a header: quoted when it has control characters, ended by a tab when it has spaces. */
function headerPath(prefix: 'a' | 'b', path: string): string {
  const full = `${prefix}/${path}`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f"\\\u007f]/.test(full)) {
    // eslint-disable-next-line no-control-regex
    return `"${full.replace(/[\u0000-\u001f"\\\u007f]/g, (c) => ESCAPES[c] ?? `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}`)}"`;
  }
  return full.includes(' ') ? `${full}\t` : full;
}

interface Hunk { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }
const isHunk = (h: unknown): h is Hunk & Json =>
  isObject(h) && ['oldStart', 'oldLines', 'newStart', 'newLines'].every((k) => Number.isInteger(h[k])) && Array.isArray(h.lines) && h.lines.every((l) => typeof l === 'string' && /^[ +\\-]/.test(l) && !l.includes('\n'));

/** A patch that undoes a recorded edit, for `git apply` in the folder the session ran in. */
function revertPatchOf(result: unknown, cwd: string): string | undefined {
  if (!isObject(result) || !text(result.filePath)) return undefined;
  const file = text(result.filePath);
  const inside = cwd !== '' && file.startsWith(cwd.replace(/\/?$/, '/'));
  const path = inside ? file.slice(cwd.replace(/\/?$/, '/').length) : file.replace(/^\/+/, '');
  const note = inside ? '' : '# Outside the session folder: apply this in / instead.\n';
  if (result.type === 'create' && typeof result.content === 'string') {
    if (result.content === '') return undefined;
    const ended = result.content.endsWith('\n');
    const lines = (ended ? result.content.slice(0, -1) : result.content).split('\n');
    const git = `diff --git ${headerPath('a', path).trimEnd()} ${headerPath('b', path).trimEnd()}\ndeleted file mode 100644\n`;
    return `${note}${git}--- ${headerPath('a', path)}\n+++ /dev/null\n@@ -1,${lines.length} +0,0 @@\n${lines.map((l) => `-${l}\n`).join('')}${ended ? '' : '\\ No newline at end of file\n'}`;
  }
  const hunks = Array.isArray(result.structuredPatch) ? result.structuredPatch : [];
  if (hunks.length === 0 || !hunks.every(isHunk)) return undefined;
  const swap: Record<string, string> = { '+': '-', '-': '+' };
  const body = hunks
    .map((h) => `@@ -${h.newStart},${h.newLines} +${h.oldStart},${h.oldLines} @@\n${h.lines.map((l) => `${swap[l[0]] ?? l[0]}${l.slice(1)}\n`).join('')}`)
    .join('');
  return `${note}--- ${headerPath('a', path)}\n+++ ${headerPath('b', path)}\n${body}`;
}

/** Output tokens of one reply: those counted so far, those not yet given to a call, and the call that has them. */
interface Reply { counted: number; waiting: number; call?: HudStep }

const COLORS = ['#38bdf8', '#a78bfa', '#10b981', '#f59e0b', '#f43f5e', '#22d3ee', '#fb923c', '#84cc16', '#94a3b8'];
const SHOWN_TOOLS = 5;

export function parseTranscript(jsonl: string): TranscriptReport {
  const steps: HudStep[] = [];
  const open = new Map<string, { step: HudStep; at: number; tool: string }>();
  const replies = new Map<string, Reply>();
  const results = new Map<string, number>();
  const chars = { user: 0, assistant: 0, calls: 0 };
  let first = 0;
  let cwd = '';
  let outputTokens = 0;
  let skippedLines = 0;
  let title = '';

  for (const line of jsonl.split('\n')) {
    if (line.trim() === '') continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      skippedLines++;
      continue;
    }
    if (!isObject(entry)) {
      skippedLines++;
      continue;
    }
    if ((entry.type !== 'assistant' && entry.type !== 'user') || !isObject(entry.message)) continue;
    const { message } = entry;
    const side = entry.isSidechain === true;
    const at = Date.parse(text(entry.timestamp));
    if (text(entry.cwd)) cwd ||= text(entry.cwd);
    const blocks: unknown[] = Array.isArray(message.content) ? message.content : [{ type: 'text', text: text(message.content) }];

    // One reply is stored as several lines, one per block. Each repeats the usage, and the count can
    // still grow. Its tokens belong to its first tool call, which often follows a line of text.
    const id = text(message.id);
    const reply: Reply = replies.get(id) ?? { counted: 0, waiting: 0 };
    if (id) replies.set(id, reply);
    if (entry.type === 'assistant' && isObject(message.usage)) {
      const more = Math.max(0, count(message.usage.output_tokens) - reply.counted);
      reply.counted += more;
      outputTokens += more;
      if (reply.call) reply.call.tokens += more;
      else reply.waiting += more;
      if (!side && first === 0) {
        first = count(message.usage.input_tokens) + count(message.usage.cache_creation_input_tokens) + count(message.usage.cache_read_input_tokens);
      }
    }

    for (const block of blocks) {
      if (!isObject(block)) continue;
      if (block.type === 'text') {
        // What the user wrote before the first reply is part of the measured first request.
        if (!side && (entry.type === 'assistant' || first > 0)) chars[entry.type] += text(block.text).length;
        if (entry.type === 'user' && !side && entry.isMeta !== true && !title && !text(block.text).startsWith('<')) title = text(block.text).trim().split('\n')[0].slice(0, 60);
      } else if (block.type === 'tool_use' && text(block.id)) {
        const input = isObject(block.input) ? block.input : {};
        const step: HudStep = {
          id: `t${steps.length + 1}`,
          agent: side ? 'subagent' : 'claude',
          action: text(block.name) || 'tool',
          target: targetOf(input),
          outcome: 'warn',
          tokens: reply.waiting,
          durationMs: 0,
          stateKind: 'result',
          statePreview: 'No result is recorded for this call.',
        };
        reply.waiting = 0;
        reply.call ??= step;
        steps.push(step);
        open.set(text(block.id), { step, at, tool: step.action });
        if (!side) chars.calls += JSON.stringify(input).length;
      } else if (block.type === 'tool_result') {
        const call = open.get(text(block.tool_use_id));
        if (!call) continue;
        open.delete(text(block.tool_use_id));
        const output = resultText(block.content);
        call.step.outcome = block.is_error === true ? 'fail' : 'ok';
        call.step.statePreview = clip(output) || '(empty result)';
        if (at >= call.at) call.step.durationMs = at - call.at;
        const patch = block.is_error === true ? undefined : revertPatchOf(entry.toolUseResult, cwd);
        if (patch) {
          call.step.revertPatch = patch;
          call.step.stateKind = 'diff';
        }
        if (!side) results.set(call.tool, (results.get(call.tool) ?? 0) + output.length);
      }
    }
  }

  const byTool = [...results].sort((a, b) => b[1] - a[1]);
  const rest = byTool.slice(SHOWN_TOOLS).reduce((sum, [, n]) => sum + n, 0);
  const parts: Array<[string, number, boolean]> = [
    ['First request: system prompt, tools, first message (measured)', first, false],
    ['Later user messages', Math.ceil(chars.user / 4), false],
    ['Replies', Math.ceil(chars.assistant / 4), false],
    ['Tool call inputs', Math.ceil(chars.calls / 4), false],
    ...byTool.slice(0, SHOWN_TOOLS).map(([tool, n]): [string, number, boolean] => [`${tool} results`, Math.ceil(n / 4), true]),
    ['Other tool results', Math.ceil(rest / 4), true],
  ];
  const context = parts.filter(([, n]) => n > 0).map(([label, tokens, prunable], i) => ({ id: `c${i}`, label, tokens, color: COLORS[i % COLORS.length], prunable }));
  return { session: { id: 'imported', name: title || 'Your transcript', ecosystem: 'Claude Code', steps }, context, outputTokens, skippedLines };
}

/** Undoes every recorded edit, the last one first. */
export function revertAll(steps: HudStep[]): string {
  return steps.flatMap((s) => (s.revertPatch ? [s.revertPatch] : [])).reverse().join('');
}
