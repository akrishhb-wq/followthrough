"use client";

import { useEffect, useRef, useState } from "react";

const EVENT = "followthrough:say";

/** Reads a short message aloud in screen readers, for changes that are only visible on the page. */
export const announce = (message: string) => void window.dispatchEvent(new CustomEvent(EVENT, { detail: message }));

/** On every page from the start, because screen readers often miss a message that arrives together with its own box. */
export function Announcer() {
  const [said, setSaid] = useState({ message: "", count: 0 });
  useEffect(() => {
    const hear = (event: Event) => setSaid((last) => ({ message: (event as CustomEvent<string>).detail, count: last.count + 1 }));
    window.addEventListener(EVENT, hear);
    return () => window.removeEventListener(EVENT, hear);
  }, []);
  // The space makes the same message twice count as a change.
  return <p className="sr" role="status">{said.message}{said.count % 2 ? "\u00a0" : ""}</p>;
}

/**
 * A form often disappears once it works, and the keyboard's place on the page goes with it.
 * Call this with the form before sending, and focus moves to the section it was in instead.
 */
export function useKeepPlace() {
  const section = useRef<HTMLElement | null>(null);
  useEffect(
    () => () => {
      const place = section.current;
      if (!place?.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
      place.tabIndex = -1;
      place.focus({ preventScroll: true });
    },
    [],
  );
  return (from: Element | null) => void (section.current = from?.closest<HTMLElement>("section, main") ?? null);
}
