/** A problem the person can fix. The message is shown to them as written. */
export class UserError extends Error {}
export function need(ok: unknown, message: string): asserts ok {
  if (!ok) throw new UserError(message);
}
