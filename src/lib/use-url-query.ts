"use client";

import { useEffect } from "react";

export function useUrlQuery(queryString: string) {
  useEffect(() => {
    const url = queryString
      ? `${window.location.pathname}?${queryString}`
      : window.location.pathname;
    if (url === window.location.pathname + window.location.search) return;
    // iOS Safari throws a SecurityError after about 100 replaceState calls in 30 seconds.
    const timer = window.setTimeout(() => {
      window.history.replaceState(null, "", url);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [queryString]);
}
