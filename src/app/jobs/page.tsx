import Link from "next/link";
import { Suspense } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Card, type Tone } from "@/components/ui";
import { JOB_LABELS, MAX_ATTEMPTS } from "@/domain/jobs";
import { requirePage } from "@/server/auth";
import { getJobStats, listJobs, type JobRow } from "@/server/queries";
import { sweep } from "@/server/worker";
import { RetryButton } from "./retry-button";

export default function JobsPage() {
  return (
    <div className="mx-auto max-w-[1400px] px-5 py-6">
      <h1 className="text-lg font-semibold tracking-tight text-zinc-900">Background jobs</h1>
      <p className="text-sm text-zinc-500">
        Reading documents and sending emails. A failed job is retried automatically, up to {MAX_ATTEMPTS} attempts.
      </p>
      <Suspense fallback={<div className="mt-5 h-64 animate-pulse rounded-xl bg-zinc-100" />}>
        <Jobs />
      </Suspense>
    </div>
  );
}

async function Jobs() {
  await requirePage("review", "/jobs");
  sweep();
  const [stats, rows] = await Promise.all([getJobStats(), listJobs()]);
  return (
    <>
      <AutoRefresh active={stats.waiting + stats.running > 0} />
      <dl className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Waiting" value={stats.waiting} hint={stats.oldestDueSeconds == null ? "Nothing overdue" : `Oldest due ${duration(stats.oldestDueSeconds)} ago`} />
        <Stat label="Running" value={stats.running} hint="Being worked on now" />
        <Stat label="Failed" value={stats.failed} hint="Needs someone to look" alert={stats.failed > 0} />
        <Stat label="Typical processing time" value={stats.typicalSeconds == null ? "–" : duration(stats.typicalSeconds)} hint="Median per application" />
      </dl>

      <Card className="mt-6">
        <ul className="divide-y divide-zinc-100">
          {rows.map((j) => (
            <li key={j.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1 basis-60">
                <Link href={`/underwriting/${j.submissionId}`} className="font-medium text-zinc-900 hover:underline">
                  {j.companyName}
                </Link>{" "}
                <span className="font-mono text-xs text-zinc-400">{j.reference}</span>
                <p className="text-xs text-zinc-500">{JOB_LABELS[j.kind]}</p>
                {j.lastError && <p className="mt-0.5 break-words text-xs text-rose-700">{j.lastError}</p>}
              </div>
              <span className="text-xs tabular-nums text-zinc-500">
                {j.attempts} attempt{j.attempts === 1 ? "" : "s"}
                {j.seconds != null && j.status !== "queued" && ` · ${duration(j.seconds)}`}
              </span>
              <JobBadge job={j} />
              {j.status === "failed" && <RetryButton jobId={j.id} />}
            </li>
          ))}
          {rows.length === 0 && <li className="px-4 py-6 text-sm text-zinc-500">No jobs yet. Each new application adds one.</li>}
        </ul>
      </Card>
    </>
  );
}

function JobBadge({ job }: { job: JobRow }) {
  const [tone, label]: [Tone, string] =
    job.status === "failed"
      ? ["red", "Failed"]
      : job.status === "done"
        ? ["green", "Done"]
        : job.status === "running"
          ? job.stalled
            ? ["amber", "Stalled, restarting"]
            : ["blue", "Running"]
          : job.attempts > 0
            ? ["amber", job.retryIn > 0 ? `Retrying in ${duration(job.retryIn)}` : "Retrying"]
            : ["gray", "Waiting"];
  return <Badge tone={tone}>{label}</Badge>;
}

function Stat({ label, value, hint, alert }: { label: string; value: number | string; hint: string; alert?: boolean }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className={`mt-1 text-2xl font-semibold tabular-nums ${alert ? "text-rose-700" : "text-zinc-900"}`}>{value}</dd>
      <p className="text-[11px] text-zinc-400">{hint}</p>
    </div>
  );
}

function duration(seconds: number): string {
  if (seconds < 10) return `${Math.max(0, seconds).toFixed(1)}s`;
  if (seconds < 90) return `${Math.round(seconds)}s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}
