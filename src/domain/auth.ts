/**
 * Who may do what. Pure and shared: the server enforces it on every read and
 * write, and the UI uses the same table to decide what to show.
 */

export const ROLES = ["applicant", "underwriter", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  applicant: "Applicant",
  underwriter: "Underwriter",
  admin: "Admin",
};

/**
 * submit: apply for coverage and see your own applications
 * review: see every submission, correct facts, approve, decline, retry
 * reset:  wipe and re-seed the demo data
 */
export type Permission = "submit" | "review" | "reset";

const PERMISSIONS: Record<Role, readonly Permission[]> = {
  applicant: ["submit"],
  underwriter: ["review"],
  // No "submit": nobody should be able to approve their own application.
  admin: ["review", "reset"],
};

export type User = { id: string; email: string; name: string; role: Role };

export function can(user: Pick<User, "role"> | null | undefined, permission: Permission): boolean {
  return user != null && PERMISSIONS[user.role].includes(permission);
}

/** Reviewers see every submission; applicants only the ones they created. */
export function canViewSubmission(user: Pick<User, "id" | "role"> | null | undefined, submission: { createdBy: string | null }): boolean {
  if (!user) return false;
  return can(user, "review") || (can(user, "submit") && submission.createdBy === user.id);
}

export function homeFor(role: Role): string {
  return role === "applicant" ? "/apply" : "/underwriting";
}

/** Only our own pages are valid post-login destinations (no open redirects). */
export function safeNext(next: unknown): string | null {
  return typeof next === "string" && /^\/(jobs|(underwriting|apply)(\/[0-9a-f-]{36})?)$/i.test(next) ? next : null;
}

/** Can this role open the page at `path`? Ownership is still checked on load. */
export function canOpen(role: Role, path: string): boolean {
  if (path.startsWith("/underwriting") || path === "/jobs") return can({ role }, "review");
  if (path === "/apply") return can({ role }, "submit");
  return path.startsWith("/apply/");
}

/** One-click accounts for people trying the demo. */
export const DEMO_USERS: Record<Role, { name: string; email: string; blurb: string }> = {
  applicant: { name: "Sam Rivera", email: "sam@demo.insureflow.test", blurb: "Submit an application and follow its status." },
  underwriter: { name: "Avery Morgan", email: "avery@demo.insureflow.test", blurb: "Review referred submissions, then approve or decline." },
  admin: { name: "Jordan Lee", email: "jordan@demo.insureflow.test", blurb: "Everything an underwriter can do, plus reset the demo data." },
};
