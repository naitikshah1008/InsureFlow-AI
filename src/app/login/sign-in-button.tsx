"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Spinner, button } from "@/components/ui";

export function SignInButton({ primary, children }: { primary: boolean; children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={primary ? button.primary : button.secondary}>
      {pending && <Spinner />}
      {children}
    </button>
  );
}
