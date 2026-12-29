CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"submission_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lock_token" uuid,
	"lease_until" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_submission_kind_idx" ON "jobs" USING btree ("submission_id","kind");--> statement-breakpoint
CREATE INDEX "jobs_status_run_at_idx" ON "jobs" USING btree ("status","run_at");--> statement-breakpoint
-- Same as 0001: keep the new table out of Supabase's public Data API.
ALTER TABLE "jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Adopt anything submitted before the queue existed and still unfinished. The
-- delay lets a request that is processing one right now finish first.
INSERT INTO "jobs" ("kind", "submission_id", "run_at")
SELECT 'process_submission', "id", now() + interval '5 minutes' FROM "submissions" WHERE "status" IN ('received', 'processing');
