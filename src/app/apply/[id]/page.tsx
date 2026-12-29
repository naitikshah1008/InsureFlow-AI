import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { COVERAGE_LABELS } from "@/domain/application";
import type { Status } from "@/domain/workflow";
import { AutoRefresh } from "@/components/auto-refresh";
import { Card, Spinner, button, cx } from "@/components/ui";
import { formatUsd } from "@/lib/format";
import { can } from "@/domain/auth";
import { signInAsAction } from "@/app/login/actions";
import { demoLoginEnabled, getUser } from "@/server/auth";
import { getSubmissionDetail } from "@/server/queries";
import { sweep } from "@/server/worker";

export default function ApplicationStatusPage({ params }: PageProps<"/apply/[id]">) {
  return (
    <div className="mx-auto max-w-2xl px-5 py-10">
      <Suspense
        fallback={
          <Card>
            <div className="flex items-start gap-3 p-6">
              <Spinner className="mt-1 text-indigo-600" />
              <div>
                <p className="font-medium text-zinc-900">Reviewing your application</p>
                <p className="mt-1 text-sm text-zinc-500">Reading your documents and checking eligibility…</p>
              </div>
            </div>
          </Card>
        }
      >
        <StatusView params={params} />
      </Suspense>
    </div>
  );
}

const STEPS = ["Received", "Under review", "Decision"];

function stepIndex(status: Status) {
  if (status === "received" || status === "processing" || status === "error") return 1;
  if (status === "needs_review") return 1;
  return 2;
}

async function StatusView({ params }: { params: PageProps<"/apply/[id]">["params"] }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await getUser();
  if (!user) redirect(`/login?next=/apply/${id}`);
  const detail = await getSubmissionDetail(id);
  if (!detail) notFound();
  sweep();
  const { submission: s, quote } = detail;
  const current = stepIndex(s.status);
  const working = s.status === "received" || s.status === "processing";

  return (
    <>
      <AutoRefresh active={working} />
      <p className="font-mono text-xs text-zinc-400">{s.reference}</p>
      <h1 className="text-xl font-semibold tracking-tight text-zinc-900">{s.companyName}</h1>
      <p className="text-sm text-zinc-500">
        {s.coverages.map((c) => COVERAGE_LABELS[c]).join(" + ")} · {formatUsd(s.limit)} limit
      </p>

      <ol className="mt-6 flex items-center gap-2">
        {STEPS.map((label, i) => (
          <li key={label} className="flex flex-1 items-center gap-2">
            <span
              className={cx(
                "grid size-6 shrink-0 place-items-center rounded-full text-xs font-medium",
                i < current || (i === current && !working && s.status !== "needs_review")
                  ? "bg-zinc-900 text-white"
                  : i === current
                    ? "bg-indigo-100 text-indigo-700 ring-2 ring-indigo-300"
                    : "bg-zinc-100 text-zinc-400",
              )}
            >
              {i + 1}
            </span>
            <span className={cx("text-xs", i <= current ? "text-zinc-800" : "text-zinc-400")}>{label}</span>
            {i < STEPS.length - 1 && <span className="h-px flex-1 bg-zinc-200" />}
          </li>
        ))}
      </ol>

      <Card className="mt-6">
        <div className="p-6">
          {working && (
            <div className="flex items-start gap-3">
              <Spinner className="mt-1 text-indigo-600" />
              <div>
                <p className="font-medium text-zinc-900">Reviewing your application</p>
                <p className="mt-1 text-sm text-zinc-500">
                  We&apos;re reading your documents and checking eligibility. Most straightforward applications get a decision in under a minute.
                </p>
              </div>
            </div>
          )}
          {s.status === "needs_review" && (
            <>
              <p className="font-medium text-zinc-900">An underwriter is reviewing your application</p>
              <p className="mt-1 text-sm text-zinc-500">
                A few details need a human look. You&apos;ll get an email at {s.contactEmail} as soon as there&apos;s a decision.
              </p>
            </>
          )}
          {s.status === "error" && (
            <>
              <p className="font-medium text-zinc-900">We hit a problem reading your documents</p>
              <p className="mt-1 text-sm text-zinc-500">Our team has been notified and will follow up by email.</p>
            </>
          )}
          {s.status === "declined" && (
            <>
              <p className="font-medium text-zinc-900">We can&apos;t offer coverage under this program</p>
              <p className="mt-1 text-sm text-zinc-500">We&apos;ve emailed {s.contactEmail} with the details.</p>
            </>
          )}
          {s.status === "quoted" && quote && (
            <>
              <p className="text-sm text-zinc-500">Your quote is ready</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-zinc-900">
                {formatUsd(quote.premiumTotal)}
                <span className="text-base font-normal text-zinc-500"> / year</span>
              </p>
              <ul className="mt-4 space-y-1 text-sm">
                {quote.rating.lines.map((l) => (
                  <li key={l.coverage} className="flex justify-between text-zinc-600">
                    <span>{COVERAGE_LABELS[l.coverage]}</span>
                    <span className="tabular-nums">{formatUsd(l.premium)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-5 flex items-center justify-between gap-3 border-t border-zinc-100 pt-4">
                <span className="text-xs text-zinc-500" suppressHydrationWarning>
                  {quote.quoteNumber} · valid until {new Date(quote.validUntil).toLocaleDateString()}
                </span>
                <a href={`/api/quotes/${quote.id}`} target="_blank" rel="noreferrer" className={button.primary}>
                  Download quote PDF
                </a>
              </div>
            </>
          )}
        </div>
      </Card>

      <div className="mt-6 text-center text-xs text-zinc-400">
        {can(user, "review") ? (
          <Link href={`/underwriting/${s.id}`} className="text-indigo-600 hover:underline">
            Open the underwriter&apos;s view →
          </Link>
        ) : (
          demoLoginEnabled() && (
            <form action={signInAsAction.bind(null, "underwriter", `/underwriting/${s.id}`)}>
              Demo:{" "}
              <button type="submit" className="cursor-pointer text-indigo-600 hover:underline">
                switch to Underwriter and open this submission →
              </button>
            </form>
          )
        )}
      </div>
    </>
  );
}
