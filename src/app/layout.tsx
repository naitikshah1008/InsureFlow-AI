import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";
import { ActiveNavLinks, ResetDemoButton } from "@/components/nav";
import { UserMenu } from "@/components/user-menu";
import { can } from "@/domain/auth";
import { demoLoginEnabled, getUser } from "@/server/auth";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

const description = "AI reads the documents. Versioned rules decide. Underwriters approve.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? "http://localhost:3000"),
  title: "InsureFlow - AI-assisted underwriting",
  description,
  openGraph: {
    title: "InsureFlow - AI-assisted underwriting",
    description: "From a startup's insurance application to a quote: AI extraction with citations, deterministic rules and rating, and an underwriter review queue.",
    type: "website",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/90 backdrop-blur">
          <div className="mx-auto flex h-12 max-w-[1400px] items-center gap-3 px-4 sm:gap-6 sm:px-5">
            <Link href="/" aria-label="InsureFlow home" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
              <span className="grid size-6 place-items-center rounded-md bg-zinc-900 text-[11px] font-bold text-white">IF</span>
              <span className="hidden sm:inline">InsureFlow</span>
            </Link>
            <Suspense>
              <HeaderNav />
            </Suspense>
            <div className="ml-auto flex items-center gap-2 text-xs text-zinc-500 sm:gap-3">
              <span className="hidden lg:inline">
                Demo carrier · illustrative rates
              </span>
              <Suspense fallback={<span className="h-7 w-28 animate-pulse rounded-md bg-zinc-100" />}>
                <HeaderUser />
              </Suspense>
            </div>
          </div>
        </header>
        <main className="flex-1">{children}</main>
      </body>
    </html>
  );
}

async function HeaderNav() {
  const user = await getUser();
  return <ActiveNavLinks role={user?.role ?? null} />;
}

async function HeaderUser() {
  const user = await getUser();
  return (
    <>
      {can(user, "reset") && <ResetDemoButton />}
      <UserMenu user={user && { name: user.name, role: user.role }} canSwitch={demoLoginEnabled()} />
    </>
  );
}
