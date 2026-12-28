"use client";

import { useState } from "react";
import { announce } from "./announcer";

export function CopyLink({ url, label }: { url: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="button plain"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          announce("Link copied.");
          setTimeout(() => setCopied(false), 2500);
        } catch {
          window.prompt("Copy this link", url);
        }
      }}
    >
      {copied ? "Link copied" : label}
    </button>
  );
}
