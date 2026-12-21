CREATE INDEX "documents_submission_idx" ON "documents" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "email_outbox_submission_idx" ON "email_outbox" USING btree ("submission_id","status");--> statement-breakpoint
CREATE INDEX "quotes_rating_version_idx" ON "quotes" USING btree ("rating_version");