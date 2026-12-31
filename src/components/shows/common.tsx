"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, Check, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { ProgressBar } from "@/components/shared/progress-bar";
import { FavouriteToggle } from "@/components/shared/favourite-toggle";
import { FadeImage } from "@/components/shared/fade-image";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { PhonePairGrid } from "@/components/shared/phone-pair-grid";
import { ActiveFilters } from "@/components/shared/active-filters";
import {
  FilterDropdown,
  type FilterGroup,
} from "@/components/shared/filter-dropdown";
import { Monogram } from "@/components/shared/no-photo";
import { formatMarkDate } from "@/components/books/mark-toggle";
import { COVER_BLANK, CoverLetter } from "@/components/books/cover-letter";
import { showImage } from "@/lib/shows/image";
import { artworkStyle } from "@/lib/shows/artwork";
import type { Hit, Show, ShowEpisode } from "@/lib/shows/types";
import type { ShowFilters } from "@/lib/shows/library-filters";
import { useShows } from "./provider";

export { statusLabels as labels } from "@/lib/shows/library-filters";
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

// Use the same checkbox panel and removable chips in all three views.
// The library has enough groups to need a rail alongside its options.
export function ShowFilterBar({
  label,
  groups,
  filters,
  onChange,
  children,
  sections,
}: {
  label: string;
  groups: FilterGroup[];
  filters: ShowFilters;
  onChange: (next: ShowFilters) => void;
  children: ReactNode;
  sections?: string[];
}) {
  const chips = groups.flatMap(({ key, label, options }) =>
    options
      .filter((option) => filters[key]?.includes(option.value))
      .map(({ value, label: name }) => ({
        key,
        group: label,
        value,
        label: name,
      })),
  );
  const change = (key: string, values: string[]) =>
    onChange({ ...filters, [key]: values });
  const clear = () => onChange({});
  return (
    <div className="@container">
      <div
        role="group"
        aria-label={label}
        data-show-controls=""
        className={
          "grid items-center gap-2 @min-[34rem]:gap-3 " +
          (sections
            ? "grid-cols-[minmax(0,1fr)_auto_6.5rem] @min-[36rem]:grid-cols-[minmax(0,1fr)_11rem_auto_7rem]"
            : "grid-cols-[minmax(0,1fr)_7rem]")
        }
      >
        {children}
        <div className="min-w-0 [&_[data-list-focus=filters]]:w-full [&_[data-list-focus=filters]]:justify-center pointer-coarse:[&_[data-list-focus=filters]]:text-sm [&_.glass]:w-[26rem] [&_.glass_label]:[overflow-wrap:anywhere] [&_.glass>div.max-h-96]:max-h-[min(24rem,55dvh)]">
          <FilterDropdown
            groups={groups}
            sections={sections}
            activeFilters={filters}
            onFilterChange={change}
            onClearAll={clear}
          />
        </div>
      </div>
      <ActiveFilters
        chips={chips}
        onRemove={({ key, value }) =>
          change(
            key,
            filters[key].filter((item) => item !== value),
          )
        }
        onClearAll={clear}
      />
    </div>
  );
}

export function EpisodeList({ children }: { children: ReactNode }) {
  return (
    <ul className="divide-y divide-glass-border rounded-sm border border-glass-border">
      {children}
    </ul>
  );
}

export function EpisodeListItem({
  show,
  episode,
  children,
}: {
  show: Show;
  episode: ShowEpisode;
  children: ReactNode;
}) {
  return (
    <li className="first:rounded-t-sm last:rounded-b-sm">
      <Link
        href={
          showHref(show) +
          "?episode=" +
          encodeURIComponent(episode.id) +
          "#episodes"
        }
        className="show-inset-row flex items-center gap-3 rounded-[inherit] bg-bg-secondary hover:bg-bg-tertiary focus-visible:bg-bg-tertiary sm:gap-4"
      >
        <div className="w-11 shrink-0 overflow-hidden rounded-sm">
          <Poster hit={show} />
        </div>
        {children}
      </Link>
    </li>
  );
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
type LoadingView =
  | "library"
  | "watchlist"
  | "calendar"
  | "diary"
  | "next"
  | "discover"
  | "results"
  | "detail";

export function LoadingShows({ view = "detail" }: { view?: LoadingView }) {
  const list = view === "calendar" || view === "diary";
  return (
    <div role="status" aria-label="Loading shows" className="space-y-6">
      {view === "next" || view === "detail" ? (
        <SkeletonBlock
          className={view === "next" ? "h-80" : "h-[clamp(10rem,28vw,21rem)]"}
        />
      ) : view !== "results" ? (
        <SkeletonBlock
          className={"h-8 pointer-coarse:h-11 " + (list ? "sm:w-56" : "")}
        />
      ) : null}
      {list ? (
        <div className="space-y-2">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-22" />
          ))}
        </div>
      ) : (
        <PhonePairGrid>
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="aspect-[2/3]" />
          ))}
        </PhonePairGrid>
      )}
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
