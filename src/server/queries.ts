import "server-only";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb, schema } from "@/db";
import type { Status } from "@/domain/workflow";
import { ensureSeeded } from "./seed";
import { effectiveFacts, getCurrentRatingTable, requestOf } from "./workflow";

const { submissions, documents, extractions, quotes, auditEvents, emailOutbox } = schema;

export async function listSubmissions(filter: Status | "all") {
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

export async function getQueueStats() {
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

export async function getSubmissionDetail(id: string) {
  await connection(); // always read fresh data at request time
  await ensureSeeded();
  const db = await getDb();
  const [submission] = await db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
  if (!submission) return null;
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
  const db = await getDb();
  const [doc] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
  return doc ?? null;
}

export async function getQuoteFile(id: string) {
  await connection(); // always read fresh data at request time
  const db = await getDb();
  const [q] = await db.select({ pdf: quotes.pdf, quoteNumber: quotes.quoteNumber }).from(quotes).where(eq(quotes.id, id)).limit(1);
  return q ?? null;
}
