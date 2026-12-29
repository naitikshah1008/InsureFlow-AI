"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ROLES, canOpen, homeFor, safeNext, type Role } from "@/domain/auth";
import { endSession, signInDemoUser } from "@/server/auth";

/** One-click sign-in. Also used to switch roles: it replaces the old session. */
export async function signInAsAction(role: Role, next?: string | null) {
  if (!ROLES.includes(role)) redirect("/login");
  await signInDemoUser(role);
  revalidatePath("/", "layout");
  const target = safeNext(next);
  redirect(target && canOpen(role, target) ? target : homeFor(role));
}

export async function signOutAction() {
  await endSession();
  revalidatePath("/", "layout");
  redirect("/login");
}
