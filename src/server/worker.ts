import "server-only";
import { eq } from "drizzle-orm";
import { after } from "next/server";
import { getDb, schema } from "@/db";
import { MAX_ATTEMPTS, PermanentError, retryDelaySeconds, shouldRetry, type JobKind } from "@/domain/jobs";
import { deliverEmails } from "./email";
import { claim, complete, enqueue, release, secondsToNextRetry, type Job } from "./queue";
import { ConflictError, SYSTEM, audit, markProcessingFailed, processSubmission, retrySubmission } from "./workflow";

/**
 * Runs jobs from the queue. There is no always-on worker process (the app is
 * serverless), so jobs are started by whatever is awake: the request that
 * queued them, anyone viewing a page (`sweep`), or a scheduled call to
 * /api/jobs/run. Any number of these can run at once.
 */

const HANDLERS: Record<JobKind, (submissionId: string) => Promise<void>> = {
  process_submission: processSubmission,
  deliver_emails: deliverEmails,
};

export async function runJobs(opts: { submissionId?: string; limit?: number; waitForRetries?: boolean } = {}): Promise<number> {
  let ran = 0;
  try {
    while (ran < (opts.limit ?? 10)) {
      const job = await claim(opts.submissionId);
      if (job) {
        await runJob(job);
        ran++;
        continue;
      }
      const wait = opts.waitForRetries && opts.submissionId ? await secondsToNextRetry(opts.submissionId) : null;
      if (wait == null) break;
      await new Promise((r) => setTimeout(r, wait * 1000 + 50));
    }
  } catch (err) {
    // The database itself is unavailable. Jobs keep their place in the queue.
    console.error("[jobs] worker stopped:", err);
  }
  return ran;
}

/** From a page: pick up anything due once the response has been sent. */
export function sweep() {
  after(() => runJobs({ limit: 5 }));
}

async function runJob(job: Job) {
  try {
    // Its workers keep dying, so stop instead of taking down another one.
    if (job.attempts > MAX_ATTEMPTS) throw new PermanentError("The server stopped before finishing, several times in a row.");
    await HANDLERS[job.kind](job.submissionId);
    await complete(job);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const retryIn = shouldRetry(err, job.attempts) ? retryDelaySeconds(job.attempts) : null;
    console.error(`[jobs] ${job.kind} attempt ${job.attempts} failed${retryIn == null ? "" : `, retrying in ${retryIn}s`}: ${message}`);
    const db = await getDb();
    await db.transaction(async (tx) => {
      if (!(await release(tx, job, message, retryIn))) return;
      await audit(tx, {
        submissionId: job.submissionId,
        actor: SYSTEM,
        action: "job_failed",
        details: { job: job.kind, attempt: job.attempts, error: message, retry_in: retryIn },
      });
      if (retryIn == null && job.kind === "process_submission") await markProcessingFailed(tx, job.submissionId, message);
    });
  }
}

/** An underwriter asks for a failed job to be tried again. */
export async function retryJob(jobId: string, by: string) {
  const db = await getDb();
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).limit(1);
  if (!job || job.status !== "failed") throw new ConflictError("Only a failed job can be retried.");
  if (job.kind === "process_submission") {
    await retrySubmission(job.submissionId, by);
  } else {
    await db.transaction(async (tx) => {
      if (!(await enqueue(tx, job.kind, job.submissionId))) throw new ConflictError("A retry is already queued.");
      await audit(tx, { submissionId: job.submissionId, actor: by, action: "retried" });
    });
  }
  await runJobs({ submissionId: job.submissionId });
}
