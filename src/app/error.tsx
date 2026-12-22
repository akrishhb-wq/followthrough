"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="narrow stack">
      <h1>Something went wrong on our side</h1>
      <p>Nothing you sent was charged twice or lost. Try again in a minute.</p>
      <div><button className="button" onClick={reset}>Try again</button></div>
    </main>
  );
}
