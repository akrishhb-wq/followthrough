import type { Metadata, Viewport } from "next";
import "@fontsource-variable/schibsted-grotesk";
import "./globals.css";
import Link from "next/link";
import { isAdmin } from "@/server/auth";
import { ctx, currentUser } from "@/server/session";
import { Announcer } from "@/components/announcer";
import { Fresh } from "@/components/fresh";
import { TimeZone } from "@/components/time-zone";
import { signOut } from "./actions";

// Every page depends on live data, and the script nonce has to be new each time.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { env } = await ctx();
  const description = "Join a creator's daily challenge, show your proof, and get the reward they promised before day 1.";
  return {
    metadataBase: new URL(env.appUrl),
    title: { default: "Followthrough", template: "%s | Followthrough" },
    description,
    openGraph: { siteName: "Followthrough", description },
    appleWebApp: { title: "Followthrough" },
    robots: env.demo ? { index: false } : undefined,
  };
}
export const viewport: Viewport = { themeColor: "#ffffff" };

export default async function Layout({ children }: { children: React.ReactNode }) {
  const [c, user] = await Promise.all([ctx(), currentUser()]);
  return (
    <html lang="en-AU">
      <body>
        <a className="skip" href="#content">Skip to the content</a>
        <header>
          {c.env.demo && <p className="demo" style={{ maxWidth: "none" }}>Demo mode. No money moves and sign in isn&apos;t secure, so don&apos;t enter real details.</p>}
          <div className="top">
            <nav aria-label="Main">
              <Link href="/" className="brand">
                <svg viewBox="0 0 32 32" aria-hidden="true">
                  <rect x="1" y="1" width="30" height="30" rx="5" fill="#fff" stroke="#161412" strokeWidth="2" />
                  <path d="M2 6a4 4 0 0 1 4-4h20a4 4 0 0 1 4 4v3H2z" fill="#d3271c" />
                  <path d="M9 14.500 23.500 26.500M23 14 9 27" stroke="#161412" strokeWidth="3.500" strokeLinecap="round" />
                </svg>
                <span>Followthrough</span>
              </Link>
              {user && <Link href="/today">Today</Link>}
              {user && <Link href="/review">Review</Link>}
              <Link href="/creator">Create</Link>
              {user && isAdmin(c, user) && <Link href="/admin">Admin</Link>}
              {user ? (
                <form action={signOut} style={{ display: "inline" }}><button className="link">Sign out</button></form>
              ) : (
                <Link href="/login">Sign in</Link>
              )}
            </nav>
          </div>
        </header>
        {user && <TimeZone saved={user.timeZone} />}
        <div id="content" tabIndex={-1}>{children}</div>
        <Announcer />
        <Fresh />
        <footer>
          <div>
            <Link href="/rules">Rules</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/privacy">Privacy</Link>
            {c.env.supportEmail && <a href={`mailto:${c.env.supportEmail}`}>{c.env.supportEmail}</a>}
          </div>
        </footer>
      </body>
    </html>
  );
}
