"use client";

import { useState } from "react";
import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Hit, Show } from "@/lib/shows/types";
import { useShows } from "./provider";

export function WatchAll({
  hit,
  saved,
  compact = false,
  inCard = false,
}: {
  hit: Hit;
  saved?: Show;
  compact?: boolean;
  inCard?: boolean;
}) {
  const { act, busy } = useShows();
  const [pending, setPending] = useState(false);
  if (
    saved &&
    !saved.archived &&
    (!saved.aired ||
      (saved.count === saved.aired &&
        !["paused", "dropped"].includes(saved.statusLabel)))
  )
    return null;
  const label = saved?.archived
    ? "Restore and mark watched"
    : "Mark show watched";
  async function watch() {
    if (busy) return;
    setPending(true);
    try {
      await act({ type: "watchAll", id: hit.id });
    } catch {
      // The shared save handler reports errors and keeps the current result.
    } finally {
      setPending(false);
    }
  }
  return (
    <Button
      size={compact ? "sm" : "md"}
      variant={compact ? "ghost" : "secondary"}
      busy={pending}
      aria-disabled={busy || undefined}
      aria-label={
        (saved?.archived ? "Restore and mark " : "Mark ") +
        hit.title +
        " as watched"
      }
      data-tooltip={
        (saved?.archived ? "Restore and mark" : "Mark") +
        " all aired episodes watched"
      }
      onClick={watch}
      className={
        inCard ? "relative z-20 w-full border border-glass-border" : undefined
      }
    >
      <CheckCheck strokeWidth={1.5} />
      {compact ? "Mark watched" : label}
    </Button>
  );
}
