import Link from "next/link";
import { Suspense } from "react";
import { Card, StatusBadge } from "@/components/ui";
import { SAMPLES } from "@/lib/samples";
import { requirePage } from "@/server/auth";
import { listMySubmissions, listQueuedSamples } from "@/server/queries";
import { ApplyForm, type SampleOption } from "./apply-form";

export default function ApplyPage() {
  return (
    <div className="mx-auto max-w-5xl px-5 py-8">
      <h1 className="text-lg font-semibold tracking-tight text-zinc-900">Apply for coverage</h1>
      <p className="text-sm text-zinc-500">
        Technology E&amp;O and Cyber for venture-backed startups. Upload your submission packet and get a decision in seconds
        when your application is straightforward.
      </p>
      <Suspense fallback={<div className="mt-6 h-96 animate-pulse rounded-xl bg-zinc-100" />}>
        <Portal />
      </Suspense>
    </div>
  );
}

async function Portal() {
  await requirePage("submit", "/apply");
  const [mine, queued] = await Promise.all([listMySubmissions(), listQueuedSamples(SAMPLES.map((s) => s.slug))]);
  const samples: SampleOption[] = SAMPLES.map((s) => ({
    slug: s.slug,
    inQueue: queued.has(s.slug),
    form: s.form,
  }));
  return (
    <>
      {mine.length > 0 && (
        <Card title="Your applications" className="mt-6">
          <ul className="divide-y divide-zinc-100">
            {mine.map((s) => (
              <li key={s.id}>
                <Link href={`/apply/${s.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-zinc-50">
                  <span className="min-w-0 truncate">
                    <span className="font-medium text-zinc-900">{s.companyName}</span>{" "}
                    <span className="font-mono text-xs text-zinc-400">{s.reference}</span>
                  </span>
                  <StatusBadge status={s.status} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ApplyForm samples={samples} />
    </>
  );
}
