# InsureFlow

**AI reads the documents. Versioned rules decide. Underwriters approve.**

InsureFlow automates the path from a startup's insurance application to a quote, for Technology E&O and Cyber coverage. Clean submissions are quoted with no human touch. Risky ones land in an underwriter's queue with the evidence and the reasons already laid out.

**Live demo:** https://insureflow-ai-liard.vercel.app (open the [underwriting queue](https://insureflow-ai-liard.vercel.app/underwriting) or [submit an application](https://insureflow-ai-liard.vercel.app/apply))

> Portfolio project. Companies, rates and the carrier are fictional; nothing here is an offer of insurance. Sign-in is one click, with shared demo accounts, so please use only made-up data.

## The workflow

```mermaid
flowchart LR
  A[Applicant submits<br/>form + PDF] --> B[AI extraction<br/>facts + citations]
  B --> C[Validate & screen<br/>citations, sanctions, duplicates]
  C --> D[Rules + rating<br/>deterministic, versioned]
  D -->|clean| Q[Quote issued<br/>PDF + email]
  D -->|referred| U[Underwriter review]
  D -->|out of appetite| X[Declined + email]
  U -->|approve| Q
  U -->|decline| X
```

| Step | Who decides | What happens |
|---|---|---|
| Submit | Applicant | Form and PDF upload. A client-generated idempotency key means a double-submit creates one submission. |
| Extract | **AI (suggests only)** | The LLM returns each fact with a confidence score and a verbatim quote. Every quote is checked against the document; a missing quote, or one that can't be found, caps confidence at 50%, which sends any fact needed for the decision to human review. |
| Screen | Code | A simulated sanctions-screening API (with timeouts, bounded retries and backoff) and a duplicate check on the company domain. |
| Rules | Code | Pure eligibility rules: **auto-quote**, **refer** or **decline**, always with human-readable reasons. |
| Rate | Code | A pure rating engine with banded revenue exposure and multiplicative factors. Every quote stores the rating-plan version it used. |
| Review | **Underwriter** | Document and extracted facts side by side. Clicking a fact highlights its source; editing a fact re-rates instantly in the browser, using the same code the server runs. |
| Quote | Code | Approval issues a quote PDF and queues an email in the same transaction (transactional outbox), so a quote is issued and emailed exactly once. |

## Sign-in and roles

`/login` has three one-click demo accounts. Switch between them from the menu at the top right to follow one application from both sides.

| Role | Can do |
|---|---|
| **Applicant** | Submit applications; see only the ones they submitted, and their files |
| **Underwriter** | See every submission; correct facts, approve, decline, retry |
| **Admin** | Everything an underwriter can, plus **Reset demo**. Can't submit, so nobody approves their own application |

Only the sign-in step is simplified. Permissions live in one table (`src/domain/auth.ts`) and are enforced on the server in every action, query and file download; hiding a button is just presentation. Sessions are stored in Postgres (only a hash of the token), expire after 12 hours, and are revoked on sign-out. In production I'd replace the demo accounts with the company's single sign-on.

Because the accounts are public, new applications are capped at 30 an hour and the demo can be reset at most once a minute. Everyone using the demo shares the same accounts, so two people signed in as the applicant see each other's test applications.

## Background jobs

Reading a document and sending an email are slow and can fail, so they run from a job queue in Postgres (`src/server/queue.ts`, `src/server/worker.ts`). `/jobs` shows what is waiting, running and failed.

- **Nothing is lost.** The job is inserted in the same transaction as the application (or the quote email), so neither can exist without the other.
- **Temporary failures are retried** after 5 and then 30 seconds, up to 3 attempts. The applicant keeps seeing "under review" meanwhile. Failures a retry can't fix, like a damaged PDF, stop at once.
- **A crash is recovered.** A worker holds a job for at most 3 minutes. If the server dies, the job is picked up again; a job that keeps killing its worker is stopped after 3 attempts.
- **A job may run twice but only counts once.** Workers claim jobs with `FOR UPDATE SKIP LOCKED`, each claim gets a new token, and the final write locks the submission and checks it is still undecided.
- **People handle the rest.** Failed jobs can be retried from `/jobs` or the review screen, and every failure and retry is in the audit log.

There is no always-on worker, because the app is serverless. Jobs are started by the request that queued them, by anyone viewing a page, and by a scheduled call to `/api/jobs/run`. The bundled Vercel cron runs daily and needs `CRON_SECRET`; so if a server dies while nobody is on the site, recovery waits for the next visit or that run. At higher volume I'd move to a dedicated worker with a managed queue such as SQS.

## Architecture

One Next.js app (TypeScript, App Router) with four outside services:

```
src/
  domain/        pure TypeScript: schemas, rules, rating, state machine (no I/O, fully unit-tested)
  server/        workflow commands, extraction, screening, email outbox, queries
  db/            Drizzle schema + driver selection (Postgres or embedded PGlite)
  app/           pages, server actions, PDF routes
  lib/           PDF rendering, formatting, sample submission packets
drizzle/         SQL migrations (applied on first run locally; at build time on Vercel)
scripts/         build-time database setup, sample PDF generation
```

| Concern | Choice |
|---|---|
| UI | Next.js 16, React 19, Tailwind CSS 4 |
| Database | Postgres via Drizzle ORM. Locally, embedded PGlite so `npm run dev` needs no setup |
| AI | Vercel AI SDK with Zod structured output (OpenAI by default; provider is swappable) |
| Email | Resend, behind an outbox table |
| PDFs | `unpdf` to read submissions, `pdf-lib` to render quotes |

### Data model

| Table | Purpose |
|---|---|
| `users`, `sessions` | Accounts with a role, and signed-in browsers |
| `submissions` | Applicant, requested coverage, status, latest rules and indicative rating |
| `documents` | Uploaded PDFs and their extracted page text |
| `extractions` | One row per fact: AI value, confidence, source quote, page, and any underwriter override |
| `rating_tables` | Versioned rating plans (`v1.1`, `v1.2`) |
| `quotes` | Premium, itemized breakdown, rating version, input snapshot, PDF. `UNIQUE(submission_id)` |
| `audit_events` | Append-only log of every action, by system, AI, applicant or underwriter |
| `jobs` | Background work: status, attempts, next run time, lease and last error |
| `email_outbox` | Emails written in the same transaction as the decision, delivered after commit |

## Design decisions

- **The AI never makes a decision.** It extracts and cites. Eligibility and price come from deterministic code, so every outcome is explainable and reproducible.
- **Citations are verified, not trusted.** If a fact needed for the decision has no quote, or its quote isn't in the document, it's routed to a human. This proves the evidence exists, not that the model interpreted it correctly.
- **Model confidence isn't trusted on its own.** It varies from run to run, so numbers that drive price (revenue, headcount, funding, claims) are capped below the review threshold whenever their source is hedged ("roughly 25–30 people"). Routing is the same on every run.
- **Status changes are compare-and-set.** `UPDATE … WHERE status = :expected` means two underwriters (or a retried job) can't both approve, and the database's unique constraint on `quotes.submission_id` backs that up.
- **Rating is reproducible.** Quotes store the rating-plan version and a snapshot of every input. Old quotes can be re-derived after rates change.
- **The same rules run in the browser and on the server.** The domain layer has no I/O, so the review screen previews the effect of an edit instantly, and the server recomputes authoritatively on save.
- **Side effects happen after commit.** Emails go through an outbox, so a rolled-back approval never sends a quote.

## Run it locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. On first load the app creates an embedded database under `.data/` and processes five sample submissions. **Reset demo** in the header (Admin only) restores that state.

Optional configuration lives in `.env.local` (see `.env.example`):

| Variable | Without it |
|---|---|
| `OPENAI_API_KEY` | A deterministic heuristic extractor runs instead of the LLM |
| `DATABASE_URL` | Embedded PGlite is used |
| `RESEND_API_KEY` | Emails are recorded in the outbox as `logged` instead of sent |
| `CRON_SECRET` | The scheduled `/api/jobs/run` endpoint is off; jobs still run on submit and on page views |
| `DEMO_LOGIN` | Demo accounts are on. Set it to `off` to disable them |

## Demo script (about 2 minutes)

1. **Queue** (`/underwriting`, as Underwriter): two submissions were auto-quoted and one declined with no human touch. Two were referred, each with its reasons.
2. **Carebridge Health AI**: referred for low-confidence headcount, PHI without SOC 2, and a prior claim. Click *Employees* to see the source sentence highlighted. Press `E` and correct the value: the low-confidence referral disappears. Start typing a new revenue and watch the premium re-rate before you save.
3. Press `A`, add a note, press `Enter`: the quote PDF is issued, the email is queued, and the audit log shows who accepted which referrals.
4. Switch role to **Applicant** (`/apply`): choose *Use* on Northpine Payments and submit. It's quoted straight-through in seconds.

Keyboard: `J`/`K` move, `Enter` open, `E` edit, `A` approve, `D` decline, `Esc` cancel.

## Deployment

The live demo runs on Vercel with Supabase Postgres.

- `npm run build` runs `scripts/setup-db.ts` first: it applies migrations and seeds the demo data once per deploy, so concurrent serverless instances never race to migrate.
- The app connects through Supabase's transaction pooler (port 6543) with prepared statements off, which suits short-lived serverless connections.
- Row-level security is enabled on every table with no policies, so Supabase's public Data API can't read them. The app connects as the database owner.
- Jobs start in `after()`, once the applicant has already been redirected to their status page. The queue, not `after()`, is what guarantees they finish.
- Each submission sends at most 20 pages (60,000 characters) to the model, which bounds the cost of a large upload.

Environment variables: `DATABASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `APP_URL`. `RESEND_API_KEY` is optional; without it, emails are recorded in the outbox instead of sent.

## Tests

```bash
npm test         # rules, rating, state machine, extraction, citations, confidence caps, permissions, job queue
npm run typecheck
npm run lint
```

## Next steps

- Bind and issue: a policy number, declarations page and a self-serve certificate of insurance (COI) in the applicant portal
- An extraction eval set with per-field accuracy tracked over time
- Single sign-on in place of the demo accounts; S3 for documents
- A dedicated worker and managed queue (SQS) once volume outgrows the Postgres queue
