"use client";

import { useEffect, useState } from "react";

// The URL identifies the result, so a late response cannot replace a newer query.
export function useLookup<T>(url: string | null, delay = 0) {
  const [reply, setReply] = useState<{
    url: string;
    data?: T;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok)
          setReply({ url, error: data.error || "Could not reach TMDB." });
        else setReply({ url, data });
      } catch {
        if (!controller.signal.aborted)
          setReply({
            url,
            error: "TMDB is unavailable. Your saved shows are still here.",
          });
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [url, delay, attempt]);
  const current = reply?.url === url ? reply : undefined;
  return {
    data: current?.data,
    error: current?.error,
    retry: () => {
      setReply(undefined);
      setAttempt((a) => a + 1);
    },
  };
}
