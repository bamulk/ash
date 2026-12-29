"use client";

import { useLinkStatus } from "next/link";

/**
 * Thin bar along the bottom of a link while the page it opens is loading.
 * Must be rendered inside a Link whose element is `relative`. The short
 * delay stops it flashing on instant opens.
 */
export default function LinkPending() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-brand ${
        pending ? "opacity-100 delay-100 motion-safe:animate-pulse" : "opacity-0"
      }`}
    />
  );
}
