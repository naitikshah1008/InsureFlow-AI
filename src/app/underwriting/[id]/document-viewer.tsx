"use client";

import { useEffect, useMemo, useRef } from "react";
import type { FactKey } from "@/domain/application";
import { cx } from "@/components/ui";

export type Citation = { key: FactKey; page: number | null; source: string | null };

type Range = { start: number; end: number; keys: FactKey[] };

/** Locate a quote in raw page text, tolerating line breaks and spacing. */
function locate(text: string, quote: string): { start: number; end: number } | null {
  const words = quote.replace(/^A:\s*/, "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const m = new RegExp(pattern, "i").exec(text);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

function rangesFor(text: string, citations: Citation[]): Range[] {
  const ranges: Range[] = [];
  for (const c of citations) {
    if (!c.source) continue;
    const r = locate(text, c.source);
    if (!r) continue;
    const same = ranges.find((x) => x.start === r.start && x.end === r.end);
    if (same) same.keys.push(c.key);
    else ranges.push({ ...r, keys: [c.key] });
  }
  ranges.sort((a, b) => a.start - b.start);
  // Drop overlaps: keep the earliest range.
  return ranges.filter((r, i) => i === 0 || r.start >= ranges[i - 1].end);
}

export function DocumentViewer({
  pages,
  citations,
  activeKey,
  onSelect,
  documentUrl,
  filename,
}: {
  pages: string[];
  citations: Citation[];
  activeKey: FactKey | null;
  onSelect: (key: FactKey) => void;
  documentUrl: string | null;
  filename: string | null;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const perPage = useMemo(
    () => pages.map((text, i) => rangesFor(text, citations.filter((c) => c.page === i + 1))),
    [pages, citations],
  );

  useEffect(() => {
    if (!activeKey || !scrollRef.current) return;
    const el = scrollRef.current.querySelector<HTMLElement>(`[data-keys~="${activeKey}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeKey]);

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white">
      <header className="flex items-center justify-between gap-3 border-b border-zinc-100 px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold text-zinc-900">Source document</h2>
          <p className="truncate text-[11px] text-zinc-500">
            {filename ?? "No document"} · text as read by the extractor · <mark className="cite px-0.5">highlighted</mark> = cited
          </p>
        </div>
        {documentUrl && (
          <a href={documentUrl} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-medium text-indigo-600 hover:underline">
            Open PDF ↗
          </a>
        )}
      </header>
      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto bg-zinc-100/70 p-4">
        {pages.length === 0 && <p className="p-6 text-center text-sm text-zinc-500">The document has not been read yet.</p>}
        {pages.map((text, i) => {
          const ranges = perPage[i];
          const parts: React.ReactNode[] = [];
          let pos = 0;
          ranges.forEach((r, j) => {
            if (r.start > pos) parts.push(text.slice(pos, r.start));
            const active = activeKey != null && r.keys.includes(activeKey);
            parts.push(
              <mark
                key={j}
                data-keys={r.keys.join(" ")}
                onClick={() => onSelect(r.keys[0])}
                className={cx("cite cursor-pointer", active && "cite-active")}
                title={`Cited for: ${r.keys.join(", ")}`}
              >
                {text.slice(r.start, r.end)}
              </mark>,
            );
            pos = r.end;
          });
          parts.push(text.slice(pos));
          return (
            <article key={i} className="rounded-lg bg-white px-6 py-5 shadow-sm ring-1 ring-zinc-200">
              <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-zinc-400">Page {i + 1}</div>
              <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-800">{parts}</p>
            </article>
          );
        })}
      </div>
    </div>
  );
}
