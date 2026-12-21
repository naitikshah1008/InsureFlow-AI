import Link from "next/link";
import { button } from "@/components/ui";

const STEPS = [
  { n: "1", title: "Submit", body: "A startup fills a short form and uploads its submission PDF.", who: "Applicant" },
  { n: "2", title: "Extract", body: "AI reads the PDF and returns each fact with a confidence score and a verbatim citation, which is verified against the text.", who: "AI" },
  { n: "3", title: "Screen & decide", body: "Sanctions screening, duplicate check, then deterministic eligibility rules: auto-quote, refer, or decline, always with reasons.", who: "Code" },
  { n: "4", title: "Rate", body: "A pure, versioned rating engine prices each coverage line. Every quote stores the plan version it used.", who: "Code" },
  { n: "5", title: "Review", body: "Referred submissions land in the underwriter queue. Every edit re-rates instantly and is written to an append-only audit log.", who: "Underwriter" },
  { n: "6", title: "Quote", body: "Approval issues a quote PDF and emails the applicant via a transactional outbox, exactly once.", who: "Code" },
];

const WHO_TONE: Record<string, string> = {
  Applicant: "text-zinc-500",
  AI: "text-violet-600",
  Code: "text-zinc-500",
  Underwriter: "text-amber-700",
};

export default function Home() {
  return (
    <div className="mx-auto max-w-5xl px-5 py-14">
      <p className="text-sm font-medium text-indigo-600">Startup insurance operations, automated</p>
      <h1 className="mt-2 max-w-3xl text-4xl font-semibold tracking-tight text-zinc-900">
        AI reads the documents. Versioned rules decide. Underwriters approve.
      </h1>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-zinc-600">
        InsureFlow takes a startup&apos;s Tech E&amp;O and Cyber application from upload to quote. Clean submissions
        are quoted with no human touch. Risky ones go to an underwriter with the evidence and the reasons
        already laid out.
      </p>
      <div className="mt-7 flex flex-wrap gap-3">
        <Link href="/underwriting" className={button.primary}>
          Open the underwriting queue →
        </Link>
        <Link href="/apply" className={button.secondary}>
          Submit an application
        </Link>
      </div>

      <ol className="mt-14 grid gap-px overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200 sm:grid-cols-2 lg:grid-cols-3">
        {STEPS.map((s) => (
          <li key={s.n} className="bg-white p-5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-zinc-400">0{s.n}</span>
              <span className={`text-xs font-medium ${WHO_TONE[s.who]}`}>{s.who}</span>
            </div>
            <h3 className="mt-2 text-sm font-semibold text-zinc-900">{s.title}</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-zinc-600">{s.body}</p>
          </li>
        ))}
      </ol>

      <p className="mt-6 text-xs text-zinc-400">
        Portfolio project. Companies, rates and the carrier are fictional; nothing here is an offer of insurance.
      </p>
    </div>
  );
}
