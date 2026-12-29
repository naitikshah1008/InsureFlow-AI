import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { MAX_ATTEMPTS } from "@/domain/jobs";
import { CURRENT_RATING_VERSION, SEED_RATING_TABLES } from "@/domain/rating";
import { renderPacketPdf } from "@/lib/pdf";
import { SAMPLES } from "@/lib/samples";

/** The real pipeline on an in-memory Postgres. Only the sanctions check is scripted, to fail on cue. */

const screen = vi.hoisted(() => ({ run: async () => {} }));
vi.mock("./screening", () => ({
  screenCompany: async () => {
    await screen.run();
    return { hit: false, matched: null, provider: "test", attempts: 1 };
  },
}));
vi.mock("next/server", () => ({ after: () => {}, connection: async () => {} }));

const db = drizzle(new PGlite(), { schema });
(globalThis as unknown as { __insureflowDb?: unknown }).__insureflowDb = Promise.resolve(db);

const { claim, complete, enqueue, release } = await import("./queue");
const { runJobs, retryJob } = await import("./worker");
const { createSubmission, processSubmission } = await import("./workflow");

const northpine = SAMPLES.find((s) => s.form.companyName.startsWith("Northpine"))!;
let pdf: Buffer;

const submit = async (key = "k1-northpine", bytes = pdf) =>
  (
    await createSubmission({
      idempotencyKey: key,
      ...northpine.form,
      website: `https://${key}.test`,
      request: { coverages: northpine.form.coverages, limit: northpine.form.limit, retention: northpine.form.retention },
      file: { filename: "a.pdf", contentType: "application/pdf", bytes },
    })
  ).id;

const status = async (id: string) => (await db.select().from(schema.submissions).where(eq(schema.submissions.id, id)))[0].status;
const jobOf = async (id: string, kind = "process_submission") =>
  (await db.select().from(schema.jobs).where(sql`${schema.jobs.submissionId} = ${id} and ${schema.jobs.kind} = ${kind}`))[0];
const makeDue = () => db.update(schema.jobs).set({ runAt: sql`now() - interval '1 second'` }).where(eq(schema.jobs.status, "queued"));
const expireLease = () => db.update(schema.jobs).set({ leaseUntil: sql`now() - interval '1 second'` }).where(eq(schema.jobs.status, "running"));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve("drizzle") });
  await db.insert(schema.ratingTables).values(
    SEED_RATING_TABLES.map((t) => ({ version: t.version, effectiveDate: t.effective_date, isCurrent: t.version === CURRENT_RATING_VERSION, table: t })),
  );
  pdf = Buffer.from(await renderPacketPdf(northpine.form.companyName, northpine.pages));
}, 30_000);

beforeEach(async () => {
  screen.run = async () => {};
  vi.spyOn(console, "error").mockImplementation(() => {});
  await db.execute(sql`truncate submissions cascade`);
});

it("saves the job with the application, then processes it and sends the email", async () => {
  const id = await submit();
  expect(await jobOf(id)).toMatchObject({ status: "queued", attempts: 0 });
  expect(await runJobs()).toBe(2);
  expect(await status(id)).toBe("quoted");
  expect(await jobOf(id)).toMatchObject({ status: "done", attempts: 1 });
  expect(await jobOf(id, "deliver_emails")).toMatchObject({ status: "done" });
  expect(await db.select().from(schema.emailOutbox)).toMatchObject([{ status: "logged" }]);
});

it("retries a temporary failure without showing the applicant an error", async () => {
  const id = await submit();
  screen.run = async () => {
    throw new Error("503 from provider");
  };
  await runJobs();
  expect(await status(id)).toBe("processing");
  expect(await jobOf(id)).toMatchObject({ status: "queued", attempts: 1, lastError: "503 from provider" });
  expect(await runJobs()).toBe(0); // not due yet

  screen.run = async () => {};
  await makeDue();
  await runJobs();
  expect(await status(id)).toBe("quoted");
});

it("gives up after the last attempt, and a person can retry it", async () => {
  const id = await submit();
  screen.run = async () => {
    throw new Error("still down");
  };
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await runJobs();
    await makeDue();
  }
  expect(await status(id)).toBe("error");
  const job = await jobOf(id);
  expect(job).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS });

  screen.run = async () => {};
  await retryJob(job.id, "Avery Morgan");
  expect(await status(id)).toBe("quoted");
  await expect(retryJob(job.id, "Avery Morgan")).rejects.toThrow("Only a failed job");
});

it("doesn't retry a file that can never be read", async () => {
  const id = await submit("broken-pdf", Buffer.from("%PDF-1.4 not really a pdf"));
  await runJobs();
  expect(await status(id)).toBe("error");
  expect(await jobOf(id)).toMatchObject({ status: "failed", attempts: 1 });
});

it("recovers an application whose server died part-way", async () => {
  const id = await submit();
  await claim(); // a worker takes the job...
  await db.update(schema.submissions).set({ status: "processing" }).where(eq(schema.submissions.id, id)); // ...starts, and dies
  expect(await runJobs()).toBe(0); // still within its lease
  await expireLease();
  await runJobs();
  expect(await status(id)).toBe("quoted");
});

it("stops restarting a job that keeps killing its worker", async () => {
  const id = await submit();
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    expect(await claim()).not.toBeNull();
    await expireLease();
  }
  await runJobs();
  expect(await status(id)).toBe("error");
  expect((await jobOf(id)).lastError).toMatch(/server stopped/);
});

it("issues one quote and one email when a slow worker and its replacement both finish", async () => {
  const id = await submit();
  const slow = (await claim())!;
  await expireLease();
  let arrived = 0;
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  screen.run = async () => {
    if (++arrived === 2) open();
    await gate; // hold both until each is mid-pipeline
  };
  await Promise.all([processSubmission(id), runJobs()]);
  expect(arrived).toBe(2);
  expect(await status(id)).toBe("quoted");
  expect(await db.select().from(schema.quotes)).toHaveLength(1);
  expect(await db.select().from(schema.emailOutbox)).toHaveLength(1);

  // The slow worker lost its claim, so it can't overwrite the result.
  expect(await release(db, slow, "late failure", null)).toBe(false);
  await complete(slow);
  expect(await jobOf(id)).toMatchObject({ status: "done", lastError: null });
});

it("gives concurrent workers different jobs, and never queues a duplicate", async () => {
  const a = await submit("co-aaaaaa");
  await submit("co-bbbbbb");
  expect(await enqueue(db, "process_submission", a)).toBe(false);
  const claimed = await Promise.all([claim(), claim(), claim()]);
  expect(new Set(claimed.filter(Boolean).map((j) => j!.id)).size).toBe(2);
  expect(claimed.filter((j) => j === null)).toHaveLength(1);
});
