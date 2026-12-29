import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { Role } from "@/domain/auth";

/**
 * Calls the real server actions and queries against an in-memory Postgres,
 * the way a hand-written request would, with only the Next.js request stubbed.
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ connection: async () => {}, after: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const db = drizzle(new PGlite(), { schema });
const g = globalThis as unknown as { __insureflowDb?: unknown; __insureflowSeed?: unknown };
g.__insureflowDb = Promise.resolve(db);
g.__insureflowSeed = Promise.resolve();

const actions = await import("@/app/actions");
const login = await import("@/app/login/actions");
const auth = await import("./auth");
const queries = await import("./queries");
const { createSubmission, MAX_SUBMISSIONS_PER_HOUR } = await import("./workflow");
const { SEED_RATING_TABLES, CURRENT_RATING_VERSION } = await import("@/domain/rating");

const DENIED = { ok: false, error: "Your role doesn't allow this action." };
const SIGNED_OUT = { ok: false, error: "Your session has ended. Please sign in again." };

async function signIn(role: Role) {
  await auth.signInDemoUser(role);
  return (await auth.getUser())!;
}

const submit = (key: string, createdBy?: { id: string; email: string }) =>
  createSubmission({
    idempotencyKey: key,
    createdBy,
    companyName: "Test Co",
    website: `https://${key}.test`,
    contactName: "Pat Doe",
    contactEmail: "pat@example.test",
    request: { coverages: ["cyber"], limit: 1_000_000, retention: 25_000 },
    file: { filename: "a.pdf", contentType: "application/pdf", bytes: Buffer.from("%PDF-") },
  });

const statusOf = async (id: string) =>
  (await db.select({ s: schema.submissions.status }).from(schema.submissions).where(eq(schema.submissions.id, id)))[0].s;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve("drizzle") });
  await db.insert(schema.ratingTables).values(
    SEED_RATING_TABLES.map((t) => ({ version: t.version, effectiveDate: t.effective_date, isCurrent: t.version === CURRENT_RATING_VERSION, table: t })),
  );
}, 30_000);

beforeEach(async () => {
  jar.clear();
  vi.unstubAllEnvs();
  await db.execute(sql`truncate submissions, sessions cascade`);
});

it("blocks applicants and signed-out callers from every underwriter command", async () => {
  const { id } = await submit("review-me");
  await db.update(schema.submissions).set({ status: "needs_review" }).where(eq(schema.submissions.id, id));
  const calls = [
    () => actions.approveAction(id, ""),
    () => actions.declineAction(id, "Not a fit"),
    () => actions.overrideFactAction(id, "employee_count", 5),
    () => actions.retryAction(id),
    () => actions.resetDemoAction(),
  ];
  for (const call of calls) expect(await call()).toEqual(SIGNED_OUT);
  await signIn("applicant");
  for (const call of calls) expect(await call()).toEqual(DENIED);
  expect(await statusOf(id)).toBe("needs_review");
  await expect(queries.listSubmissions("all")).rejects.toThrow("role");
  await expect(queries.getQueueStats()).rejects.toThrow("role");
});

it("lets an underwriter decline, records their name, and refuses a demo reset", async () => {
  const { id } = await submit("decline-me");
  await db.update(schema.submissions).set({ status: "needs_review" }).where(eq(schema.submissions.id, id));
  await signIn("underwriter");
  expect(await actions.resetDemoAction()).toEqual(DENIED);
  expect(await actions.declineAction(id, "Not a fit")).toEqual({ ok: true });
  const events = await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.submissionId, id));
  expect(events.at(-1)).toMatchObject({ actor: "Avery Morgan", toStatus: "declined" });
});

it("only lets applicants submit", async () => {
  expect((await actions.submitApplication({}, new FormData())).error).toMatch(/sign in/);
  for (const role of ["underwriter", "admin"] as const) {
    await signIn(role);
    expect((await actions.submitApplication({}, new FormData())).error).toMatch(/role/);
  }
  await signIn("applicant");
  expect((await actions.submitApplication({}, new FormData())).fieldErrors).toBeDefined();
});

it("shows applicants their own submissions and files, and nobody else's", async () => {
  const sam = await signIn("applicant");
  const mine = await submit("mine", sam);
  const other = await submit("other");
  const docOf = async (id: string) =>
    (await db.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.submissionId, id)))[0].id;
  const [myDoc, otherDoc] = [await docOf(mine.id), await docOf(other.id)];

  expect(await queries.getSubmissionDetail(mine.id)).not.toBeNull();
  expect(await queries.getSubmissionDetail(other.id)).toBeNull();
  expect(await queries.getDocumentFile(myDoc)).not.toBeNull();
  expect(await queries.getDocumentFile(otherDoc)).toBeNull();
  expect((await queries.listMySubmissions()).map((s) => s.id)).toEqual([mine.id]);

  await signIn("underwriter");
  expect(await queries.getSubmissionDetail(other.id)).not.toBeNull();
  await auth.endSession();
  expect(await queries.getSubmissionDetail(mine.id)).toBeNull();
  expect(await queries.getDocumentFile(myDoc)).toBeNull();
});

it("revokes, expires and hashes sessions, and honours DEMO_LOGIN=off", async () => {
  await signIn("underwriter");
  const [token] = [...jar.values()];
  const [row] = await db.select().from(schema.sessions);
  expect(row.tokenHash).not.toBe(token);

  // Switching role replaces the session, so the old cookie stops working.
  await signIn("applicant");
  const current = new Map(jar);
  jar.set([...jar.keys()][0], token);
  expect(await auth.getUser()).toBeNull();
  for (const [k, v] of current) jar.set(k, v);
  expect((await auth.getUser())?.role).toBe("applicant");

  vi.stubEnv("DEMO_LOGIN", "off");
  expect(await auth.getUser()).toBeNull();
  await expect(auth.signInDemoUser("admin")).rejects.toThrow("turned off");
  vi.unstubAllEnvs();

  await db.update(schema.sessions).set({ expiresAt: new Date(Date.now() - 1000) });
  expect(await auth.getUser()).toBeNull();
});

it("sends each role to a page it can open, never off-site", async () => {
  const id = "82ce896c-4202-4c3c-a03b-fb3258534ec7";
  await expect(login.signInAsAction("underwriter", `/underwriting/${id}`)).rejects.toThrow(`REDIRECT /underwriting/${id}`);
  await expect(login.signInAsAction("applicant", "/underwriting")).rejects.toThrow(/REDIRECT \/apply$/);
  await expect(login.signInAsAction("admin", "//evil.test")).rejects.toThrow(/REDIRECT \/underwriting$/);
  await expect(login.signInAsAction("superuser" as Role)).rejects.toThrow(/REDIRECT \/login$/);
});

it("caps applicant submissions per hour but still honours a repeated key", async () => {
  const sam = await signIn("applicant");
  for (let i = 0; i < MAX_SUBMISSIONS_PER_HOUR; i++) await submit(`bulk-${i}`, sam);
  await expect(submit("one-too-many", sam)).rejects.toThrow("hourly limit");
  expect((await submit("bulk-0", sam)).created).toBe(false);
});

it("refuses back-to-back demo resets", async () => {
  await signIn("admin");
  expect(await actions.resetDemoAction()).toMatchObject({ ok: false, error: expect.stringMatching(/less than a minute/) });
});

it("lets an admin reset the demo without signing anyone out", async () => {
  await signIn("admin");
  await submit("temporary");
  await db.update(schema.ratingTables).set({ createdAt: new Date(Date.now() - 120_000) });
  await expect(actions.resetDemoAction()).rejects.toThrow("REDIRECT /underwriting");
  const rows = await db.select({ key: schema.submissions.idempotencyKey }).from(schema.submissions);
  expect(rows).toHaveLength(5);
  expect(rows.every((r) => r.key.startsWith("seed-"))).toBe(true);
  expect((await auth.getUser())?.role).toBe("admin");
}, 30_000);

it("keeps the old data when a reset fails part-way", async () => {
  const { resetDemo } = await import("./seed");
  const snapshot = () => db.select({ id: schema.submissions.id, reference: schema.submissions.reference }).from(schema.submissions).orderBy(schema.submissions.reference);
  await signIn("applicant");
  await submit("existing");
  const before = await snapshot();
  expect(before).toHaveLength(1);
  const aged = new Date(Date.now() - 120_000);
  await db.update(schema.ratingTables).set({ createdAt: aged });
  // As when a server runs new code against a database without the jobs table.
  await db.execute("alter table jobs rename to jobs_missing");
  try {
    await expect(resetDemo()).rejects.toThrow();
  } finally {
    await db.execute("alter table jobs_missing rename to jobs");
  }
  expect(await snapshot()).toEqual(before);
  expect((await db.select().from(schema.ratingTables))[0].createdAt).toEqual(aged); // so it can be retried at once
  await resetDemo();
  const after = await snapshot();
  expect(after.map((s) => s.reference)).toEqual(["SUB-1001", "SUB-1002", "SUB-1003", "SUB-1004", "SUB-1005"]);
  expect(after.some((s) => s.id === before[0].id)).toBe(false);
}, 30_000);

it("marks a sample as in the queue only while it is in the database", async () => {
  await db.update(schema.ratingTables).set({ createdAt: new Date(Date.now() - 120_000) });
  await (await import("./seed")).resetDemo();
  await signIn("applicant");
  expect(await queries.listQueuedSamples(["ledgerline", "parcelpath", "northpine"])).toEqual(new Set(["ledgerline", "parcelpath"]));
  await db.delete(schema.submissions).where(eq(schema.submissions.idempotencyKey, "seed-ledgerline"));
  expect(await queries.listQueuedSamples(["ledgerline", "parcelpath", "northpine"])).toEqual(new Set(["parcelpath"]));
}, 30_000);
