"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Coverage } from "@/domain/application";
import { Badge, Kbd, StatusBadge, cx } from "@/components/ui";
import { formatCompactUsd, formatUsd, timeAgo } from "@/lib/format";
import { formatFact } from "@/lib/facts-format";
import type { QueueRow } from "@/server/queries";

const SHORT_COVERAGE: Record<Coverage, string> = { tech_eo: "Tech E&O", cyber: "Cyber" };

export function QueueTable({ rows }: { rows: QueueRow[] }) {
  const router = useRouter();
  const [cursor, setCursor] = useState(0);
  const active = Math.min(cursor, Math.max(rows.length - 1, 0));

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey) return;
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setCursor((c) => Math.min(c + 1, rows.length - 1));
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setCursor((c) => Math.max(c - 1, 0));
      } else if (e.key === "Enter" && rows[active]) {
        router.push(`/underwriting/${rows[active].submission.id}`);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, active, router]);

  useEffect(() => {
    if (!rows.some((r) => r.submission.status === "processing" || r.submission.status === "received")) return;
    const t = setInterval(() => router.refresh(), 1500);
    return () => clearInterval(t);
  }, [rows, router]);

  if (rows.length === 0) {
    return (
      <div className="mt-4 rounded-xl border border-dashed border-zinc-300 bg-white px-6 py-16 text-center">
        <p className="text-sm font-medium text-zinc-800">Queue is clear</p>
        <p className="mt-1 text-sm text-zinc-500">Nothing in this view. New referrals will appear here.</p>
      </div>
    );
  }

  return (
    <div className="mt-4 overflow-hidden rounded-xl border border-zinc-200 bg-white">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[880px] text-sm">
          <thead className="border-b border-zinc-200 bg-zinc-50/70 text-left text-xs text-zinc-500">
            <tr>
              <th className="py-2 pl-4 pr-2 font-medium">Submission</th>
              <th className="px-2 font-medium">Industry</th>
              <th className="px-2 text-right font-medium">Revenue</th>
              <th className="px-2 font-medium">Requested</th>
              <th className="px-2 font-medium">Why it&apos;s here</th>
              <th className="px-2 text-right font-medium">Premium</th>
              <th className="px-2 font-medium">Status</th>
              <th className="py-2 pl-2 pr-4 text-right font-medium">Received</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const s = r.submission;
              const reasons = s.rules?.reasons ?? [];
              const premium = r.quote?.premiumTotal ?? (s.rating?.ok ? s.rating.total : null);
              return (
                <tr
                  key={s.id}
                  onClick={() => router.push(`/underwriting/${s.id}`)}
                  onMouseEnter={() => setCursor(i)}
                  className={cx("cursor-pointer border-b border-zinc-100 last:border-0", i === active ? "bg-indigo-50/60" : "hover:bg-zinc-50")}
                >
                  <td className="relative py-2.5 pl-4 pr-2">
                    {i === active && <span className="absolute inset-y-0 left-0 w-0.5 bg-indigo-500" />}
                    <div className="font-medium text-zinc-900">{s.companyName}</div>
                    <div className="font-mono text-[11px] text-zinc-400">{s.reference} · {s.domain}</div>
                  </td>
                  <td className="whitespace-nowrap px-2 text-zinc-700">{formatFact("industry", r.facts.industry)}</td>
                  <td className="px-2 text-right tabular-nums text-zinc-700">
                    {r.facts.annual_revenue_usd != null ? formatCompactUsd(r.facts.annual_revenue_usd) : "—"}
                  </td>
                  <td className="px-2 text-zinc-700">
                    <div className="whitespace-nowrap">{s.coverages.map((c) => SHORT_COVERAGE[c]).join(" + ")}</div>
                    <div className="text-[11px] text-zinc-400">
                      {formatCompactUsd(s.limit)} limit · {formatCompactUsd(s.retention)} ret.
                    </div>
                  </td>
                  <td className="max-w-[320px] px-2">
                    {s.status === "error" ? (
                      <span className="text-xs text-rose-700">{s.errorMessage}</span>
                    ) : reasons.length === 0 ? (
                      <span className="text-xs text-zinc-400">{s.status === "quoted" ? "Clean: straight-through" : "—"}</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {reasons.slice(0, 2).map((x) => (
                          <Badge key={x.code} tone={x.severity === "decline" ? "red" : "amber"}>
                            {x.code.replaceAll("_", " ").toLowerCase()}
                          </Badge>
                        ))}
                        {reasons.length > 2 && <Badge>+{reasons.length - 2}</Badge>}
                      </div>
                    )}
                  </td>
                  <td className="px-2 text-right tabular-nums">
                    {premium != null ? (
                      <span className={r.quote ? "font-medium text-zinc-900" : "text-zinc-500"} title={r.quote ? "Issued" : "Indicative"}>
                        {formatUsd(premium)}
                      </span>
                    ) : (
                      <span className="text-zinc-400">—</span>
                    )}
                  </td>
                  <td className="px-2">
                    <StatusBadge status={s.status} />
                  </td>
                  <td className="py-2.5 pl-2 pr-4 text-right text-xs text-zinc-500" suppressHydrationWarning>
                    {timeAgo(new Date(s.createdAt))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3 border-t border-zinc-100 bg-zinc-50/70 px-4 py-2 text-[11px] text-zinc-500">
        <span className="flex items-center gap-1">
          <Kbd>J</Kbd>
          <Kbd>K</Kbd> move
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd> open
        </span>
      </div>
    </div>
  );
}
