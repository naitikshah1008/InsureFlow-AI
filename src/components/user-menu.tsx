"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { signInAsAction, signOutAction } from "@/app/login/actions";
import { ROLES, ROLE_LABELS, type Role } from "@/domain/auth";
import { Spinner, button, cx } from "./ui";

export function UserMenu({ user, canSwitch }: { user: { name: string; role: Role } | null; canSwitch: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!user) {
    return (
      <Link href="/login" className={button.secondary}>
        Sign in
      </Link>
    );
  }

  const run = (fn: () => Promise<void>) => {
    setOpen(false);
    start(fn);
  };
  const item = "block w-full px-3 py-1.5 text-left text-sm hover:bg-zinc-50";

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        disabled={pending}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-50"
      >
        {pending && <Spinner className="size-3" />}
        <span className="hidden sm:inline">{user.name} ·</span>
        <span className="font-medium">{ROLE_LABELS[user.role]}</span>
        <span aria-hidden className="text-zinc-400">▾</span>
      </button>
      {open && (
        <div className="absolute right-0 mt-1.5 w-48 rounded-lg border border-zinc-200 bg-white py-1 shadow-lg">
          {canSwitch && (
            <>
              <p className="px-3 py-1 text-[11px] text-zinc-400">Switch role</p>
              {ROLES.map((role) => (
                <button
                  key={role}
                  type="button"
                  disabled={role === user.role}
                  onClick={() => run(() => signInAsAction(role))}
                  className={cx(item, role === user.role ? "font-medium text-zinc-900" : "text-zinc-600")}
                >
                  {ROLE_LABELS[role]}
                  {role === user.role && " ✓"}
                </button>
              ))}
              <hr className="my-1 border-zinc-100" />
            </>
          )}
          <button type="button" onClick={() => run(() => signOutAction())} className={cx(item, "text-zinc-600")}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
