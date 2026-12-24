import { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Flame,
  Network,
  Pause,
  Play,
  ShieldAlert,
} from 'lucide-react';
import {
  buildRevertPatch,
  DEFAULT_FLAME_SEGMENTS,
  DEMO_SKILLS,
  detectSkillConflicts,
  HUD_SESSIONS,
  lintDiffAgainstGuardrails,
  resolveShareState,
  SAMPLE_GUARDRAIL_DIFF,
  skillSvg,
  type FlameSegment,
  type HudSessionPreset,
  type SkillConflict,
  type HudMode,
  type SkillNode,
} from './core/agentHudEngine.ts';
import { analyzeSkillFiles, type SkillReport } from './core/skillFiles.ts';
import { parseTranscript } from './core/transcript.ts';
import { decodeHashState, WorkbenchShell } from './components/WorkbenchShell.tsx';

type Mode = HudMode;

export function App() {
  const initial = useMemo(() => resolveShareState(decodeHashState()), []);
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [sessionId, setSessionId] = useState<string>(initial.sessionId);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [copiedPatch, setCopiedPatch] = useState(false);
  const [ownSession, setOwnSession] = useState<HudSessionPreset | null>(null);
  const [ownContext, setOwnContext] = useState<FlameSegment[] | null>(null);
  const [note, setNote] = useState('');
  const [skillNote, setSkillNote] = useState('');
  const sessions = ownSession ? [...HUD_SESSIONS, ownSession] : HUD_SESSIONS;
  const flame = ownContext ?? DEFAULT_FLAME_SEGMENTS;

  const openTranscript = async (file: File | undefined) => {
    if (!file) return;
    const report = parseTranscript(await file.text());
    if (report.session.steps.length === 0) {
      setNote(`${file.name}: no tool calls of a Claude Code conversation found`);
      return;
    }
    setOwnSession(report.session);
    setOwnContext(report.context);
    setPrunedIds(new Set());
    setSessionId(report.session.id);
    setStepIdx(0);
    setPlaying(false);
    const failed = report.session.steps.filter((s) => s.outcome === 'fail').length;
    setNote(`${report.session.steps.length} tool calls, ${failed} failed${report.skippedLines ? `, ${report.skippedLines} unreadable lines` : ''}`);
  };

  const openSkills = async (files: File[]) => {
    const found = files.filter((f) => f.name === 'SKILL.md' && !/(?:^|\/)(?:node_modules|\.git)\//.test(f.webkitRelativePath));
    if (found.length === 0) {
      setSkillNote('No SKILL.md in this folder');
      return;
    }
    const report = analyzeSkillFiles(await Promise.all(found.map(async (f) => ({ path: f.webkitRelativePath || f.name, text: await f.text() }))));
    setOwnSkills(report);
    setSelectedSkillId(report.skills[0]?.id ?? '');
    setSkillNote('');
  };

  // Mode 2: Skill Topology
  const [ownSkills, setOwnSkills] = useState<SkillReport | null>(null);
  const skills: SkillNode[] = ownSkills?.skills ?? DEMO_SKILLS;
  const [selectedSkillId, setSelectedSkillId] = useState<string>(DEMO_SKILLS[0].id);

  // Mode 3: Karpathy Guardrail Linter + Token Flamegraph
  const [diffText, setDiffText] = useState(SAMPLE_GUARDRAIL_DIFF);
  const [allowedScope, setAllowedScope] = useState('src/rateLimit.ts');
  const [prunedIds, setPrunedIds] = useState<Set<string>>(() => new Set());

  const session = sessions.find((s) => s.id === sessionId) ?? HUD_SESSIONS[0];
  const step = session.steps[Math.min(stepIdx, session.steps.length - 1)] ?? session.steps[0];
  const revertPatch = useMemo(() => (step ? buildRevertPatch(step) : ''), [step]);

  useEffect(() => {
    if (!playing || mode !== 'trace') return;
    const t = setInterval(() => {
      setStepIdx((prev) => (prev + 1 < session.steps.length ? prev + 1 : 0));
    }, 1500);
    return () => clearInterval(t);
  }, [playing, mode, session.steps.length]);

  const conflicts = useMemo<SkillConflict[]>(() => ownSkills?.conflicts ?? detectSkillConflicts(DEMO_SKILLS), [ownSkills]);
  const selectedSkill = skills.find((s) => s.id === selectedSkillId) ?? skills[0];
  const guardrailReport = useMemo(
    () =>
      lintDiffAgainstGuardrails(
        diffText,
        allowedScope
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    [diffText, allowedScope],
  );

  const totalTokens = flame.reduce((a, f) => a + f.tokens, 0);
  const activeTokens = flame.filter((f) => !prunedIds.has(f.id)).reduce((a, f) => a + f.tokens, 0);
  const savedTokens = totalTokens - activeTokens;

  return (
    <WorkbenchShell
      name="agent-hud"
      subtitle="Agent action trace · SKILL.md overlaps · diff guardrails"
      badge="SKILL + CLI + WEB"
      accentHex="#a78bfa"
      icon={<Bot className="h-4 w-4" />}
      modes={[
        { id: 'trace', label: 'Action & RE Trace HUD', shortKey: '1' },
        { id: 'skills', label: 'Skill Conflict Topology', shortKey: '2' },
        { id: 'guardrail', label: 'Guardrail & Flamegraph', shortKey: '3' },
      ]}
      activeMode={mode}
      onModeChange={(id) => setMode(id as Mode)}
      getShareState={() => ({ mode, sessionId })}
      onTogglePlay={mode === 'trace' ? () => setPlaying((p) => !p) : undefined}
      onStep={mode === 'trace' ? (dir) => setStepIdx((i) => Math.max(0, Math.min(session.steps.length - 1, i + dir))) : undefined}
      onResetView={() => { setOwnSkills(null); setSelectedSkillId(DEMO_SKILLS[0].id); setStepIdx(0); }}
      actions={[
        ...HUD_SESSIONS.map((s) => ({
          id: `sess-${s.id}`,
          label: `Load Session: ${s.name}`,
          group: 'Presets',
          run: () => { setMode('trace'); setSessionId(s.id); setStepIdx(0); },
        })),
      ]}
      exportBundle={{
        filenameBase: `agent-hud-${mode}`,
        svg: mode === 'skills' ? () => skillSvg(skills, conflicts) : undefined,
        markdown: () => {
          if (mode === 'trace') return `# agent-hud: ${session.name}\n\n${session.steps.map((s, i) => `${i + 1}. ${s.outcome.toUpperCase()} ${s.action}: \`${s.target.replace(/`/g, "'")}\` (${s.durationMs} ms)`).join('\n')}\n`;
          if (mode === 'skills') return `# agent-hud: skills${ownSkills ? '' : ' (example data)'}\n\n- Skills: ${skills.length}\n- Overlaps: ${conflicts.length}\n\n${[...(ownSkills?.problems ?? []).map((p) => `- **PROBLEM** ${p.path}: ${p.detail}`), ...conflicts.map((c) => `- **${c.severity.toUpperCase()}** ${c.skillA} and ${c.skillB}: ${c.reason}`)].join('\n')}\n`;
          return `# agent-hud: diff check\n\n- Score: **${guardrailReport.score}/100**\n- Files: ${guardrailReport.files}, added lines: ${guardrailReport.addedLines}\n\n${guardrailReport.findings.map((f) => `- **[${f.severity.toUpperCase()}]** ${f.rule}: ${f.detail}`).join('\n')}\n`;
        },
        json: () => (mode === 'trace' ? { session } : mode === 'skills' ? { skills, problems: ownSkills?.problems ?? [], conflicts } : { guardrailReport, context: flame, activeTokens, savedTokens }),
        codeLabel: 'Step Revert Patch (.patch)',
        codeExt: 'patch',
        code: mode === 'trace' && /^(?:# Outside.*\n)?(?:---|diff) /.test(revertPatch) ? () => revertPatch : undefined,
      }}
    >
      {/* MODE 1: LIVE ACTION & RE TRACE HUD */}
      {mode === 'trace' && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] bg-[#0B1221] px-4 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => { setSessionId(s.id); setStepIdx(0); setPlaying(false); }}
                  className={`rounded-md border px-2.5 py-1 ${
                    sessionId === s.id ? 'border-violet-500/60 bg-violet-500/15 font-semibold text-violet-200' : 'border-[#1E293B] bg-[#0F172A] text-slate-300'
                  }`}
                >
                  {s.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="ml-2 inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-200"
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{playing ? 'Pause' : 'Play HUD'}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span role="status" className="text-slate-300">{note}</span>
              <span className="font-mono text-[11px] text-violet-300">{session.ecosystem}{session.id === 'imported' ? '' : ' · example data'}</span>
              <label className="cursor-pointer rounded-md border border-cyan-500/50 bg-cyan-500/10 px-2.5 py-1 font-semibold text-cyan-200 focus-within:ring-2 focus-within:ring-cyan-300" title="A .jsonl file from ~/.claude/projects. It stays in this tab and is not part of share links.">
                Open Claude Code transcript
                <input type="file" accept=".jsonl" className="sr-only" onChange={(e) => { void openTranscript(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
            </div>
          </div>

          <div className="grid flex-1 auto-rows-max overflow-y-auto lg:auto-rows-auto lg:overflow-hidden lg:grid-cols-[0.9fr_1.35fr]">
            <section className="space-y-2 overflow-y-auto border-r border-[#1E293B] p-4">
              {session.steps.map((st, idx) => {
                const active = idx === stepIdx;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => { setPlaying(false); setStepIdx(idx); }}
                    className={`block w-full rounded-xl border p-3.5 text-left transition ${
                      active ? 'border-violet-400 bg-violet-500/10' : 'border-[#1E293B] bg-[#0F172A] hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="font-bold text-violet-300">#{idx + 1} · {st.agent}</span>
                      <span className={st.outcome === 'fail' ? 'text-rose-400' : st.outcome === 'warn' ? 'text-amber-300' : 'text-emerald-400'}>
                        {st.outcome.toUpperCase()} · {st.durationMs}ms
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-bold text-slate-100">{st.action}</div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">{st.target}{st.tokens > 0 ? ` · ${st.tokens} tok` : ''}</div>
                  </button>
                );
              })}
            </section>

            <section className="flex flex-col space-y-4 overflow-y-auto bg-[#0F172A] p-5">
              {step && (
                <>
                  <div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4">
                    <div className="flex items-center justify-between font-mono text-xs">
                      <span className="rounded bg-violet-500/15 px-2 py-0.5 font-bold uppercase text-violet-300">{step.stateKind} state</span>
                      <span className="text-slate-400">{step.tokens > 0 ? `${step.tokens} tokens · ` : ''}{step.durationMs}ms</span>
                    </div>
                    <h2 className="mt-2 text-base font-bold text-slate-50">{step.action}</h2>
                    <div className="font-mono text-xs text-cyan-300">{step.target}</div>
                    <pre className="mt-3 overflow-x-auto rounded-lg border border-[#1E293B] bg-[#0F172A] p-3 font-mono text-xs text-slate-200" style={{ maxHeight: 360 }}>
                      {step.statePreview}
                    </pre>
                  </div>

                  <div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-300">Revert patch (git apply)</span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(revertPatch);
                            setCopiedPatch(true);
                            setTimeout(() => setCopiedPatch(false), 1500);
                          } catch {}
                        }}
                        className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#0F172A] px-2 py-0.5 font-mono text-[11px] text-cyan-300"
                      >
                        {copiedPatch ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />} Copy Patch
                      </button>
                    </div>
                    <pre className="mt-2.5 overflow-x-auto rounded-lg border border-[#1E293B] bg-[#0F172A] p-3 font-mono text-xs text-emerald-200">
                      {revertPatch}
                    </pre>
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      )}

      {/* MODE 2: SKILL TRIGGER & CONFLICT TOPOLOGY */}
      {mode === 'skills' && (
        <div className="grid flex-1 auto-rows-max overflow-y-auto lg:auto-rows-auto lg:overflow-hidden lg:grid-cols-[1.35fr_0.9fr]">
          <section className="relative overflow-auto border-r border-[#1E293B] bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:22px_22px] p-5">
            <div className="mb-3 flex items-center justify-between rounded-xl border border-[#1E293B] bg-[#0F172A]/90 px-4 py-2 text-xs">
              <span className="flex items-center gap-2 font-bold text-slate-100">
                <Network className="h-4 w-4 text-violet-400" /> SKILL.md Trigger &amp; Subagent Handoff Topology
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <span role="status" className="font-mono text-amber-300">{skillNote || `${conflicts.length} ${conflicts.length === 1 ? 'overlap' : 'overlaps'}${ownSkills ? '' : ' · example data'}`}</span>
                <label className="cursor-pointer rounded-md border border-cyan-500/50 bg-cyan-500/10 px-2.5 py-1 font-semibold text-cyan-200 focus-within:ring-2 focus-within:ring-cyan-300">
                  Open skills folder
                  <input type="file" multiple className="sr-only" ref={(el) => el?.setAttribute('webkitdirectory', '')} onChange={(e) => { void openSkills([...(e.target.files ?? [])]); e.target.value = ''; }} />
                </label>
              </span>
            </div>

            <div className="relative min-w-[940px]" style={{ height: Math.max(460, ...skills.map((s) => s.y + 130)) }}>
              <svg className="pointer-events-none absolute inset-0 h-full w-full">
                {skills.flatMap((s) =>
                  s.handoffs.map((tid) => {
                    const t = skills.find((x) => x.id === tid);
                    if (!t) return null;
                    return (
                      <path
                        key={`${s.id}-${tid}`}
                        d={`M ${s.x + 220} ${s.y + 38} C ${s.x + 280} ${s.y + 38}, ${t.x - 60} ${t.y + 38}, ${t.x} ${t.y + 38}`}
                        fill="none"
                        stroke="#a78bfa"
                        strokeWidth="2"
                        className="edge-flow"
                      />
                    );
                  }),
                )}
              </svg>
              {skills.map((s) => {
                const hasConf = conflicts.some((c) => c.skillA === s.name || c.skillB === s.name);
                const sel = selectedSkill?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedSkillId(s.id)}
                    style={{ left: s.x, top: s.y, width: 224 }}
                    className={`absolute rounded-xl border bg-[#0F172A]/95 p-3 text-left transition ${
                      hasConf ? 'border-amber-500/70' : 'border-emerald-500/50'
                    } ${sel ? 'ring-2 ring-violet-400' : ''}`}
                  >
                    <div className="flex items-center justify-between font-mono text-[10px]">
                      <span className="text-slate-400">{s.source}</span>
                      <span className={hasConf ? 'text-amber-300' : 'text-emerald-400'}>{hasConf ? 'OVERLAP' : 'CLEAN'}</span>
                    </div>
                    <div className="mt-1 truncate font-mono text-xs font-bold text-slate-50">{s.name}</div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {s.triggers.map((t) => (
                        <span key={t} className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300">{t}</span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <aside className="space-y-4 overflow-y-auto bg-[#0F172A] p-5">
            {selectedSkill && (
              <div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4 space-y-2">
                <div className="font-mono text-xs text-violet-300">{selectedSkill.source}</div>
                <h2 className="font-mono text-base font-bold text-slate-50">{selectedSkill.name}</h2>
                <div className="text-xs text-slate-400">Tools: {selectedSkill.tools.join(', ') || 'no limit given'}</div>
              </div>
            )}

            {ownSkills && ownSkills.problems.length > 0 && (
              <div className="space-y-2 rounded-xl border border-rose-500/50 bg-rose-500/10 p-4 text-xs text-rose-200">
                <div className="font-bold uppercase tracking-wider">Format problems ({ownSkills.problems.length})</div>
                {ownSkills.problems.map((p) => (
                  <div key={`${p.path}-${p.detail}`} className="break-words"><span className="font-mono">{p.path}</span>: {p.detail}</div>
                ))}
              </div>
            )}

            <div className="space-y-2 rounded-xl border border-[#1E293B] bg-[#070B14] p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
                <ShieldAlert className="h-4 w-4" /> Trigger Collisions ({conflicts.length})
              </div>
              {conflicts.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-lg border p-3 text-xs ${
                    c.severity === 'conflict' ? 'border-rose-500/50 bg-rose-500/10 text-rose-200' : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  <div className="font-mono font-bold">{c.skillA} ↔ {c.skillB}</div>
                  <div className="mt-1 opacity-90">{c.reason}</div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {/* MODE 3: KARPATHY GUARDRAIL LINTER & TOKEN FLAMEGRAPH */}
      {mode === 'guardrail' && (
        <div className="grid flex-1 auto-rows-max overflow-y-auto lg:auto-rows-auto lg:overflow-hidden lg:grid-cols-2">
          <section className="flex flex-col space-y-4 overflow-y-auto border-r border-[#1E293B] p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-violet-300">
                Karpathy &amp; `CLAUDE.md` Guardrail Diff Auditor
              </h2>
              <span className={`font-mono text-sm font-extrabold ${guardrailReport.score >= 80 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {guardrailReport.files === 0 ? 'No diff' : `Score ${guardrailReport.score}/100`}
              </span>
            </div>

            <label className="block text-xs text-slate-400">
              Allowed files, or folders ending with / (comma-separated):
              <input
                value={allowedScope}
                onChange={(e) => setAllowedScope(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#1E293B] bg-[#0F172A] px-3 py-1.5 font-mono text-xs text-cyan-200"
              />
            </label>

            <textarea
              aria-label="Diff"
              value={diffText}
              onChange={(e) => setDiffText(e.target.value)}
              spellCheck={false}
              className="h-52 w-full shrink-0 resize-none rounded-xl border border-[#1E293B] bg-[#0F172A] p-3.5 font-mono text-xs leading-5 text-slate-200"
            />

            <div className="space-y-2">
              {guardrailReport.findings.map((f) => (
                <div
                  key={f.id}
                  className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                    f.severity === 'error' ? 'border-rose-500/50 bg-rose-500/10 text-rose-200' : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  {f.severity === 'error' ? <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
                  <div>
                    <div className="font-bold">{f.rule}</div>
                    <div className="mt-0.5 opacity-90">{f.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="flex flex-col space-y-4 overflow-y-auto bg-[#0F172A] p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
                <Flame className="h-4 w-4" /> Where the tokens went{ownContext ? '' : ' (example data)'}
              </h2>
              <span className="font-mono text-xs text-emerald-400">
                Active: {(activeTokens / 1000).toFixed(1)}k · Saved: {(savedTokens / 1000).toFixed(1)}k tok
              </span>
            </div>

            <p className="text-xs text-slate-400">
              {ownContext ? 'From your transcript: everything that went through the main conversation, 4 characters counted as one token unless marked as measured.' : 'Open a Claude Code transcript in the first view to see your own numbers.'} Prune shows what leaving a part out would save.
            </p>

            <div className="flex h-8 w-full shrink-0 overflow-hidden rounded-xl border border-[#1E293B] bg-[#070B14]">
              {flame.map((seg) => {
                if (prunedIds.has(seg.id)) return null;
                return (
                  <div
                    key={seg.id}
                    title={`${seg.label}: ${seg.tokens.toLocaleString()} tokens`}
                    style={{ width: `${(seg.tokens / totalTokens) * 100}%`, backgroundColor: seg.color }}
                    className="h-full transition-all"
                  />
                );
              })}
            </div>

            <div className="space-y-2.5">
              {flame.map((seg) => {
                const pruned = prunedIds.has(seg.id);
                return (
                  <div
                    key={seg.id}
                    className={`flex items-center justify-between rounded-xl border p-3.5 transition ${
                      pruned ? 'border-[#1E293B] bg-[#070B14]/40 opacity-50' : 'border-[#1E293B] bg-[#070B14]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: seg.color }} />
                      <div>
                        <div className="text-xs font-bold text-slate-100">{seg.label}</div>
                        <div className="font-mono text-[11px] text-slate-400">{seg.tokens.toLocaleString()} tokens ({Math.round((seg.tokens / totalTokens) * 100)}%)</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!seg.prunable}
                      onClick={() =>
                        setPrunedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(seg.id)) next.delete(seg.id);
                          else next.add(seg.id);
                          return next;
                        })
                      }
                      className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                        !seg.prunable
                          ? 'cursor-not-allowed border-slate-700 text-slate-500'
                          : pruned
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                            : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                      }`}
                    >
                      {!seg.prunable ? 'LOCKED' : pruned ? 'Restore' : 'Prune'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </WorkbenchShell>
  );
}

export default App;
