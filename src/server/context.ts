import { db, type Db } from "./db";
import { env, type Env } from "./env";
import { claudeJudge, type Judge } from "./judge";
import { mailerFor, type Mailer } from "./mail";
import { paymentsFor, type Payments } from "./payments";

/** Everything the services touch outside themselves, so tests can swap any of it, including the clock. */
export interface Ctx {
  db: Db;
  env: Env;
  payments: Payments | null;
  judge: Judge | null;
  mail: Mailer;
  now: () => Date;
}

export async function context(): Promise<Ctx> {
  const e = env();
  return {
    db: await db(),
    env: e,
    payments: paymentsFor(e),
    judge: e.anthropicKey ? claudeJudge(e.anthropicKey) : null,
    mail: mailerFor(e),
    now: () => new Date(),
  };
}
