"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { coverageRequestSchema, FACT_KEYS, type FactKey } from "@/domain/application";
import { InvalidTransitionError } from "@/domain/workflow";
import { resetDemo } from "@/server/seed";
import {
  ConflictError,
  approveSubmission,
  createSubmission,
  declineSubmission,
  overrideFact,
  processSubmission,
} from "@/server/workflow";

/** Fictional underwriter for the demo; real auth would supply this. */
const UNDERWRITER = "Avery Morgan";
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export type ActionResult = { ok: true } | { ok: false; error: string };
export type SubmitState = { error?: string; fieldErrors?: Record<string, string> };

const applicationForm = z.object({
  idempotencyKey: z.string().min(8),
  companyName: z.string().trim().min(2, "Enter the company name"),
  website: z.string().trim().min(4, "Enter the company website"),
  contactName: z.string().trim().min(2, "Enter a contact name"),
  contactEmail: z.email("Enter a valid email"),
});

export async function submitApplication(_prev: SubmitState, formData: FormData): Promise<SubmitState> {
  const base = applicationForm.safeParse(Object.fromEntries(formData));
  const request = coverageRequestSchema.safeParse({
    coverages: formData.getAll("coverages"),
    limit: formData.get("limit"),
    retention: formData.get("retention"),
  });
  const file = formData.get("document");

  const fieldErrors: Record<string, string> = {};
  if (!base.success) for (const i of base.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
  if (!request.success) for (const i of request.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
  if (!(file instanceof File) || file.size === 0) fieldErrors.document = "Attach a PDF";
  else if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) fieldErrors.document = "Only PDF files are supported";
  else if (file.size > MAX_UPLOAD_BYTES) fieldErrors.document = "PDF must be under 10 MB";
  if (Object.keys(fieldErrors).length || !base.success || !request.success || !(file instanceof File)) {
    return { fieldErrors };
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 5).toString() !== "%PDF-") return { fieldErrors: { document: "That file is not a valid PDF" } };

  const { id, created } = await createSubmission({
    ...base.data,
    request: request.data,
    file: { filename: file.name, contentType: "application/pdf", bytes },
  });
  // Respond immediately; extraction and underwriting run after the response.
  if (created) after(() => processSubmission(id));
  redirect(`/apply/${id}`);
}

export async function overrideFactAction(id: string, field: string, value: unknown): Promise<ActionResult> {
  if (!FACT_KEYS.includes(field as FactKey)) return { ok: false, error: "Unknown field" };
  return run(() => overrideFact(id, field as FactKey, value, UNDERWRITER), id);
}

export async function approveAction(id: string, note: string): Promise<ActionResult> {
  return run(() => approveSubmission(id, UNDERWRITER, note.trim() || undefined), id);
}

export async function declineAction(id: string, reason: string): Promise<ActionResult> {
  if (reason.trim().length < 3) return { ok: false, error: "Give a reason for the decline." };
  return run(() => declineSubmission(id, UNDERWRITER, reason.trim()), id);
}

export async function retryAction(id: string): Promise<ActionResult> {
  return run(() => processSubmission(id), id);
}

export async function resetDemoAction() {
  await resetDemo();
  revalidatePath("/", "layout");
  redirect("/underwriting");
}

async function run(fn: () => Promise<unknown>, id: string): Promise<ActionResult> {
  try {
    await fn();
    revalidatePath(`/underwriting/${id}`);
    revalidatePath("/underwriting");
    revalidatePath(`/apply/${id}`);
    return { ok: true };
  } catch (err) {
    if (err instanceof ConflictError || err instanceof InvalidTransitionError) return { ok: false, error: err.message };
    if (err instanceof Error && err.message.startsWith("Invalid value")) return { ok: false, error: err.message };
    console.error(err);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}
