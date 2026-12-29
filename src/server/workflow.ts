import "server-only";
import { and, asc, eq, gt, isNotNull, lt, ne, sql } from "drizzle-orm";
import {
  FACT_KEYS,
  parseFactValue,
  type ApplicationFacts,
  type CoverageRequest,
  type FactKey,
} from "@/domain/application";
import { PermanentError } from "@/domain/jobs";
import { rate, ratingTableSchema, type RatingResult, type RatingTable } from "@/domain/rating";
import { evaluateRules, type RulesResult } from "@/domain/rules";
import { assertTransition, type Status } from "@/domain/workflow";
import { getDb, schema, type Db } from "@/db";
import { formatUsd, normalizeDomain } from "@/lib/format";
import { renderQuotePdf } from "@/lib/pdf";
import { extractFacts, pdfToPages } from "./extraction";
import { queueEmail } from "./email";
import { enqueue } from "./queue";
import { screenCompany } from "./screening";

const { submissions, documents, extractions, ratingTables, quotes, auditEvents } = schema;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Conn = Db | Tx;
export type Submission = typeof submissions.$inferSelect;

export const SYSTEM = "system";
export const AI = "ai";

// ---------------------------------------------------------------------------
// Primitives: audit log and compare-and-set status transitions
// ---------------------------------------------------------------------------

export async function audit(
  conn: Conn,
  e: { submissionId: string; actor: string; action: string; from?: Status; to?: Status; details?: Record<string, unknown> },
) {
  await conn.insert(auditEvents).values({
    submissionId: e.submissionId,
    actor: e.actor,
    action: e.action,
    fromStatus: e.from,
    toStatus: e.to,
    details: e.details,
  });
}

/**
 * Move a submission between states. The UPDATE only matches if the row is
 * still in `from`, so two concurrent approvals cannot both succeed.
 */
async function transition(
  conn: Conn,
  submissionId: string,
  from: Status,
  to: Status,
  actor: string,
  extra: Partial<typeof submissions.$inferInsert> = {},
  details?: Record<string, unknown>,
): Promise<boolean> {
  assertTransition(from, to);
  const updated = await conn
    .update(submissions)
    .set({ ...extra, status: to, updatedAt: new Date() })
    .where(and(eq(submissions.id, submissionId), eq(submissions.status, from)))
    .returning({ id: submissions.id });
  if (updated.length === 0) return false;
  await audit(conn, { submissionId, actor, action: "status_changed", from, to, details });
  return true;
}

export class ConflictError extends Error {}
export class RateLimitError extends Error {}

/** Each submission costs an AI call, and demo accounts are public. */
export const MAX_SUBMISSIONS_PER_HOUR = 30;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getCurrentRatingTable(conn: Conn): Promise<RatingTable> {
  const [row] = await conn.select().from(ratingTables).where(eq(ratingTables.isCurrent, true)).limit(1);
  if (!row) throw new Error("No current rating table");
  return ratingTableSchema.parse(row.table);
}

export function requestOf(s: Submission): CoverageRequest {
  return { coverages: s.coverages, limit: s.limit, retention: s.retention };
}

export type FactRow = typeof extractions.$inferSelect;

/** What the system currently believes: underwriter overrides win over AI values. */
export function effectiveFacts(rows: FactRow[]) {
  const facts = Object.fromEntries(FACT_KEYS.map((k) => [k, null])) as ApplicationFacts;
  const confidence: Partial<Record<FactKey, number>> = {};
  for (const r of rows) {
    const value = r.isOverridden ? r.overrideValue : r.aiValue;
    (facts as Record<FactKey, unknown>)[r.field] = value ?? null;
    confidence[r.field] = r.isOverridden ? 1 : r.confidence;
  }
  return { facts, confidence };
}

async function findDuplicate(conn: Conn, s: Submission): Promise<string | null> {
  const [dup] = await conn
    .select({ reference: submissions.reference })
    .from(submissions)
    .where(
      and(
        eq(submissions.domain, s.domain),
        ne(submissions.id, s.id),
        ne(submissions.status, "declined"),
        lt(submissions.createdAt, s.createdAt),
      ),
    )
    .orderBy(asc(submissions.createdAt))
    .limit(1);
  return dup?.reference ?? null;
}

/** Run rules + rating against the current facts. Pure apart from the reads. */
export async function evaluate(conn: Conn, s: Submission, opts: { sanctionsHit?: boolean } = {}) {
  const rows = await conn.select().from(extractions).where(eq(extractions.submissionId, s.id));
  const { facts, confidence } = effectiveFacts(rows);
  const request = requestOf(s);
  const table = await getCurrentRatingTable(conn);
  const sanctionsHit = opts.sanctionsHit ?? s.rules?.reasons.some((r) => r.code === "SANCTIONS_MATCH") ?? false;
  const rules: RulesResult = evaluateRules({
    facts,
    request,
    confidence,
    duplicateOf: await findDuplicate(conn, s),
    sanctionsHit,
  });
  const rating: RatingResult = rate(facts, request, table);
  return { facts, rules, rating, table };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export type NewSubmission = {
  idempotencyKey: string;
  /** The signed-in applicant. Omitted for seeded sample data. */
  createdBy?: { id: string; email: string };
  companyName: string;
  website: string;
  contactName: string;
  contactEmail: string;
  request: CoverageRequest;
  file: { filename: string; contentType: string; bytes: Buffer };
};

/** Idempotent: the same idempotency key always returns the same submission. */
export async function createSubmission(input: NewSubmission, conn?: Conn): Promise<{ id: string; created: boolean }> {
  const db = conn ?? (await getDb());
  const [existing] = await db
    .select({ id: submissions.id })
    .from(submissions)
    .where(eq(submissions.idempotencyKey, input.idempotencyKey));
  if (existing) return { id: existing.id, created: false };

  if (input.createdBy) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(submissions)
      .where(and(isNotNull(submissions.createdBy), gt(submissions.createdAt, new Date(Date.now() - 3_600_000))));
    if (n >= MAX_SUBMISSIONS_PER_HOUR) throw new RateLimitError("The demo has reached its hourly limit for new applications. Please try again later.");
  }

  return db.transaction(async (tx) => {
    const [{ n }] = rowsOf<{ n: string }>(await tx.execute(sql`select nextval('submission_reference_seq')::text as n`));
    const [s] = await tx
      .insert(submissions)
      .values({
        reference: `SUB-${n}`,
        idempotencyKey: input.idempotencyKey,
        createdBy: input.createdBy?.id,
        companyName: input.companyName,
        website: input.website,
        domain: normalizeDomain(input.website),
        contactName: input.contactName,
        contactEmail: input.contactEmail,
        coverages: input.request.coverages,
        limit: input.request.limit,
        retention: input.request.retention,
      })
      .onConflictDoNothing({ target: submissions.idempotencyKey })
      .returning();
    if (!s) {
      const [row] = await tx.select({ id: submissions.id }).from(submissions).where(eq(submissions.idempotencyKey, input.idempotencyKey));
      return { id: row.id, created: false };
    }
    await tx.insert(documents).values({
      submissionId: s.id,
      filename: input.file.filename,
      contentType: input.file.contentType,
      sizeBytes: input.file.bytes.length,
      content: input.file.bytes,
    });
    await audit(tx, {
      submissionId: s.id,
      actor: `applicant:${input.createdBy?.email ?? input.contactEmail}`,
      action: "submitted",
      to: "received",
      details: { coverages: input.request.coverages, limit: input.request.limit, retention: input.request.retention, document: input.file.filename },
    });
    await enqueue(tx, "process_submission", s.id);
    return { id: s.id, created: true };
  });
}

/**
 * The automated pipeline: extract → validate/enrich → rules → rating →
 * auto-quote, refer, or decline. Run by the job queue (see worker.ts), which
 * retries it if it throws. A submission already in `processing` is resumed:
 * that means an earlier worker died part-way.
 */
export async function processSubmission(id: string): Promise<void> {
  const db = await getDb();
  const s0 = await loadSubmission(db, id);
  if (s0.status === "received" || s0.status === "error") {
    await transition(db, id, s0.status, "processing", SYSTEM, { errorMessage: null });
  } else if (s0.status !== "processing") {
    return; // already decided
  }

  const [doc] = await db.select().from(documents).where(eq(documents.submissionId, id)).limit(1);
  if (!doc) throw new PermanentError("Submission has no document");

  const pages = doc.pages ?? (await pdfToPages(doc.content).catch((err) => {
    throw new PermanentError(`Could not open the PDF (it may be damaged): ${err instanceof Error ? err.message : err}`);
  }));
  if (!doc.pages) await db.update(documents).set({ pages }).where(eq(documents.id, doc.id));
  if (pages.join("").trim().length < 20) throw new PermanentError("Could not read any text from the PDF (is it a scan?)");

  const started = Date.now();
  const extraction = await extractFacts(pages);
  const screening = await screenCompany(s0.companyName);

  await db.transaction(async (tx) => {
    // If a slow worker and its replacement both get here, the row lock makes
    // the second wait, see the decision, and stop.
    const [locked] = await tx.select({ status: submissions.status }).from(submissions).where(eq(submissions.id, id)).for("update");
    if (locked?.status !== "processing") return;

    await tx.delete(extractions).where(eq(extractions.submissionId, id));
    await tx.insert(extractions).values(
      extraction.fields.map((f) => ({
        submissionId: id,
        field: f.key,
        aiValue: f.value,
        confidence: f.confidence,
        source: f.source,
        page: f.page,
      })),
    );
    await audit(tx, {
      submissionId: id,
      actor: AI,
      action: "extracted",
      details: {
        extractor: extraction.extractor,
        ms: Date.now() - started,
        fields: Object.fromEntries(extraction.fields.map((f) => [f.key, { value: f.value, confidence: f.confidence }])),
      },
    });
    await audit(tx, {
      submissionId: id,
      actor: SYSTEM,
      action: "screened",
      details: { provider: screening.provider, hit: screening.hit, attempts: screening.attempts },
    });

    const s = await loadSubmission(tx, id);
    const { facts, rules, rating } = await evaluate(tx, s, { sanctionsHit: screening.hit });
    await tx.update(submissions).set({ rules, rating, extractor: extraction.extractor }).where(eq(submissions.id, id));
    await audit(tx, {
      submissionId: id,
      actor: SYSTEM,
      action: "rules_evaluated",
      details: { decision: rules.decision, reasons: rules.reasons.map((r) => r.code), rating_version: rating.version, premium: rating.ok ? rating.total : null },
    });

    if (rules.decision === "auto_quote" && rating.ok) {
      await transition(tx, id, "processing", "quoted", SYSTEM, { decidedBy: SYSTEM, decidedAt: new Date() }, { reason: "straight-through" });
      await issueQuote(tx, { ...s, status: "quoted" }, facts, rating, SYSTEM);
    } else if (rules.decision === "decline") {
      await transition(tx, id, "processing", "declined", SYSTEM, { decidedBy: SYSTEM, decidedAt: new Date() }, { reasons: rules.reasons.map((r) => r.code) });
      await queueDeclineEmail(tx, s, rules);
    } else {
      await transition(tx, id, "processing", "needs_review", SYSTEM);
    }
  });
}

/** The queue has given up on this submission: show it as an error to retry. */
export async function markProcessingFailed(conn: Conn, id: string, message: string) {
  const s = await loadSubmission(conn, id);
  if (s.status === "received") await transition(conn, id, "received", "processing", SYSTEM);
  await transition(conn, id, "processing", "error", SYSTEM, { errorMessage: message }, { error: message });
}

/** Queue the pipeline again after a failure, recording who asked for it. */
export async function retrySubmission(id: string, by: string) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const s = await loadSubmission(tx, id);
    if (s.status !== "error") throw new ConflictError(`Submission is ${s.status}; nothing to retry.`);
    if (!(await enqueue(tx, "process_submission", id))) throw new ConflictError("A retry is already queued.");
    await audit(tx, { submissionId: id, actor: by, action: "retried" });
  });
}

/** Underwriter corrects or confirms an extracted value. */
export async function overrideFact(id: string, field: FactKey, raw: unknown, by: string) {
  const parsed = parseFactValue(field, raw);
  if (!parsed.success) throw new Error(`Invalid value for ${field}`);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const s = await loadSubmission(tx, id);
    if (s.status !== "needs_review") throw new ConflictError(`Submission is ${s.status}; edits are locked.`);
    const [row] = await tx
      .select()
      .from(extractions)
      .where(and(eq(extractions.submissionId, id), eq(extractions.field, field)));
    const before = row ? (row.isOverridden ? row.overrideValue : row.aiValue) : null;
    if (row) {
      await tx
        .update(extractions)
        .set({ overrideValue: parsed.data, isOverridden: true, overriddenBy: by, overriddenAt: new Date() })
        .where(eq(extractions.id, row.id));
    } else {
      await tx.insert(extractions).values({
        submissionId: id,
        field,
        aiValue: null,
        confidence: 0,
        overrideValue: parsed.data,
        isOverridden: true,
        overriddenBy: by,
        overriddenAt: new Date(),
      });
    }
    await audit(tx, {
      submissionId: id,
      actor: by,
      action: "field_overridden",
      details: { field, ai_value: row?.aiValue ?? null, before, after: parsed.data },
    });
    const { rules, rating } = await evaluate(tx, s);
    await tx.update(submissions).set({ rules, rating, updatedAt: new Date() }).where(eq(submissions.id, id));
  });
}

export async function approveSubmission(id: string, by: string, note?: string) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const s = await loadSubmission(tx, id);
    if (s.status !== "needs_review") throw new ConflictError(`Submission is already ${s.status}.`);
    const { facts, rules, rating } = await evaluate(tx, s);
    if (rules.decision === "decline") throw new ConflictError("Rules say decline; this submission cannot be approved.");
    if (!rating.ok) throw new ConflictError(`Cannot price: missing ${rating.missing.join(", ")}.`);
    const moved = await transition(
      tx,
      id,
      "needs_review",
      "quoted",
      by,
      { decidedBy: by, decidedAt: new Date(), rules, rating },
      { note: note || null, referrals_accepted: rules.reasons.map((r) => r.code) },
    );
    if (!moved) throw new ConflictError("Someone else already decided this submission.");
    await issueQuote(tx, s, facts, rating, by);
  });
}

export async function declineSubmission(id: string, by: string, reason: string) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const s = await loadSubmission(tx, id);
    const moved = await transition(tx, id, s.status, "declined", by, { decidedBy: by, decidedAt: new Date() }, { reason });
    if (!moved) throw new ConflictError("Someone else already decided this submission.");
    await queueDeclineEmail(tx, s, null, reason);
  });
}

// ---------------------------------------------------------------------------
// Quote issuance
// ---------------------------------------------------------------------------

const QUOTE_VALID_DAYS = 30;

async function issueQuote(
  tx: Tx,
  s: Submission,
  facts: ApplicationFacts,
  rating: Extract<RatingResult, { ok: true }>,
  by: string,
) {
  const [{ n }] = rowsOf<{ n: string }>(await tx.execute(sql`select nextval('quote_number_seq')::text as n`));
  const issuedAt = new Date();
  const validUntil = new Date(issuedAt.getTime() + QUOTE_VALID_DAYS * 86_400_000);
  const quoteNumber = `Q-${issuedAt.getFullYear()}-${n.padStart(4, "0")}`;
  const pdf = await renderQuotePdf({
    quoteNumber,
    reference: s.reference,
    issuedAt,
    validUntil,
    issuedBy: by === SYSTEM ? "automated underwriting" : by,
    companyName: s.companyName,
    contactName: s.contactName,
    facts,
    limit: s.limit,
    retention: s.retention,
    rating,
  });
  // UNIQUE(submission_id) makes a second quote for the same submission impossible.
  await tx.insert(quotes).values({
    submissionId: s.id,
    quoteNumber,
    premiumTotal: rating.total,
    ratingVersion: rating.version,
    rating,
    inputs: { facts, request: requestOf(s) },
    pdf,
    issuedBy: by,
    validUntil,
  });
  await audit(tx, {
    submissionId: s.id,
    actor: by,
    action: "quote_issued",
    details: { quote_number: quoteNumber, premium: rating.total, rating_version: rating.version },
  });
  await queueEmail(tx, {
    submissionId: s.id,
    to: s.contactEmail,
    subject: `Your quote ${quoteNumber}: ${formatUsd(rating.total)} per year`,
    body: [
      `Hi ${s.contactName.split(" ")[0]},`,
      ``,
      `Your quote for ${s.companyName} is ready.`,
      ``,
      `Annual premium: ${formatUsd(rating.total)}`,
      `Limit: ${formatUsd(s.limit)} · Retention: ${formatUsd(s.retention)}`,
      `Valid until: ${validUntil.toDateString()}`,
      ``,
      `View and download it here: ${appUrl()}/apply/${s.id}`,
      ``,
      `This is a demo from a portfolio project, not an offer of insurance.`,
    ].join("\n"),
  });
}

async function queueDeclineEmail(tx: Tx, s: Submission, rules: RulesResult | null, reason?: string) {
  const why = reason ?? rules?.reasons.filter((r) => r.severity === "decline").map((r) => r.message).join(" ");
  await queueEmail(tx, {
    submissionId: s.id,
    to: s.contactEmail,
    subject: `Update on your application (${s.reference})`,
    body: [
      `Hi ${s.contactName.split(" ")[0]},`,
      ``,
      `Thanks for applying. Unfortunately we can't offer coverage for ${s.companyName} under this program.`,
      why ? `\nReason: ${why}` : "",
      ``,
      `This is a demo from a portfolio project.`,
    ].join("\n"),
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export async function loadSubmission(conn: Conn, id: string): Promise<Submission> {
  const [s] = await conn.select().from(submissions).where(eq(submissions.id, id)).limit(1);
  if (!s) throw new Error(`Submission ${id} not found`);
  return s;
}

/** postgres-js returns an array; PGlite returns { rows }. */
function rowsOf<T>(r: unknown): T[] {
  return Array.isArray(r) ? (r as T[]) : ((r as { rows: T[] }).rows ?? []);
}

export function appUrl() {
  return (process.env.APP_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")).replace(/\/$/, "");
}
