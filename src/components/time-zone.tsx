"use client";

import { useEffect } from "react";
import { rememberTimeZone } from "@/app/actions";

/** Keeps the saved time zone matching this device, so reminders arrive in the person's own evening. */
export function TimeZone({ saved }: { saved: string | null }) {
  useEffect(() => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (here && here !== saved) void rememberTimeZone(here).catch(() => {});
  }, [saved]);
  return null;
}
