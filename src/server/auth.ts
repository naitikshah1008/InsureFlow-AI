import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { getDb, schema } from "@/db";
import { DEMO_USERS, can, type Permission, type Role, type User } from "@/domain/auth";

/**
 * Database-backed sessions. The browser holds a random token in an HttpOnly
 * cookie; the database holds only its hash, so a leaked table can't be used
 * to sign in, and signing out revokes the session immediately.
 */

const { users, sessions } = schema;
const COOKIE = "insureflow_session";
const SESSION_HOURS = 12;

export class AuthError extends Error {}

/** One-click demo accounts. Set DEMO_LOGIN=off to disable them. */
export const demoLoginEnabled = () => process.env.DEMO_LOGIN !== "off";
const isDemoEmail = (email: string) => Object.values(DEMO_USERS).some((u) => u.email === email);

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** The signed-in user, or null. The role is read from the database every time. */
export const getUser = cache(async (): Promise<User | null> => {
  await connection(); // sessions are only ever checked at request time
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const [user] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, sql`now()`)))
    .limit(1);
  if (!user || (!demoLoginEnabled() && isDemoEmail(user.email))) return null;
  return user;
});

/** For actions and queries: throws unless the user holds the permission. */
export async function authorize(permission: Permission): Promise<User> {
  const user = await getUser();
  if (!user) throw new AuthError("Your session has ended. Please sign in again.");
  if (!can(user, permission)) throw new AuthError("Your role doesn't allow this action.");
  return user;
}

/** For pages: sends anyone without the permission to the sign-in page. */
export async function requirePage(permission: Permission, path: string): Promise<User> {
  const user = await getUser();
  if (!user || !can(user, permission)) redirect(`/login?next=${encodeURIComponent(path)}`);
  return user;
}

export async function signInDemoUser(role: Role): Promise<void> {
  if (!demoLoginEnabled()) throw new AuthError("Demo sign-in is turned off.");
  const { name, email } = DEMO_USERS[role];
  const db = await getDb();
  const [user] = await db
    .insert(users)
    .values({ name, email, role })
    .onConflictDoUpdate({ target: users.email, set: { name, role } })
    .returning({ id: users.id });

  await endSession();
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3_600_000);
  await db.insert(sessions).values({ tokenHash: hash(token), userId: user.id, expiresAt });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return;
  const db = await getDb();
  await db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
  jar.delete(COOKIE);
}
