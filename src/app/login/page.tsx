import { Suspense } from "react";
import { DEMO_USERS, ROLES, ROLE_LABELS, canOpen, safeNext } from "@/domain/auth";
import { Badge, Card } from "@/components/ui";
import { demoLoginEnabled, getUser } from "@/server/auth";
import { signInAsAction } from "./actions";
import { SignInButton } from "./sign-in-button";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="mx-auto max-w-xl px-5 py-14">
      <h1 className="text-xl font-semibold tracking-tight text-zinc-900">Sign in to the demo</h1>
      <Suspense fallback={<div className="mt-6 h-72 animate-pulse rounded-xl bg-zinc-100" />}>
        <Accounts searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Accounts({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const next = safeNext((await searchParams).next);
  const user = await getUser();
  if (!demoLoginEnabled()) {
    return <p className="mt-2 text-sm text-zinc-600">Demo sign-in is turned off on this deployment.</p>;
  }
  const blocked = user && next && !canOpen(user.role, next);
  return (
    <>
      {blocked ? (
        <p role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          You&apos;re signed in as {user.name} ({ROLE_LABELS[user.role]}), who can&apos;t open that page. Choose another account to continue.
        </p>
      ) : (
        <p className="mt-1 text-sm text-zinc-500">Pick an account. No password needed, and you can switch at any time.</p>
      )}
      <Card className="mt-6">
        <ul className="divide-y divide-zinc-100">
          {ROLES.map((role) => (
            <li key={role} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex items-center gap-2 text-sm font-medium text-zinc-900">
                  {DEMO_USERS[role].name}
                  {user?.role === role && <Badge>signed in</Badge>}
                </p>
                <p className="mt-0.5 text-[13px] text-zinc-500">{DEMO_USERS[role].blurb}</p>
              </div>
              <form action={signInAsAction.bind(null, role, next)}>
                <SignInButton primary={!next || canOpen(role, next)}>Continue as {ROLE_LABELS[role]}</SignInButton>
              </form>
            </li>
          ))}
        </ul>
      </Card>
      <p className="mt-4 text-xs text-zinc-400">These accounts are shared by everyone trying the demo. Use only made-up data.</p>
    </>
  );
}
