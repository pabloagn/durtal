"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Check, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { ProgressBar } from "@/components/shared/progress-bar";
import { FavouriteToggle } from "@/components/shared/favourite-toggle";
import { FadeImage } from "@/components/shared/fade-image";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { Monogram } from "@/components/shared/no-photo";
import { formatMarkDate } from "@/components/books/mark-toggle";
import { COVER_BLANK, CoverLetter } from "@/components/books/cover-letter";
import { showImage } from "@/lib/shows/image";
import { artworkStyle } from "@/lib/shows/artwork";
import type { Hit, Show, ShowEpisode, Status } from "@/lib/shows/types";
import { useShows } from "./provider";

export const labels: Record<Status, string> = {
  planned: "Watchlist",
  watching: "Watching",
  paused: "Paused",
  dropped: "Dropped",
  rewatching: "Rewatching",
  "caught-up": "Caught up",
  finished: "Completed",
};
export const showHref = (hit: Pick<Hit, "id">) => "/shows/tmdb-" + hit.id;
export function code(e: ShowEpisode) {
  return (
    (e.season === 0
      ? "Special "
      : "S" + String(e.season).padStart(2, "0") + " · E") +
    String(e.number).padStart(2, "0")
  );
}
export const displayDate = (date: string | null) =>
  date ? formatMarkDate(date) : "Date unknown";
export { currentEvents } from "@/lib/shows/progress";
export function titleFor(e: ShowEpisode, hide: boolean) {
  return hide ? (e.season === 0 ? "Special " : "Episode ") + e.number : e.title;
}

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
export function LoadingShows() {
  return (
    <div role="status" aria-label="Loading shows" className="space-y-6">
      <SkeletonBlock className="h-64 w-full" />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <SkeletonBlock key={i} className="aspect-[2/3]" />
        ))}
      </div>
    </div>
  );
}
export function LoadError({
  error,
  retry,
}: {
  error: string;
  retry: () => void;
}) {
  return (
    <EmptyState
      icon={AlertCircle}
      tone="error"
      title="Couldn’t load shows"
      description={error}
      action={<Button onClick={retry}>Try again</Button>}
    />
  );
}
export function Poster({
  hit,
  eager = false,
}: {
  hit: Hit & Pick<Show, "posterFrame">;
  eager?: boolean;
}) {
  const fallback = (
    <span className={"absolute inset-0 " + COVER_BLANK}>
      <CoverLetter title={hit.title} />
    </span>
  );
  const src = showImage(hit.poster, "poster");
  return (
    <div className="card-cover @container/cover">
      {src ? (
        <FadeImage
          key={src}
          src={src}
          alt=""
          className="protected-image absolute inset-0 h-full w-full object-cover"
          style={artworkStyle("poster", hit.posterFrame)}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          fallback={fallback}
        />
      ) : (
        fallback
      )}
    </div>
  );
}
export function Portrait({
  name,
  photo,
}: {
  name: string;
  photo: string | null;
}) {
  const src = showImage(photo, "small");
  return (
    <div className="relative block aspect-[2/3] overflow-hidden rounded-sm bg-bg-tertiary grayscale">
      {src ? (
        <FadeImage
          src={src}
          alt=""
          className="protected-image h-full w-full object-cover"
          fallback={<Monogram name={name} />}
          loading="lazy"
        />
      ) : (
        <Monogram name={name} />
      )}
    </div>
  );
}
export function Star({
  show,
  shortcut = false,
}: {
  show: Show;
  shortcut?: boolean;
}) {
  const { act } = useShows();
  return (
    <FavouriteToggle
      favourite={show.favourite}
      name={show.title}
      shortcut={shortcut}
      onToggle={async (favourite) =>
        !!(await act({ type: "edit", id: show.id, favourite }))
      }
    />
  );
}
export function Progress({ show }: { show: Show }) {
  if (!show.aired) return null;
  const label = show.count + " of " + show.aired + " episodes";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap justify-between gap-x-3 text-xs text-fg-secondary">
        <span>{label}</span>
        <span className="font-mono">
          {Math.round((100 * show.count) / show.aired)}%
        </span>
      </div>
      <ProgressBar
        value={show.count}
        max={show.aired}
        label={label}
        tone={show.count === show.aired ? "sage" : "blue"}
      />
    </div>
  );
}

export function AddShow({
  hit,
  restore = false,
  start = false,
  compact = false,
}: {
  hit: Hit;
  restore?: boolean;
  start?: boolean;
  compact?: boolean;
}) {
  const { act, busy } = useShows();
  const [pending, setPending] = useState(false);
  const label = restore
    ? "Restore"
    : start
      ? "Start watching"
      : compact
        ? "Watchlist"
        : "Add to watchlist";
  async function add() {
    if (busy) return;
    setPending(true);
    try {
      await act(
        restore
          ? { type: "restore", id: hit.id }
          : { type: "add", id: hit.id, shelf: start ? "watching" : "planned" },
      );
    } catch {
      /* The shared provider explains failed saves. */
    } finally {
      setPending(false);
    }
  }
  return (
    <Button
      size={compact ? "sm" : "md"}
      variant={start ? "primary" : "secondary"}
      busy={pending}
      aria-disabled={busy || undefined}
      aria-label={
        restore
          ? "Restore " + hit.title
          : start
            ? "Start watching " + hit.title
            : "Add " + hit.title + " to watchlist"
      }
      onClick={add}
    >
      {restore ? <RotateCcw strokeWidth={1.5} /> : <Plus strokeWidth={1.5} />}
      {label}
    </Button>
  );
}

export function WatchNext({ show }: { show: Show }) {
  const { act, busy, today } = useShows();
  const [pending, setPending] = useState(false);
  const next = show.next;
  if (!next) return null;
  async function watch() {
    if (!next || busy) return;
    setPending(true);
    try {
      await act({
        type: "watch",
        id: show.id,
        episodeIds: [next.id],
        date: today,
      });
    } catch {
      /* Reported by the provider. */
    } finally {
      setPending(false);
    }
  }
  return (
    <Button
      busy={pending}
      aria-disabled={busy || undefined}
      onClick={watch}
      aria-label={"Mark " + show.title + " " + code(next) + " watched"}
    >
      <Check strokeWidth={1.5} />
      Mark episode watched
    </Button>
  );
}

export function ShowRegion({
  label,
  available = [],
}: {
  label?: string;
  available?: string[];
}) {
  const { settings, configure, shows } = useShows();
  const regions = new Set([
    settings.region,
    "MX",
    "NL",
    "ES",
    "GB",
    "US",
    "DE",
    "FR",
    "IT",
    "CA",
    "AU",
    "AR",
    "BR",
    "BE",
    "JP",
    "PT",
    "IN",
    ...available,
    ...shows.flatMap((s) => s.regions ?? Object.keys(s.providers)),
  ]);
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  return (
    <Select
      label={label}
      ariaLabel={label ? undefined : "Streaming region"}
      options={[...regions]
        .filter((r) => /^[A-Z]{2}$/.test(r))
        .map((value) => ({ value, label: names.of(value) ?? value }))
        .sort((a, b) => a.label.localeCompare(b.label))}
      value={settings.region}
      onChange={(e) => configure({ region: e.target.value })}
    />
  );
}
