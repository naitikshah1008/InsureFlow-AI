import { SAMPLES } from "@/lib/samples";
import { ApplyForm, type SampleOption } from "./apply-form";

export default function ApplyPage() {
  const samples: SampleOption[] = SAMPLES.map((s) => ({
    slug: s.slug,
    seeded: s.seed,
    form: s.form,
  }));
  return (
    <div className="mx-auto max-w-5xl px-5 py-8">
      <h1 className="text-lg font-semibold tracking-tight text-zinc-900">Apply for coverage</h1>
      <p className="text-sm text-zinc-500">
        Technology E&amp;O and Cyber for venture-backed startups. Upload your submission packet and get a decision in seconds
        when your application is straightforward.
      </p>
      <ApplyForm samples={samples} />
    </div>
  );
}
