import { migrateDatabase } from "@/db";
import { ensureSeeded } from "@/server/seed";

/**
 * Build-time database setup for deployed environments: apply migrations,
 * then seed the demo data if the database is empty. Runs once per deploy,
 * before `next build`, so serverless instances never race to do it.
 *
 * Run with `--conditions=react-server` so `server-only` imports resolve.
 */
async function main() {
  if (!process.env.DATABASE_URL) {
    console.log("[setup-db] DATABASE_URL not set; skipping (local dev uses embedded Postgres).");
    return;
  }
  console.log("[setup-db] applying migrations…");
  await migrateDatabase();
  console.log("[setup-db] seeding demo data if empty…");
  await ensureSeeded();
  console.log("[setup-db] done.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[setup-db] failed:", err);
    process.exit(1);
  });
