"use client";

import { useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/app/actions";
import { announce, useKeepPlace } from "./announcer";

/** Submits to a server action, keeps what was typed if it fails, and says what went wrong. */
export function ActionForm({
  action,
  children,
  submit,
  about,
  plain,
  confirm,
  done,
  said = done ?? "Done.",
  className,
}: {
  action: (form: FormData) => Promise<ActionResult>;
  children?: React.ReactNode;
  submit: string;
  /** What the button acts on, for screen readers, when a page has several the same. */
  about?: string;
  plain?: boolean;
  confirm?: string;
  done?: string;
  /** Read aloud when it works. */
  said?: string;
  className?: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>(null);
  const form = useRef<HTMLFormElement>(null);
  const keepPlace = useKeepPlace();
  return (
    <form
      ref={form}
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        if (confirm && !window.confirm(confirm)) return;
        const data = new FormData(event.currentTarget);
        keepPlace(event.currentTarget);
        start(async () => {
          const next = await action(data);
          setResult(next);
          if (!next?.ok) return;
          announce(said);
          form.current?.reset();
        });
      }}
    >
      {children}
      {result?.error && <p className="error" role="alert">{result.error}</p>}
      {result?.ok && done && <p className="note">{done}</p>}
      <div>
        <button className={plain ? "button plain" : "button"} aria-disabled={pending}>
          {pending ? "One moment…" : submit}
          {about && <span className="sr">, {about}</span>}
        </button>
      </div>
    </form>
  );
}
