"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useState, useTransition } from "react";
import {
  COVERAGE_LABELS,
  FACT_KEYS,
  FACT_LABELS,
  INDUSTRIES,
  INDUSTRY_LABELS,
  SOC2_LABELS,
  SOC2_STATUSES,
  parseFactValue,
  type ApplicationFacts,
  type FactKey,
} from "@/domain/application";
import { JOB_LABELS, type JobKind } from "@/domain/jobs";
import { rate, type RatingResult } from "@/domain/rating";
import { LOW_CONFIDENCE_THRESHOLD, evaluateRules, type RulesResult } from "@/domain/rules";
import { approveAction, declineAction, overrideFactAction, retryAction } from "@/app/actions";
import { Badge, Card, Kbd, Spinner, StatusBadge, button, cx } from "@/components/ui";
import { FACT_INPUT, formatFact } from "@/lib/facts-format";
import { formatCompactUsd, formatUsd } from "@/lib/format";
import type { SubmissionDetail } from "@/server/queries";
import { DocumentViewer } from "./document-viewer";

type FactValue = ApplicationFacts[FactKey];

export function Workbench({ detail }: { detail: SubmissionDetail }) {
  const { submission: s, request, document, facts: factRows, effective, quote, events, emails, ratingTable } = detail;
  const router = useRouter();
  const [selected, setSelected] = useState<FactKey | null>(null);
  const [editing, setEditing] = useState<FactKey | null>(null);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<null | "approve" | "decline">(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<FactKey | null>(null);
  const [pending, start] = useTransition();

  const editable = s.status === "needs_review";
  const inFlight = s.status === "received" || s.status === "processing";
  const rowsByKey = useMemo(() => Object.fromEntries(factRows.map((r) => [r.field, r])), [factRows]);

  // Live re-evaluation: the rules and rating engines are pure, so the
  // browser runs the exact same code as the server to preview a change.
  const parsedDraft = editing ? parseDraft(editing, draft) : null;
  const previewFacts: ApplicationFacts =
    editing && parsedDraft?.ok ? { ...effective.facts, [editing]: parsedDraft.value } : effective.facts;
  const previewConfidence = editing && parsedDraft?.ok ? { ...effective.confidence, [editing]: 1 } : effective.confidence;
  const context = useMemo(() => {
    const reasons = s.rules?.reasons ?? [];
    return {
      sanctionsHit: reasons.some((r) => r.code === "SANCTIONS_MATCH"),
      duplicateOf: reasons.find((r) => r.code === "POSSIBLE_DUPLICATE")?.message.match(/SUB-\d+/)?.[0] ?? null,
    };
  }, [s.rules]);
  const rules: RulesResult =
    factRows.length > 0
      ? evaluateRules({ facts: previewFacts, request, confidence: previewConfidence, ...context })
      : (s.rules ?? { decision: "refer", reasons: [] });
  const rating: RatingResult = safeRate(previewFacts, request, ratingTable);
  const savedTotal = s.rating?.ok ? s.rating.total : null;
  const isDraftChange = editing != null && parsedDraft?.ok === true;

  // Poll while the pipeline is running.
  useEffect(() => {
    if (!inFlight) return;
    const t = setInterval(() => router.refresh(), 1500);
    return () => clearInterval(t);
  }, [inFlight, router]);

  function beginEdit(key: FactKey) {
    if (!editable) return;
    setSelected(key);
    setEditing(key);
    setDraft(toDraft(key, effective.facts[key]));
    setError(null);
  }

  function saveEdit() {
    if (!editing || !parsedDraft) return;
    if (!parsedDraft.ok) return setError(parsedDraft.error);
    const key = editing;
    start(async () => {
      const r = await overrideFactAction(s.id, key, parsedDraft.value);
      if (!r.ok) return setError(r.error);
      setEditing(null);
      setError(null);
      setFlash(key);
      setTimeout(() => setFlash(null), 1300);
    });
  }

  function confirmDecision() {
    if (!mode) return;
    start(async () => {
      const r = mode === "approve" ? await approveAction(s.id, note) : await declineAction(s.id, note);
      if (!r.ok) return setError(r.error);
      setMode(null);
      setNote("");
      setError(null);
    });
  }

  // Keyboard-first review.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
    if (e.key === "Escape") {
      setEditing(null);
      setMode(null);
      setError(null);
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const idx = selected ? FACT_KEYS.indexOf(selected) : -1;
    if (e.key === "j" || e.key === "ArrowDown") {
      e.preventDefault();
      setSelected(FACT_KEYS[Math.min(idx + 1, FACT_KEYS.length - 1)]);
    } else if (e.key === "k" || e.key === "ArrowUp") {
      e.preventDefault();
      setSelected(FACT_KEYS[Math.max(idx - 1, 0)]);
    } else if ((e.key === "e" || e.key === "Enter") && selected && editable && !editing && !mode) {
      e.preventDefault();
      beginEdit(selected);
    } else if (e.key === "a" && editable) {
      e.preventDefault();
      setEditing(null);
      setMode("approve");
    } else if (e.key === "d" && editable) {
      e.preventDefault();
      setEditing(null);
      setMode("decline");
    }
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const citations = FACT_KEYS.map((k) => ({ key: k, page: rowsByKey[k]?.page ?? null, source: rowsByKey[k]?.source ?? null }));
  const canApprove = editable && rules.decision !== "decline" && rating.ok;

  return (
    <div className="mx-auto max-w-[1400px] px-5 py-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href="/underwriting" className="text-xs text-zinc-500 hover:text-zinc-800">
            ← Underwriting queue
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900">{s.companyName}</h1>
            <StatusBadge status={s.status} />
            {s.extractor && (
              <Badge tone={s.extractor.startsWith("openai") ? "indigo" : "gray"} className="font-mono">
                {s.extractor.startsWith("openai") ? `AI · ${s.extractor.slice(7)}` : "heuristic extractor"}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-sm text-zinc-500">
            <span className="font-mono text-xs">{s.reference}</span> · {s.domain} · {s.contactName} &lt;{s.contactEmail}&gt; ·{" "}
            {s.coverages.map((c) => COVERAGE_LABELS[c]).join(" + ")} · {formatCompactUsd(s.limit)} limit ·{" "}
            {formatCompactUsd(s.retention)} retention
          </p>
        </div>
        {editable && (
          <div className="flex items-center gap-2">
            <button className={button.danger} onClick={() => setMode("decline")} disabled={pending}>
              Decline <Kbd>D</Kbd>
            </button>
            <button className={button.primary} onClick={() => setMode("approve")} disabled={pending || !canApprove}>
              Approve &amp; issue quote <Kbd>A</Kbd>
            </button>
          </div>
        )}
      </div>

      {/* Decision bar */}
      {mode && (
        <div className={cx("mt-4 rounded-xl border p-4", mode === "approve" ? "border-zinc-300 bg-white" : "border-rose-200 bg-rose-50/40")}>
          <p className="text-sm font-medium text-zinc-900">
            {mode === "approve"
              ? `Issue a ${rating.ok ? formatUsd(rating.total) : ""} quote to ${s.companyName}?`
              : `Decline ${s.companyName}?`}
          </p>
          {mode === "approve" && rules.reasons.length > 0 && (
            <p className="mt-0.5 text-xs text-zinc-500">
              You are accepting {rules.reasons.length} referral{rules.reasons.length === 1 ? "" : "s"}. They will be recorded with your
              name in the audit log.
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <input
              autoFocus
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && confirmDecision()}
              placeholder={mode === "approve" ? "Note for the file (optional)" : "Reason for decline (sent to the applicant)"}
              className="flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-200"
            />
            <button className={mode === "approve" ? button.primary : button.danger} onClick={confirmDecision} disabled={pending}>
              {pending && <Spinner />}
              {mode === "approve" ? "Confirm approval" : "Confirm decline"} <Kbd>↵</Kbd>
            </button>
            <button className={button.secondary} onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</div>
      )}

      {inFlight && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-800">
          <Spinner /> Reading the document, screening and running the rules…
        </div>
      )}
      {s.status === "error" && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          <span>Processing failed: {s.errorMessage}</span>
          <button
            className={button.secondary}
            disabled={pending}
            onClick={() => start(async () => void (await retryAction(s.id)))}
          >
            {pending && <Spinner />} Retry
          </button>
        </div>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* Left: the document */}
        <div className="lg:sticky lg:top-16 lg:h-[calc(100vh-5.5rem)]">
          <DocumentViewer
            pages={document?.pages ?? []}
            citations={citations}
            activeKey={selected}
            onSelect={setSelected}
            documentUrl={document ? `/api/documents/${document.id}` : null}
            filename={document?.filename ?? null}
          />
        </div>

        {/* Right: decision, facts, premium, history */}
        <div className="space-y-5">
          {quote ? (
            <QuoteCard quote={quote} />
          ) : (
            <DecisionCard rules={rules} status={s.status} isPreview={isDraftChange} />
          )}

          <Card
            title="Extracted facts"
            action={
              <span className="flex items-center gap-2 text-[11px] text-zinc-400">
                <Kbd>J</Kbd>
                <Kbd>K</Kbd> select {editable && (<><Kbd>E</Kbd> edit</>)}
              </span>
            }
          >
            <table className="w-full text-sm">
              <thead className="text-left text-[11px] text-zinc-400">
                <tr>
                  <th className="py-1.5 pl-4 font-medium">Field</th>
                  <th className="font-medium">Value</th>
                  <th className="w-28 font-medium">Confidence</th>
                  <th className="font-medium">Evidence</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {FACT_KEYS.map((key) => {
                  const row = rowsByKey[key];
                  const isEditing = editing === key;
                  const value = effective.facts[key];
                  const conf = row ? (row.isOverridden ? 1 : row.confidence) : 0;
                  return (
                    <tr
                      key={key}
                      onClick={() => setSelected(key)}
                      onDoubleClick={() => beginEdit(key)}
                      className={cx(
                        "group cursor-pointer border-t border-zinc-100 align-top",
                        selected === key ? "bg-indigo-50/60" : "hover:bg-zinc-50",
                        flash === key && "flash",
                      )}
                    >
                      <td className="relative py-2 pl-4 pr-2 text-zinc-600">
                        {selected === key && <span className="absolute inset-y-0 left-0 w-0.5 bg-indigo-500" />}
                        {FACT_LABELS[key]}
                      </td>
                      <td className="py-2 pr-2">
                        {isEditing ? (
                          <FactEditor
                            factKey={key}
                            draft={draft}
                            onChange={setDraft}
                            onSave={saveEdit}
                            onCancel={() => setEditing(null)}
                            pending={pending}
                            invalid={parsedDraft?.ok === false}
                          />
                        ) : (
                          <div>
                            <span className={cx("font-medium", value == null ? "text-rose-600" : "text-zinc-900")}>
                              {value == null ? "Missing" : formatFact(key, value)}
                            </span>
                            {row?.isOverridden && (
                              <div className="text-[11px] text-zinc-400">
                                AI said <span className="line-through">{formatFact(key, row.aiValue)}</span> · edited by {row.overriddenBy}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-2">
                        <Confidence value={conf} overridden={!!row?.isOverridden} missing={value == null} />
                      </td>
                      <td className="max-w-[260px] py-2 pr-2">
                        {row?.source ? (
                          <span className="line-clamp-2 text-xs text-zinc-500" title={row.source}>
                            <span className="mr-1 rounded bg-zinc-100 px-1 font-mono text-[10px] text-zinc-500">p.{row.page ?? "?"}</span>
                            &ldquo;{row.source.replace(/^A:\s*/, "")}&rdquo;
                          </span>
                        ) : (
                          <span className="text-xs text-zinc-400">{row?.isOverridden ? "Set by underwriter" : "Not found in document"}</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 text-right">
                        {editable && !isEditing && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              beginEdit(key);
                            }}
                            className="rounded px-1.5 py-0.5 text-xs text-zinc-400 opacity-0 hover:bg-zinc-200 hover:text-zinc-800 group-hover:opacity-100"
                          >
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>

          {!quote && (
            <PremiumCard rating={rating} savedTotal={savedTotal} isPreview={isDraftChange} effectiveDate={ratingTable.effective_date} />
          )}

          <div className="grid gap-5 xl:grid-cols-2">
            <ActivityCard events={events} />
            <EmailCard emails={emails} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function DecisionCard({ rules, status, isPreview }: { rules: RulesResult; status: string; isPreview: boolean }) {
  const label = { auto_quote: "Eligible to quote", refer: "Referred to underwriter", decline: "Outside appetite: decline" }[rules.decision];
  const tone = { auto_quote: "green", refer: "amber", decline: "red" }[rules.decision] as "green" | "amber" | "red";
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Rules engine <Badge tone={tone}>{label}</Badge>
          {isPreview && <Badge tone="indigo">preview</Badge>}
        </span>
      }
      action={<span className="text-[11px] text-zinc-400">deterministic · no AI</span>}
    >
      {rules.reasons.length === 0 ? (
        <p className="px-4 py-3 text-sm text-zinc-600">
          {status === "needs_review"
            ? "All referral reasons are resolved. This submission can be approved."
            : "No referral or decline rules fired."}
        </p>
      ) : (
        <ul className="divide-y divide-zinc-100">
          {rules.reasons.map((r) => (
            <li key={r.code} className="flex items-start gap-3 px-4 py-2.5">
              <span className={cx("mt-1.5 size-1.5 shrink-0 rounded-full", r.severity === "decline" ? "bg-rose-500" : "bg-amber-500")} />
              <div className="min-w-0">
                <p className="text-sm text-zinc-800">{r.message}</p>
                <p className="font-mono text-[10px] text-zinc-400">{r.code}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PremiumCard({
  rating,
  savedTotal,
  isPreview,
  effectiveDate,
}: {
  rating: RatingResult;
  savedTotal: number | null;
  isPreview: boolean;
  effectiveDate: string;
}) {
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Indicative premium {isPreview && <Badge tone="indigo">preview</Badge>}
        </span>
      }
      action={
        <span className="font-mono text-[11px] text-zinc-400">
          rating plan {rating.version} · eff. {effectiveDate}
        </span>
      }
    >
      {!rating.ok ? (
        <p className="px-4 py-3 text-sm text-rose-700">
          Cannot price yet. Missing: {rating.missing.map((k) => FACT_LABELS[k as FactKey] ?? k).join(", ")}.
        </p>
      ) : (
        <RatingBreakdown rating={rating} savedTotal={isPreview ? savedTotal : null} />
      )}
    </Card>
  );
}

function RatingBreakdown({ rating, savedTotal }: { rating: Extract<RatingResult, { ok: true }>; savedTotal: number | null }) {
  const delta = savedTotal != null ? rating.total - savedTotal : 0;
  return (
    <div className="px-4 py-3">
      <div className="grid gap-4 md:grid-cols-2">
        {rating.lines.map((line) => (
          <div key={line.coverage}>
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-medium text-zinc-800">{COVERAGE_LABELS[line.coverage]}</span>
              <span className="tabular-nums text-sm font-semibold text-zinc-900">{formatUsd(line.premium)}</span>
            </div>
            <dl className="mt-1.5 space-y-0.5 text-xs text-zinc-500">
              <div className="flex justify-between">
                <dt>{line.minimum_applied ? "Minimum premium" : "Revenue exposure (banded)"}</dt>
                <dd className="tabular-nums">{formatUsd(line.base_premium)}</dd>
              </div>
              {line.factors.map((f) => (
                <div key={f.name} className="flex justify-between">
                  <dt>
                    {f.name} <span className="text-zinc-400">({f.detail})</span>
                  </dt>
                  <dd className={cx("tabular-nums", f.value > 1 ? "text-amber-700" : f.value < 1 ? "text-emerald-700" : "")}>
                    × {f.value.toFixed(2)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-baseline justify-between border-t border-zinc-100 pt-3">
        <span className="text-sm text-zinc-600">Total annual premium</span>
        <span className="flex items-baseline gap-2">
          {delta !== 0 && (
            <span className={cx("text-xs tabular-nums", delta > 0 ? "text-amber-700" : "text-emerald-700")}>
              {delta > 0 ? "+" : "−"}
              {formatUsd(Math.abs(delta))}
            </span>
          )}
          <span className="text-xl font-semibold tabular-nums text-zinc-900">{formatUsd(rating.total)}</span>
        </span>
      </div>
    </div>
  );
}

function QuoteCard({ quote }: { quote: NonNullable<SubmissionDetail["quote"]> }) {
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Quote issued <Badge tone="green">{quote.quoteNumber}</Badge>
        </span>
      }
      action={
        <a href={`/api/quotes/${quote.id}`} target="_blank" rel="noreferrer" className="text-xs font-medium text-indigo-600 hover:underline">
          Download PDF ↗
        </a>
      }
    >
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-zinc-100 px-4 py-2.5 text-xs text-zinc-500">
        <span>
          Issued by <span className="text-zinc-800">{quote.issuedBy === "system" ? "automated underwriting" : quote.issuedBy}</span>
        </span>
        <span suppressHydrationWarning>Valid until {new Date(quote.validUntil).toLocaleDateString()}</span>
        <span className="font-mono">rating plan {quote.ratingVersion}</span>
      </div>
      <RatingBreakdown rating={quote.rating} savedTotal={null} />
    </Card>
  );
}

const ACTION_TEXT: Record<string, (d: Record<string, unknown>) => string> = {
  submitted: () => "Submitted the application",
  extracted: (d) => `Extracted ${Object.keys((d.fields as object) ?? {}).length} fields in ${d.ms} ms (${String(d.extractor).split(" ")[0]})`,
  screened: (d) => `Sanctions screening: ${d.hit ? "MATCH" : "clear"} (${d.attempts} attempt${d.attempts === 1 ? "" : "s"})`,
  rules_evaluated: (d) =>
    `Rules: ${String(d.decision).replace("_", "-")}${(d.reasons as string[])?.length ? ` · ${(d.reasons as string[]).join(", ")}` : ""}`,
  field_overridden: (d) =>
    `Changed ${FACT_LABELS[d.field as FactKey] ?? d.field}: ${formatFact(d.field as FactKey, d.before as FactValue)} → ${formatFact(d.field as FactKey, d.after as FactValue)}`,
  retried: () => "Asked for a retry",
  job_failed: (d) =>
    `${JOB_LABELS[d.job as JobKind]}: attempt ${d.attempt} failed${d.retry_in == null ? ", no more retries" : `, retrying in ${d.retry_in}s`} · ${d.error}`,
  quote_issued: (d) => `Issued quote ${d.quote_number} for ${formatUsd(d.premium as number)} (plan ${d.rating_version})`,
};

function ActivityCard({ events }: { events: SubmissionDetail["events"] }) {
  return (
    <Card title="Audit log" action={<span className="text-[11px] text-zinc-400">append-only</span>}>
      <ol className="max-h-80 space-y-0 overflow-y-auto px-4 py-2">
        {events.map((e) => {
          const d = (e.details ?? {}) as Record<string, unknown>;
          const text =
            e.action === "status_changed"
              ? `Status ${e.fromStatus ?? "—"} → ${e.toStatus}${d.note ? ` · “${d.note}”` : ""}${d.reason && typeof d.reason === "string" ? ` · ${d.reason}` : ""}${d.error ? ` · ${d.error}` : ""}`
              : (ACTION_TEXT[e.action]?.(d) ?? e.action);
          const actor = e.actor === "system" ? "System" : e.actor === "ai" ? "AI" : e.actor.startsWith("applicant:") ? "Applicant" : e.actor;
          return (
            <li key={e.id} className="relative border-l border-zinc-200 py-1.5 pl-4">
              <span
                className={cx(
                  "absolute -left-[4.5px] top-3 size-2 rounded-full ring-2 ring-white",
                  actor === "AI" ? "bg-violet-500" : actor === "System" ? "bg-zinc-400" : actor === "Applicant" ? "bg-sky-500" : "bg-amber-500",
                )}
              />
              <p className="text-xs text-zinc-800">{text}</p>
              <p className="text-[10px] text-zinc-400" suppressHydrationWarning>
                {actor} · {new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </p>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function EmailCard({ emails }: { emails: SubmissionDetail["emails"] }) {
  return (
    <Card title="Email outbox" action={<span className="text-[11px] text-zinc-400">sent after commit</span>}>
      {emails.length === 0 ? (
        <p className="px-4 py-3 text-xs text-zinc-500">No emails yet. The applicant is emailed when a decision is made.</p>
      ) : (
        <ul className="divide-y divide-zinc-100">
          {emails.map((m) => (
            <li key={m.id} className="px-4 py-2.5">
              <details>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-zinc-800">{m.subject}</span>
                  <Badge tone={m.status === "sent" ? "green" : m.status === "failed" ? "red" : "gray"}>
                    {m.status === "logged" ? "logged (dev)" : m.status}
                  </Badge>
                </summary>
                <p className="mt-1 text-[11px] text-zinc-400">To {m.to}</p>
                <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-zinc-50 p-2.5 font-sans text-xs text-zinc-700">{m.body}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Confidence({ value, overridden, missing }: { value: number; overridden: boolean; missing: boolean }) {
  if (overridden) return <Badge tone="indigo">Verified</Badge>;
  if (missing) return <Badge tone="red">Missing</Badge>;
  const pct = Math.round(value * 100);
  const low = value < LOW_CONFIDENCE_THRESHOLD;
  return (
    <div className="flex items-center gap-2" title={low ? "Below the 70% threshold: routed to a human" : undefined}>
      <div className="h-1.5 w-12 overflow-hidden rounded-full bg-zinc-100">
        <div className={cx("h-full rounded-full", low ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${pct}%` }} />
      </div>
      <span className={cx("text-xs tabular-nums", low ? "font-medium text-amber-700" : "text-zinc-500")}>{pct}%</span>
    </div>
  );
}

function FactEditor({
  factKey,
  draft,
  onChange,
  onSave,
  onCancel,
  pending,
  invalid,
}: {
  factKey: FactKey;
  draft: string;
  onChange: (v: string) => void;
  onSave: () => void;
  onCancel: () => void;
  pending: boolean;
  invalid: boolean;
}) {
  const kind = FACT_INPUT[factKey];
  const cls = cx(
    "w-full rounded-md border bg-white px-2 py-1 text-sm outline-none focus:ring-2",
    invalid ? "border-rose-400 focus:ring-rose-100" : "border-zinc-300 focus:border-indigo-400 focus:ring-indigo-100",
  );
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onSave();
    }
    if (e.key === "Escape") onCancel();
  };
  const options =
    kind === "boolean"
      ? [["true", "Yes"], ["false", "No"]]
      : kind === "industry"
        ? INDUSTRIES.map((i) => [i, INDUSTRY_LABELS[i]])
        : kind === "soc2"
          ? SOC2_STATUSES.map((v) => [v, SOC2_LABELS[v]])
          : null;
  return (
    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {options ? (
        <select autoFocus value={draft} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} className={cls}>
          <option value="" disabled>
            Select…
          </option>
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      ) : (
        <input
          autoFocus
          value={draft}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={(e) => e.currentTarget.select()}
          inputMode={kind === "text" ? "text" : "decimal"}
          placeholder={kind === "money" ? "e.g. 2.1M" : undefined}
          className={cls}
        />
      )}
      <button onClick={onSave} disabled={pending || invalid} className="rounded-md bg-zinc-900 px-2 py-1 text-xs font-medium text-white disabled:opacity-40">
        {pending ? <Spinner className="size-3" /> : "Save"}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------

function toDraft(key: FactKey, v: FactValue): string {
  if (v === null || v === undefined) return "";
  if (FACT_INPUT[key] === "boolean") return v ? "true" : "false";
  return String(v);
}

function parseDraft(key: FactKey, draft: string): { ok: true; value: FactValue } | { ok: false; error: string } {
  const kind = FACT_INPUT[key];
  const t = draft.trim();
  if (!t) return { ok: false, error: "Enter a value" };
  let raw: unknown = t;
  if (kind === "money") {
    const m = t.replace(/[$,\s]/g, "").match(/^(\d+(?:\.\d+)?)([kKmM])?$/);
    if (!m) return { ok: false, error: "Enter an amount like 2100000 or 2.1M" };
    const mult = m[2]?.toLowerCase() === "m" ? 1_000_000 : m[2]?.toLowerCase() === "k" ? 1_000 : 1;
    raw = Math.round(parseFloat(m[1]) * mult);
  } else if (kind === "integer") {
    if (!/^\d+$/.test(t)) return { ok: false, error: "Enter a whole number" };
    raw = parseInt(t, 10);
  } else if (kind === "boolean") {
    raw = t === "true";
  }
  const parsed = parseFactValue(key, raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: "Invalid value" };
}

function safeRate(facts: ApplicationFacts, request: SubmissionDetail["request"], table: SubmissionDetail["ratingTable"]): RatingResult {
  try {
    return rate(facts, request, table);
  } catch {
    return { ok: false, version: table.version, missing: ["rating factor"] };
  }
}
