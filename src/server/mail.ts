import type { Env } from "./env";

export type Mailer = (message: { to: string; subject: string; text: string; key: string }) => Promise<void>;

export function mailerFor(env: Env): Mailer {
  return async ({ to, subject, text, key }) => {
    if (!env.resendKey || !env.emailFrom) {
      if (env.production && !env.demo) throw new Error("Email isn't set up. Set RESEND_API_KEY and EMAIL_FROM.");
      if (!env.production) console.info(`[email to ${to}] ${subject}\n${text}`);
      return;
    }
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.resendKey}`, "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({ from: env.emailFrom, to, subject, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Email failed with status ${response.status}`);
  };
}
