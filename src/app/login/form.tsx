"use client";

import { useState, useTransition } from "react";
import { sendCode, signIn, type ActionResult } from "../actions";

export function LoginForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<ActionResult>(null);
  const [error, setError] = useState<string>();
  const [again, setAgain] = useState(false);
  const [pending, start] = useTransition();
  const run = (action: typeof sendCode, after?: (r: ActionResult) => void) => (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    start(async () => {
      const result = await action(data);
      setError(result?.error);
      if (result?.ok) after?.(result);
    });
  };
  const problem = error && <p className="error" role="alert">{error}</p>;
  if (!sent) {
    return (
      <form onSubmit={run(sendCode, setSent)}>
        <label className="field">
          Email
          <input name="email" type="email" autoComplete="email" required autoFocus={again} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {problem}
        <div><button className="button" aria-disabled={pending}>{pending ? "Sending…" : "Email me a code"}</button></div>
      </form>
    );
  }
  return (
    <form onSubmit={run(signIn)}>
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="next" value={next} />
      {sent.code ? <p id="sent" className="note">Demo mode: your code is <strong>{sent.code}</strong></p> : <p id="sent">We sent a six digit code to {email}.</p>}
      <label className="field">
        Code
        <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\s*\d{6}\s*" maxLength={8} required autoFocus aria-describedby="sent" />
      </label>
      {problem}
      <div className="row">
        <button className="button" aria-disabled={pending}>{pending ? "Checking…" : "Sign in"}</button>
        <button type="button" className="link" onClick={() => { setAgain(true); setSent(null); setError(undefined); }}>Use another email</button>
      </div>
    </form>
  );
}
