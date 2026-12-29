"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { COVERAGE_LABELS, COVERAGES, LIMITS, RETENTIONS, type Coverage } from "@/domain/application";
import { submitApplication, type SubmitState } from "@/app/actions";
import { Badge, Spinner, button, cx } from "@/components/ui";
import { formatCompactUsd, formatUsd } from "@/lib/format";

export type SampleOption = {
  slug: string;
  inQueue: boolean;
  form: {
    companyName: string;
    website: string;
    contactName: string;
    contactEmail: string;
    coverages: Coverage[];
    limit: number;
    retention: number;
  };
};

const empty = { companyName: "", website: "", contactName: "", contactEmail: "", coverages: ["tech_eo", "cyber"] as Coverage[], limit: 1_000_000, retention: 25_000 };

export function ApplyForm({ samples }: { samples: SampleOption[] }) {
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // One idempotency key per form instance: a double-submit creates one submission.
  const keyRef = useRef<string | null>(null);
  const [values, setValues] = useState(empty);
  const [fileName, setFileName] = useState<string | null>(null);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);

  const [state, action, pending] = useActionState<SubmitState, FormData>((prev, fd) => {
    keyRef.current ??= crypto.randomUUID();
    fd.set("idempotencyKey", keyRef.current);
    return submitApplication(prev, fd);
  }, {});
  const err = state.fieldErrors ?? {};

  async function loadSample(s: SampleOption) {
    setLoadingSample(s.slug);
    try {
      const res = await fetch(`/samples/${s.slug}.pdf`);
      const blob = await res.blob();
      const file = new File([blob], `${s.slug}-submission.pdf`, { type: "application/pdf" });
      const dt = new DataTransfer();
      dt.items.add(file);
      if (fileRef.current) fileRef.current.files = dt.files;
      setFileName(file.name);
      setValues({ ...s.form });
      keyRef.current = null;
    } finally {
      setLoadingSample(null);
    }
  }

  const set = <K extends keyof typeof values>(k: K, v: (typeof values)[K]) => setValues((x) => ({ ...x, [k]: v }));

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <form
        ref={formRef}
        // Submit manually so a validation error doesn't reset the attached file.
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => action(fd));
        }}
        className="space-y-5 rounded-xl border border-zinc-200 bg-white p-6">
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-[13px] font-semibold text-zinc-900">Company</legend>
          <Field label="Company name" error={err.companyName}>
            <input name="companyName" value={values.companyName} onChange={(e) => set("companyName", e.target.value)} className={input(err.companyName)} />
          </Field>
          <Field label="Website" error={err.website}>
            <input name="website" value={values.website} onChange={(e) => set("website", e.target.value)} placeholder="https://" className={input(err.website)} />
          </Field>
          <Field label="Contact name" error={err.contactName}>
            <input name="contactName" value={values.contactName} onChange={(e) => set("contactName", e.target.value)} className={input(err.contactName)} />
          </Field>
          <Field label="Contact email" error={err.contactEmail}>
            <input name="contactEmail" type="email" value={values.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} className={input(err.contactEmail)} />
          </Field>
        </fieldset>

        <hr className="border-zinc-100" />
        <fieldset>
          <legend className="mb-3 text-[13px] font-semibold text-zinc-900">Coverage</legend>
          <div className="flex flex-wrap gap-2">
            {COVERAGES.map((c) => {
              const on = values.coverages.includes(c);
              return (
                <label
                  key={c}
                  className={cx(
                    "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                    on ? "border-zinc-900 bg-zinc-50 font-medium" : "border-zinc-200 text-zinc-600",
                  )}
                >
                  <input
                    type="checkbox"
                    name="coverages"
                    value={c}
                    checked={on}
                    onChange={() => set("coverages", on ? values.coverages.filter((x) => x !== c) : [...values.coverages, c])}
                    className="accent-zinc-900"
                  />
                  {COVERAGE_LABELS[c]}
                </label>
              );
            })}
          </div>
          {err.coverages && <p className="mt-1 text-xs text-rose-600">{err.coverages}</p>}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Limit">
              <select name="limit" value={values.limit} onChange={(e) => set("limit", +e.target.value)} className={input()}>
                {LIMITS.map((l) => (
                  <option key={l} value={l}>
                    {formatUsd(l)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Retention (deductible)">
              <select name="retention" value={values.retention} onChange={(e) => set("retention", +e.target.value)} className={input()}>
                {RETENTIONS.map((r) => (
                  <option key={r} value={r}>
                    {formatUsd(r)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </fieldset>

        <hr className="border-zinc-100" />
        <fieldset>
          <legend className="mb-1 text-[13px] font-semibold text-zinc-900">Submission packet</legend>
          <p className="mb-3 text-xs text-zinc-500">Company overview, financials and the security questionnaire, as one PDF.</p>
          <label
            className={cx(
              "flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-4 text-sm",
              err.document ? "border-rose-300 bg-rose-50/40" : "border-zinc-300 hover:bg-zinc-50",
            )}
          >
            <span className={fileName ? "font-medium text-zinc-900" : "text-zinc-500"}>{fileName ?? "Choose a PDF…"}</span>
            <span className="text-xs text-zinc-400">PDF · max 10 MB</span>
            <input
              ref={fileRef}
              type="file"
              name="document"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(e) => setFileName(e.target.files?.[0]?.name ?? null)}
            />
          </label>
          {err.document && <p className="mt-1 text-xs text-rose-600">{err.document}</p>}
        </fieldset>

        <div className="flex items-center justify-between border-t border-zinc-100 pt-5">
          <p className="text-xs text-zinc-400">Demo only. Nothing here is an offer of insurance.</p>
          <button type="submit" disabled={pending} className={button.primary}>
            {pending && <Spinner />}
            {pending ? "Submitting…" : "Submit application"}
          </button>
        </div>
        {state.error && <p className="text-sm text-rose-700">{state.error}</p>}
      </form>

      <aside className="space-y-3">
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <h2 className="text-[13px] font-semibold text-zinc-900">Try a sample company</h2>
          <p className="mt-1 text-xs text-zinc-500">Fills the form and attaches a synthetic submission PDF.</p>
          <ul className="mt-3 space-y-2">
            {samples.map((s) => (
              <li key={s.slug} className="flex items-center justify-between gap-2 rounded-lg border border-zinc-100 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-zinc-800">{s.form.companyName}</p>
                  <p className="text-[11px] text-zinc-400">
                    {s.form.coverages.map((c) => (c === "tech_eo" ? "E&O" : "Cyber")).join(" + ")} · {formatCompactUsd(s.form.limit)}
                    {s.inQueue && <> · <a href={`/samples/${s.slug}.pdf`} target="_blank" rel="noreferrer" className="hover:underline">PDF</a></>}
                  </p>
                </div>
                {s.inQueue ? (
                  <Badge>in queue</Badge>
                ) : (
                  <button type="button" onClick={() => loadSample(s)} className={button.secondary} disabled={loadingSample === s.slug}>
                    {loadingSample === s.slug ? <Spinner /> : "Use"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-600">{label}</span>
      {children}
      {error && <span className="mt-1 block text-xs text-rose-600">{error}</span>}
    </label>
  );
}

const input = (error?: string) =>
  cx(
    "w-full rounded-lg border bg-white px-3 py-1.5 text-sm outline-none focus:ring-2",
    error ? "border-rose-300 focus:ring-rose-100" : "border-zinc-300 focus:border-zinc-500 focus:ring-zinc-200",
  );
