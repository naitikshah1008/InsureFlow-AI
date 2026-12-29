import "server-only";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb, schema } from "@/db";
import type { Status } from "@/domain/workflow";
import { canViewSubmission } from "@/domain/auth";
import { authorize, getUser } from "./auth";
import { ensureSeeded } from "./seed";
import { effectiveFacts, getCurrentRatingTable, requestOf } from "./workflow";

const { submissions, documents, extractions, quotes, auditEvents, emailOutbox } = schema;

/**
 * Every read checks the signed-in user here, next to the data, so a page or
 * route that forgets to check still can't leak another company's submission.
 */

export async function listSubmissions(filter: Status | "all") {
  await authorize("review");
  await connection(); // always read fresh data at request time
  await ensureSeeded();
  const db = await getDb();
  const rows = await db
    .select({
      submission: submissions,
      quote: { premiumTotal: quotes.premiumTotal, quoteNumber: quotes.quoteNumber },
    })
    .from(submissions)
    .leftJoin(quotes, eq(quotes.submissionId, submissions.id))
    .where(filter === "all" ? undefined : eq(submissions.status, filter))
    .orderBy(desc(submissions.createdAt));
  const ids = rows.map((r) => r.submission.id);
  const factRows = ids.length ? await db.select().from(extractions).where(inArray(extractions.submissionId, ids)) : [];
  return rows.map((r) => ({
    ...r,
    facts: effectiveFacts(factRows.filter((f) => f.submissionId === r.submission.id)).facts,
  }));
}

export type QueueRow = Awaited<ReturnType<typeof listSubmissions>>[number];

/** The signed-in applicant's own submissions, newest first. */
export async function listMySubmissions() {
  const user = await authorize("submit");
  const db = await getDb();
  return db
    .select({ id: submissions.id, reference: submissions.reference, companyName: submissions.companyName, status: submissions.status })
    .from(submissions)
    .where(eq(submissions.createdBy, user.id))
    .orderBy(desc(submissions.createdAt))
    .limit(10);
}

export async function getQueueStats() {
  await authorize("review");
  await connection(); // always read fresh data at request time
  await ensureSeeded();
  const db = await getDb();
  const rows = await db
    .select({ status: submissions.status, decidedBy: submissions.decidedBy, n: sql<number>`count(*)::int` })
    .from(submissions)
    .groupBy(submissions.status, submissions.decidedBy);
  const count = (pred: (r: (typeof rows)[number]) => boolean) => rows.filter(pred).reduce((a, r) => a + Number(r.n), 0);
  const total = count(() => true);
  // Share of processed submissions decided end-to-end with no human touch.
  const processed = count((r) => r.status !== "received" && r.status !== "processing");
  const straightThrough = count((r) => (r.status === "quoted" || r.status === "declined") && r.decidedBy === "system");
  return {
    total,
    needsReview: count((r) => r.status === "needs_review"),
    quoted: count((r) => r.status === "quoted"),
    declined: count((r) => r.status === "declined"),
    inFlight: count((r) => r.status === "received" || r.status === "processing" || r.status === "error"),
    straightThroughRate: processed ? straightThrough / processed : 0,
  };
}

/** Null when it doesn't exist or this user may not see it: callers can't tell which. */
export async function getSubmissionDetail(id: string) {
  const user = await getUser();
  await connection(); // always read fresh data at request time
  await ensureSeeded();
  const db = await getDb();
  const [submission] = await db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
  if (!submission || !canViewSubmission(user, submission)) return null;
  const [docs, facts, [quote], events, emails, ratingTable] = await Promise.all([
    db
      .select({ id: documents.id, filename: documents.filename, sizeBytes: documents.sizeBytes, pages: documents.pages })
      .from(documents)
      .where(eq(documents.submissionId, id)),
    db.select().from(extractions).where(eq(extractions.submissionId, id)),
    db
      .select({
        id: quotes.id,
        quoteNumber: quotes.quoteNumber,
        premiumTotal: quotes.premiumTotal,
        ratingVersion: quotes.ratingVersion,
        rating: quotes.rating,
        issuedBy: quotes.issuedBy,
        validUntil: quotes.validUntil,
        createdAt: quotes.createdAt,
      })
      .from(quotes)
      .where(eq(quotes.submissionId, id)),
    db.select().from(auditEvents).where(eq(auditEvents.submissionId, id)).orderBy(asc(auditEvents.id)),
    db.select().from(emailOutbox).where(eq(emailOutbox.submissionId, id)).orderBy(asc(emailOutbox.createdAt)),
    getCurrentRatingTable(db),
  ]);
  return {
    submission,
    request: requestOf(submission),
    document: docs[0] ?? null,
    facts,
    effective: effectiveFacts(facts),
    quote: quote ?? null,
    events,
    emails,
    ratingTable,
  };
}

export type SubmissionDetail = NonNullable<Awaited<ReturnType<typeof getSubmissionDetail>>>;

export async function getDocumentFile(id: string) {
  await connection(); // always read fresh data at request time
  const user = await getUser();
  const db = await getDb();
  const [row] = await db
    .select({ doc: documents, createdBy: submissions.createdBy })
    .from(documents)
    .innerJoin(submissions, eq(submissions.id, documents.submissionId))
    .where(eq(documents.id, id))
    .limit(1);
  return row && canViewSubmission(user, row) ? row.doc : null;
}

export async function getQuoteFile(id: string) {
  await connection(); // always read fresh data at request time
  const user = await getUser();
  const db = await getDb();
  const [q] = await db
    .select({ pdf: quotes.pdf, quoteNumber: quotes.quoteNumber, createdBy: submissions.createdBy })
    .from(quotes)
    .innerJoin(submissions, eq(submissions.id, quotes.submissionId))
    .where(eq(quotes.id, id))
    .limit(1);
  return q && canViewSubmission(user, q) ? q : null;
}
