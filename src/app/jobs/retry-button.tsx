"use client";

import { useState, useTransition } from "react";
import { retryJobAction } from "@/app/actions";
import { Spinner, button } from "@/components/ui";

export function RetryButton({ jobId }: { jobId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      {error && <span className="text-xs text-rose-700">{error}</span>}
      <button
        type="button"
        className={button.secondary}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await retryJobAction(jobId);
            setError(r.ok ? null : r.error);
          })
        }
      >
        {pending && <Spinner />} Retry
      </button>
    </span>
  );
}
