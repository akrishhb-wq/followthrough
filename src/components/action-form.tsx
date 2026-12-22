"use client";

import { useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/app/actions";

/** Submits to a server action, keeps what was typed if it fails, and says what went wrong. */
export function ActionForm({
  action,
  children,
  submit,
  plain,
  confirm,
  done,
  className,
}: {
  action: (form: FormData) => Promise<ActionResult>;
  children?: React.ReactNode;
  submit: string;
  plain?: boolean;
  confirm?: string;
  done?: string;
  className?: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>(null);
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={form}
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const data = new FormData(event.currentTarget);
        start(async () => {
          const next = await action(data);
          setResult(next);
          if (next?.ok) form.current?.reset();
        });
      }}
    >
      {children}
      {result?.error && <p className="error" role="alert">{result.error}</p>}
      {result?.ok && done && <p className="note" role="status">{done}</p>}
      <div>
        <button className={plain ? "button plain" : "button"} disabled={pending}>
          {pending ? "One moment…" : submit}
        </button>
      </div>
    </form>
  );
}
