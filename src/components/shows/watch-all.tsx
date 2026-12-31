"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCheck, ListVideo } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import type { Hit, Show } from "@/lib/shows/types";
import { useShows } from "./provider";
import { showHref } from "./common";

const cardAction = "relative z-20 w-full border border-glass-border";

export function EpisodeLink({
  show,
  inCard = false,
}: {
  show: Show;
  inCard?: boolean;
}) {
  return (
    <Link
      href={showHref(show) + "#episodes"}
      prefetch={false}
      aria-label={inCard ? "Episodes of " + show.title : undefined}
      className={
        buttonClass("ghost", inCard ? "sm" : "md") +
        (inCard ? " " + cardAction : "")
      }
    >
      {inCard && <ListVideo strokeWidth={1.5} />}
      Episodes
    </Link>
  );
}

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
  const { act, busy, watchLocked } = useShows();
  const held = saved ? watchLocked : busy;
  const [pending, setPending] = useState(false);
  if (
    saved &&
    !saved.archived &&
    (!saved.aired ||
      (saved.count === saved.aired &&
        !["paused", "dropped"].includes(saved.statusLabel)))
  )
    return inCard && saved.seasons.length ? (
      <EpisodeLink show={saved} inCard />
    ) : null;
  const label = saved?.archived ? (
    "Restore and mark watched"
  ) : (
    <span>
      Mark <span className="max-sm:hidden">show </span>watched
    </span>
  );
  async function watch() {
    if (held) return;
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
      aria-disabled={held || undefined}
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
      className={inCard ? cardAction : undefined}
    >
      <CheckCheck strokeWidth={1.5} />
      {pending && !saved ? "Saving…" : compact ? "Mark watched" : label}
    </Button>
  );
}
