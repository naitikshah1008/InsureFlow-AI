import { mkdir } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as schema from "./schema";

/**
 * One database API, two drivers:
 *  - DATABASE_URL set  → real Postgres (Neon, Supabase, PlanetScale, RDS…)
 *  - otherwise         → embedded Postgres (PGlite) under .data/, zero setup
 *
 * Locally, migrations run automatically on first use, so a fresh clone just
 * works. On Vercel they run once at build time (scripts/setup-db.ts) instead,
 * so concurrent serverless instances never race to migrate.
 */
export type Db = PgliteDatabase<typeof schema>;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const client = postgres(url, { max: 5, prepare: false, onnotice: () => {} });
    const db = drizzlePostgres(client, { schema });
    if (!process.env.VERCEL) await migratePostgres(db, { migrationsFolder: MIGRATIONS });
    return db as unknown as Db;
  }
  if (process.env.VERCEL) {
    throw new Error("DATABASE_URL must be set in deployed environments.");
  }
  const dir = path.join(process.cwd(), ".data", "pglite");
  await mkdir(dir, { recursive: true });
  const client = new PGlite(dir);
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: MIGRATIONS });
  return db;
}

const globalForDb = globalThis as unknown as { __insureflowDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  if (!globalForDb.__insureflowDb) {
    globalForDb.__insureflowDb = connect().catch((err) => {
      globalForDb.__insureflowDb = undefined;
      throw err;
    });
  }
  return globalForDb.__insureflowDb;
}

/** Apply pending migrations to DATABASE_URL. Used by the build-time setup script. */
export async function migrateDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    await migratePostgres(drizzlePostgres(client), { migrationsFolder: MIGRATIONS });
  } finally {
    await client.end();
  }
}

export { schema };
