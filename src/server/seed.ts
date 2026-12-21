import "server-only";
import { sql } from "drizzle-orm";
import { CURRENT_RATING_VERSION, SEED_RATING_TABLES } from "@/domain/rating";
import { getDb, schema } from "@/db";
import { renderPacketPdf } from "@/lib/pdf";
import { SAMPLES } from "@/lib/samples";
import { createSubmission, processSubmission } from "./workflow";

const globalForSeed = globalThis as unknown as { __insureflowSeed?: Promise<void> };

/**
 * Seed rating tables and demo submissions on first run. Safe if two
 * instances race: inserts are idempotent and processing is compare-and-set.
 */
export function ensureSeeded(): Promise<void> {
  globalForSeed.__insureflowSeed ??= (async () => {
    const db = await getDb();
    const existing = await db.select({ v: schema.ratingTables.version }).from(schema.ratingTables).limit(1);
    if (existing.length === 0) await seed();
  })().catch((err) => {
    globalForSeed.__insureflowSeed = undefined;
    throw err;
  });
  return globalForSeed.__insureflowSeed;
}

export async function resetDemo() {
  const db = await getDb();
  await db.execute(sql`truncate table submissions, rating_tables restart identity cascade`);
  await db.execute(sql`alter sequence submission_reference_seq restart with 1001`);
  await db.execute(sql`alter sequence quote_number_seq restart with 1`);
  await seed();
}

async function seed() {
  const db = await getDb();
  await db.insert(schema.ratingTables).values(
    SEED_RATING_TABLES.map((t) => ({
      version: t.version,
      effectiveDate: t.effective_date,
      isCurrent: t.version === CURRENT_RATING_VERSION,
      table: t,
    })),
  ).onConflictDoNothing();
  // Create in order (so references are SUB-1001…1005), then process in
  // parallel: extraction is the slow part, and each run is independent.
  const ids: string[] = [];
  for (const sample of SAMPLES.filter((s) => s.seed)) {
    const bytes = await renderPacketPdf(sample.form.companyName, sample.pages);
    const { id } = await createSubmission({
      idempotencyKey: `seed-${sample.slug}`,
      companyName: sample.form.companyName,
      website: sample.form.website,
      contactName: sample.form.contactName,
      contactEmail: sample.form.contactEmail,
      request: { coverages: sample.form.coverages, limit: sample.form.limit, retention: sample.form.retention },
      file: { filename: `${sample.slug}-submission.pdf`, contentType: "application/pdf", bytes },
    });
    ids.push(id);
  }
  await Promise.all(ids.map((id) => processSubmission(id)));
}
