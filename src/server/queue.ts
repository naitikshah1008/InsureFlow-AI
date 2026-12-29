import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/db";
import { LEASE_SECONDS, type JobKind } from "@/domain/jobs";

/**
 * A small job queue in Postgres. Times come from the database clock, so
 * servers with slightly different clocks still agree on who holds a job.
 */

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Conn = Db | Tx;
const { jobs } = schema;
export type Job = typeof jobs.$inferSelect;

/**
 * Add work, usually inside the caller's transaction. One job per kind and
 * submission: a finished one is queued again, and one that is still waiting or
 * running is left alone (returns false).
 */
export async function enqueue(conn: Conn, kind: JobKind, submissionId: string): Promise<boolean> {
  const rows = await conn
    .insert(jobs)
    .values({ kind, submissionId })
    .onConflictDoUpdate({
      target: [jobs.submissionId, jobs.kind],
      set: { status: "queued", attempts: 0, runAt: sql`now()`, createdAt: sql`now()`, startedAt: null, finishedAt: null, lastError: null },
      setWhere: inArray(jobs.status, ["done", "failed"]),
    })
    .returning({ id: jobs.id });
  return rows.length > 0;
}

/**
 * Take the oldest job that is due, or whose worker's lease ran out. SKIP
 * LOCKED means workers claiming at the same moment each get a different job.
 */
export async function claim(submissionId?: string): Promise<Job | null> {
  const db = await getDb();
  const scope = submissionId ? sql`and submission_id = ${submissionId}` : sql``;
  const [job] = await db
    .update(jobs)
    .set({
      status: "running",
      attempts: sql`${jobs.attempts} + 1`,
      lockToken: sql`gen_random_uuid()`,
      leaseUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,
      startedAt: sql`now()`,
    })
    .where(
      sql`${jobs.id} = (
        select id from jobs
        where ((status = 'queued' and run_at <= now()) or (status = 'running' and lease_until < now())) ${scope}
        order by run_at
        limit 1
        for update skip locked
      )`,
    )
    .returning();
  return job ?? null;
}

/** Only the worker that still holds the job may change it. */
const held = (job: Job) => and(eq(jobs.id, job.id), eq(jobs.status, "running"), eq(jobs.lockToken, job.lockToken!));

export async function complete(job: Job): Promise<void> {
  const db = await getDb();
  await db.update(jobs).set({ status: "done", finishedAt: sql`now()`, lastError: null }).where(held(job));
}

/** Returns false if another worker has since taken the job over. */
export async function release(conn: Conn, job: Job, error: string, retryInSeconds: number | null): Promise<boolean> {
  const rows = await conn
    .update(jobs)
    .set(
      retryInSeconds == null
        ? { status: "failed", lastError: error, finishedAt: sql`now()` }
        : { status: "queued", lastError: error, runAt: sql`now() + make_interval(secs => ${retryInSeconds})` },
    )
    .where(held(job))
    .returning({ id: jobs.id });
  return rows.length > 0;
}

/** Seconds until this submission's next retry, or null if none is waiting. */
export async function secondsToNextRetry(submissionId: string): Promise<number | null> {
  const db = await getDb();
  const [row] = await db
    .select({ s: sql<number>`greatest(0, extract(epoch from min(${jobs.runAt}) - now()))::float` })
    .from(jobs)
    .where(and(eq(jobs.submissionId, submissionId), eq(jobs.status, "queued")));
  return row?.s ?? null;
}
