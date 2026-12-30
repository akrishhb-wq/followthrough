"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const STALE_MS = 5 * 60_000;

/**
 * Redraws the page when someone comes back to it later. Opened from the home screen there's no reload
 * button, and yesterday's page has yesterday's code words. Anything typed stays, except proof from a day that has ended.
 */
export function Fresh() {
  const router = useRouter();
  useEffect(() => {
    let left = 0;
    const change = () => {
      if (document.visibilityState === "hidden") left = Date.now();
      else if (left && Date.now() - left >= STALE_MS) router.refresh();
    };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [router]);
  return null;
}
