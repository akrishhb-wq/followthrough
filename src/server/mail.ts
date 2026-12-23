import type { Env } from "./env";

export type Mailer = (message: { to: string; subject: string; text: string; key: string; headers?: Record<string, string> }) => Promise<void>;

const TRIES = 3;

export function mailerFor(env: Env): Mailer {
  return async ({ to, subject, text, key, headers }) => {
    if (!env.resendKey || !env.emailFrom) {
      if (env.production && !env.demo) throw new Error("Email isn't set up. Set RESEND_API_KEY and EMAIL_FROM.");
      if (!env.production) console.info(`[email to ${to}] ${subject}\n${text}`);
      return;
    }
    for (let attempt = 1; ; attempt++) {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${env.resendKey}`, "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify({ from: env.emailFrom, to, subject, text, headers }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) return;
      // Resend allows a few emails a second. A batch of reminders has to wait its turn.
      if (response.status !== 429 || attempt === TRIES) throw new Error(`Email failed with status ${response.status}`);
      const seconds = Number(response.headers.get("retry-after")) || 1;
      await new Promise((resolve) => setTimeout(resolve, Math.min(seconds, 5) * 1000));
    }
  };
}
