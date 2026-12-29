import Link from "next/link";
import { Suspense } from "react";
import { STATUSES, type Status } from "@/domain/workflow";
import { cx } from "@/components/ui";
import { requirePage } from "@/server/auth";
import { getQueueStats, listSubmissions } from "@/server/queries";
import { sweep } from "@/server/worker";
import { QueueTable } from "./queue-table";

const TABS: { key: Status | "all"; label: string }[] = [
  { key: "needs_review", label: "Needs review" },
  { key: "quoted", label: "Quoted" },
  { key: "declined", label: "Declined" },
  { key: "all", label: "All" },
];

export default function UnderwritingPage({ searchParams }: PageProps<"/underwriting">) {
  return (
    <div className="mx-auto max-w-[1400px] px-5 py-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-zinc-900">Underwriting queue</h1>
          <p className="text-sm text-zinc-500">Tech E&amp;O and Cyber submissions from startups</p>
        </div>
      </div>
      <Suspense fallback={<QueueSkeleton />}>
        <Queue searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Queue({ searchParams }: { searchParams: PageProps<"/underwriting">["searchParams"] }) {
  await requirePage("review", "/underwriting");
  sweep();
  const sp = await searchParams;
  const raw = typeof sp.status === "string" ? sp.status : "needs_review";
  const filter: Status | "all" = raw === "all" || (STATUSES as readonly string[]).includes(raw) ? (raw as Status | "all") : "needs_review";
  const [rows, stats] = await Promise.all([listSubmissions(filter), getQueueStats()]);

  const tabCount: Record<string, number> = {
    needs_review: stats.needsReview,
    quoted: stats.quoted,
    declined: stats.declined,
    all: stats.total,
  };

  return (
    <>
      <dl className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Needs review" value={stats.needsReview} hint="Referred by rules" tone="amber" />
        <Stat label="Quoted" value={stats.quoted} hint="Auto + approved" />
        <Stat label="Declined" value={stats.declined} hint="Outside appetite" />
        <Stat
          label="Straight-through rate"
          value={`${Math.round(stats.straightThroughRate * 100)}%`}
          hint="Decided with no human touch"
          tone="indigo"
        />
      </dl>

      <div className="mt-6 flex items-center gap-1 overflow-x-auto border-b border-zinc-200">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "needs_review" ? "/underwriting" : `/underwriting?status=${t.key}`}
            className={cx(
              "-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm",
              filter === t.key ? "border-zinc-900 font-medium text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800",
            )}
          >
            {t.label}
            <span className="rounded bg-zinc-100 px-1.5 text-xs tabular-nums text-zinc-600">{tabCount[t.key]}</span>
          </Link>
        ))}
        {stats.inFlight > 0 && <span className="ml-auto whitespace-nowrap pb-2 text-xs text-sky-700">{stats.inFlight} processing…</span>}
      </div>

      <QueueTable rows={rows} />
    </>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: number | string; hint: string; tone?: "amber" | "indigo" }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className={cx("mt-1 text-2xl font-semibold tabular-nums", tone === "amber" ? "text-amber-700" : tone === "indigo" ? "text-indigo-700" : "text-zinc-900")}>
        {value}
      </dd>
      <p className="text-[11px] text-zinc-400">{hint}</p>
    </div>
  );
}

function QueueSkeleton() {
  return (
    <div className="mt-5 space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[86px] animate-pulse rounded-xl bg-zinc-100" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-xl bg-zinc-100" />
      <p className="text-xs text-zinc-400">Loading queue (first run seeds five demo submissions)…</p>
    </div>
  );
}
