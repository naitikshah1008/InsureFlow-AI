import "server-only";
import { gt, sql } from "drizzle-orm";
import { CURRENT_RATING_VERSION, SEED_RATING_TABLES } from "@/domain/rating";
import { getDb, schema } from "@/db";
import { renderPacketPdf } from "@/lib/pdf";
import { SAMPLES } from "@/lib/samples";
import { runJobs } from "./worker";
import { ConflictError, createSubmission } from "./workflow";

const globalForSeed = globalThis as unknown as { __insureflowSeed?: Promise<void> };

/**
 * Seed rating tables and demo submissions on first run. Safe if two
 * instances race: inserts are idempotent and each job is claimed by one worker.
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

/** Marks a submission as one of the demo samples. */
export const seedKey = (slug: string) => `seed-${slug}`;

const RESET_COOLDOWN_MS = 60_000;

export async function resetDemo() {
  const db = await getDb();
  // Re-seeding runs the AI on every sample, so don't allow it back to back.
  const [recent] = await db
    .select({ v: schema.ratingTables.version })
    .from(schema.ratingTables)
    .where(gt(schema.ratingTables.createdAt, new Date(Date.now() - RESET_COOLDOWN_MS)))
    .limit(1);
  if (recent) throw new ConflictError("The demo was reset less than a minute ago. Please wait and try again.");
  await seed({ wipe: true });
}

/**
 * Everything is written in one transaction, so a failure part-way leaves the
 * previous data (or an empty database that will be seeded again), never half.
 */
async function seed({ wipe = false } = {}) {
  const db = await getDb();
  const samples = SAMPLES.filter((s) => s.seed);
  // Slow, so done before the transaction takes any locks.
  const pdfs = await Promise.all(samples.map((s) => renderPacketPdf(s.form.companyName, s.pages)));

  const ids = await db.transaction(async (tx) => {
    if (wipe) {
      await tx.execute(sql`truncate table submissions, rating_tables restart identity cascade`);
      await tx.execute(sql`alter sequence submission_reference_seq restart with 1001`);
      await tx.execute(sql`alter sequence quote_number_seq restart with 1`);
    }
    await tx
      .insert(schema.ratingTables)
      .values(
        SEED_RATING_TABLES.map((t) => ({
          version: t.version,
          effectiveDate: t.effective_date,
          isCurrent: t.version === CURRENT_RATING_VERSION,
          table: t,
        })),
      )
      .onConflictDoNothing();
    // In order, so references are SUB-1001…1005.
    const created: string[] = [];
    for (const [i, sample] of samples.entries()) {
      const { form, slug } = sample;
      const { id } = await createSubmission(
        {
          idempotencyKey: seedKey(slug),
          companyName: form.companyName,
          website: form.website,
          contactName: form.contactName,
          contactEmail: form.contactEmail,
          request: { coverages: form.coverages, limit: form.limit, retention: form.retention },
          file: { filename: `${slug}-submission.pdf`, contentType: "application/pdf", bytes: pdfs[i] },
        },
        tx,
      );
      created.push(id);
    }
    return created;
  });

  // Extraction is the slow part and each run is independent, so in parallel.
  await Promise.all(ids.map((submissionId) => runJobs({ submissionId })));
}
