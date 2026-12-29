"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTransition } from "react";
import { can, type Permission, type Role } from "@/domain/auth";
import { resetDemoAction } from "@/app/actions";
import { Spinner, cx } from "./ui";

const LINKS: { href: string; label: string; short: string; needs: Permission }[] = [
  { href: "/underwriting", label: "Underwriting queue", short: "Queue", needs: "review" },
  { href: "/jobs", label: "Jobs", short: "Jobs", needs: "review" },
  { href: "/apply", label: "Applicant portal", short: "Apply", needs: "submit" },
];

export function ActiveNavLinks({ role }: { role: Role | null }) {
  return <NavLinks pathname={usePathname()} role={role} />;
}

/** Signed-out visitors see the two main links; each one leads to sign-in. */
function NavLinks({ pathname, role }: { pathname: string; role: Role | null }) {
  return (
    <nav className="flex items-center gap-1 text-sm">
      {LINKS.filter((l) => (role ? can({ role }, l.needs) : l.href !== "/jobs")).map((l) => {
        const active = pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={cx(
              "whitespace-nowrap rounded-md px-2.5 py-1 transition-colors",
              active ? "bg-zinc-100 font-medium text-zinc-900" : "text-zinc-500 hover:text-zinc-900",
            )}
          >
            <span className="sm:hidden">{l.short}</span>
            <span className="hidden sm:inline">{l.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function ResetDemoButton() {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (confirm("Reset all demo data back to the five sample submissions?")) {
          start(async () => {
            const result = await resetDemoAction();
            if (result && !result.ok) alert(result.error);
          });
        }
      }}
      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-50"
    >
      {pending && <Spinner className="size-3" />}
      Reset demo
    </button>
  );
}
