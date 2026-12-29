import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Role } from "@/domain/auth";
import type { Coverage, ExtractedField, FactKey } from "@/domain/application";
import type { JobKind, JobStatus } from "@/domain/jobs";
import type { RatingResult, RatingTable } from "@/domain/rating";
import type { RulesResult } from "@/domain/rules";
import type { Status } from "@/domain/workflow";

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").$type<Role>().notNull(),
  createdAt: createdAt(),
});

/** Signed-in browsers. Only a hash of the cookie token is stored. */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)],
);

export const submissions = pgTable(
  "submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Human-friendly reference, e.g. SUB-1004. */
    reference: text("reference").notNull().unique(),
    /** Client-generated key so a double-submitted form creates one submission. */
    idempotencyKey: text("idempotency_key").notNull().unique(),
    /** The applicant who submitted it. Null for seeded sample data. */
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    companyName: text("company_name").notNull(),
    website: text("website").notNull(),
    /** Normalized domain used for duplicate detection. */
    domain: text("domain").notNull(),
    contactName: text("contact_name").notNull(),
    contactEmail: text("contact_email").notNull(),
    coverages: jsonb("coverages").$type<Coverage[]>().notNull(),
    limit: integer("limit").notNull(),
    retention: integer("retention").notNull(),
    status: text("status").$type<Status>().notNull().default("received"),
    /** Latest rules-engine output. */
    rules: jsonb("rules").$type<RulesResult>(),
    /** Latest indicative rating (before a quote is issued). */
    rating: jsonb("rating").$type<RatingResult>(),
    extractor: text("extractor"),
    errorMessage: text("error_message"),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("submissions_status_idx").on(t.status), index("submissions_domain_idx").on(t.domain), index("submissions_created_by_idx").on(t.createdBy)],
);

export const documents = pgTable("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => submissions.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  /** Stored in Postgres for the prototype; S3 in production. */
  content: bytea("content").notNull(),
  pages: jsonb("pages").$type<string[]>(),
  createdAt: createdAt(),
}, (t) => [index("documents_submission_idx").on(t.submissionId)]);

/** One row per extracted fact: what the AI said, and what a human changed it to. */
export const extractions = pgTable(
  "extractions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    field: text("field").$type<FactKey>().notNull(),
    aiValue: jsonb("ai_value").$type<ExtractedField["value"]>(),
    confidence: real("confidence").notNull(),
    source: text("source"),
    page: integer("page"),
    overrideValue: jsonb("override_value").$type<ExtractedField["value"]>(),
    isOverridden: boolean("is_overridden").notNull().default(false),
    overriddenBy: text("overridden_by"),
    overriddenAt: timestamp("overridden_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("extractions_submission_field_idx").on(t.submissionId, t.field)],
);

export const ratingTables = pgTable("rating_tables", {
  version: text("version").primaryKey(),
  effectiveDate: text("effective_date").notNull(),
  isCurrent: boolean("is_current").notNull().default(false),
  table: jsonb("table").$type<RatingTable>().notNull(),
  createdAt: createdAt(),
});

export const quotes = pgTable("quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Unique: one quote per submission, enforced by the database. */
  submissionId: uuid("submission_id")
    .notNull()
    .unique()
    .references(() => submissions.id, { onDelete: "cascade" }),
  quoteNumber: text("quote_number").notNull().unique(),
  premiumTotal: integer("premium_total").notNull(),
  ratingVersion: text("rating_version")
    .notNull()
    .references(() => ratingTables.version),
  rating: jsonb("rating").$type<Extract<RatingResult, { ok: true }>>().notNull(),
  /** Snapshot of every input used, so the quote can be reproduced. */
  inputs: jsonb("inputs").$type<Record<string, unknown>>().notNull(),
  pdf: bytea("pdf").notNull(),
  issuedBy: text("issued_by").notNull(),
  validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
}, (t) => [index("quotes_rating_version_idx").on(t.ratingVersion)]);

/** Append-only audit trail. Rows are never updated or deleted. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: serial("id").primaryKey(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    fromStatus: text("from_status").$type<Status>(),
    toStatus: text("to_status").$type<Status>(),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("audit_submission_idx").on(t.submissionId, t.createdAt)],
);

/** Transactional outbox: emails are written with the state change, then delivered. */
export const emailOutbox = pgTable("email_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => submissions.id, { onDelete: "cascade" }),
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  /** queued → sent (Resend) | logged (no API key, dev mode) | failed */
  status: text("status").$type<"queued" | "sent" | "logged" | "failed">().notNull().default("queued"),
  providerId: text("provider_id"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  createdAt: createdAt(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, (t) => [index("email_outbox_submission_idx").on(t.submissionId, t.status)]);

/**
 * Durable work queue. A job is inserted in the same transaction as the change
 * that needs it, so neither can exist without the other.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<JobKind>().notNull(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    /** Not before this time; pushed into the future for a retry. */
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set by each claim. A worker may only finish a job whose token it still holds. */
    lockToken: uuid("lock_token"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("jobs_submission_kind_idx").on(t.submissionId, t.kind), index("jobs_status_run_at_idx").on(t.status, t.runAt)],
);

export const submissionRefSeq = pgSequence("submission_reference_seq", { startWith: 1001 });
export const quoteNumberSeq = pgSequence("quote_number_seq", { startWith: 1 });
