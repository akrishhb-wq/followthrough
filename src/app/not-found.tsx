import Link from "next/link";

export default function NotFound() {
  return (
    <main className="narrow stack">
      <h1>We can&apos;t find that page</h1>
      <p>The link may be wrong, or it may belong to another account.</p>
      <div><Link className="button" href="/">Go to the home page</Link></div>
    </main>
  );
}
