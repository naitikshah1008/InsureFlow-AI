/** Background job rules: pure, so retry behaviour is easy to read and test. */

export const JOB_KINDS = ["process_submission", "deliver_emails"] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_LABELS: Record<JobKind, string> = {
  process_submission: "Process application",
  deliver_emails: "Send emails",
};

/** queued → running → done, or back to queued for a retry, or failed. */
export const JOB_STATUSES = ["queued", "running", "done", "failed"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const MAX_ATTEMPTS = 3;

/**
 * How long a worker may hold a job. If it hasn't finished by then it is
 * presumed dead and another worker takes over, so this must be longer than
 * the slowest healthy run (two AI attempts of 45 seconds, plus screening).
 */
export const LEASE_SECONDS = 180;

/** Wait before the next try: 5 seconds, then 30. */
export function retryDelaySeconds(attempt: number): number {
  return attempt <= 1 ? 5 : 30;
}

/** Retrying can't help (e.g. the PDF has no text), so fail straight away. */
export class PermanentError extends Error {}

export function shouldRetry(err: unknown, attempt: number): boolean {
  return !(err instanceof PermanentError) && attempt < MAX_ATTEMPTS;
}
