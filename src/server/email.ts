import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { Resend } from "resend";
import { getDb, schema, type Db } from "@/db";

/**
 * Transactional outbox. Emails are inserted in the same transaction as the
 * state change that caused them, then delivered after commit. If delivery
 * fails, the row stays queued and can be retried; we never email about a
 * quote that was rolled back.
 */

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const { emailOutbox } = schema;

export async function queueEmail(tx: Tx, e: { submissionId: string; to: string; subject: string; body: string }) {
  await tx.insert(emailOutbox).values(e);
}

export async function deliverEmails(submissionId: string) {
  const db = await getDb();
  const pending = await db
    .select()
    .from(emailOutbox)
    .where(and(eq(emailOutbox.submissionId, submissionId), inArray(emailOutbox.status, ["queued", "failed"])));

  const key = process.env.RESEND_API_KEY;
  const resend = key ? new Resend(key) : null;

  for (const e of pending) {
    if (e.attempts >= 3) continue;
    if (!resend) {
      // Dev mode: no provider configured; the message is shown in the app's outbox.
      await db.update(emailOutbox).set({ status: "logged", sentAt: new Date(), attempts: e.attempts + 1 }).where(eq(emailOutbox.id, e.id));
      continue;
    }
    const { data, error } = await resend.emails.send(
      {
        from: process.env.EMAIL_FROM ?? "InsureFlow <onboarding@resend.dev>",
        to: e.to,
        subject: e.subject,
        text: e.body,
      },
      { idempotencyKey: `outbox-${e.id}` },
    );
    await db
      .update(emailOutbox)
      .set(
        error
          ? { status: "failed", attempts: e.attempts + 1, lastError: error.message }
          : { status: "sent", providerId: data?.id ?? null, sentAt: new Date(), attempts: e.attempts + 1, lastError: null },
      )
      .where(eq(emailOutbox.id, e.id));
  }
}
