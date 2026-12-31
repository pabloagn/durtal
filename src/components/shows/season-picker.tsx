"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import type { Show, ShowSeason } from "@/lib/shows/types";

export const seasonLabel = (n: number) => (n ? "Season " + n : "Specials");

type Season = ShowSeason & { watched: number; aired: number };

export function seasonProgress(s: Season) {
  if (!s.aired) return "No episodes aired yet";
  const noun = s.aired === 1 ? "episode" : "episodes";
  return s.watched + " of " + s.aired + " aired " + noun + " watched";
}

/** One pass through the schedule, regardless of the number of seasons. */
export function seasonChoices(
  show: Pick<Show, "seasons" | "episodes">,
  today: string,
  seen: { has(id: string): boolean },
): Season[] {
  const byNumber = new Map(
    show.seasons.map((s) => [s.number, { ...s, watched: 0, aired: 0 }]),
  );
  for (const ep of show.episodes) {
    if (!ep.airDate || ep.airDate > today) continue;
    const season = byNumber.get(ep.season);
    if (!season) continue;
    season.aired++;
    if (seen.has(ep.id)) season.watched++;
  }
  return [...byNumber.values()].sort(
    (a, b) => Number(!a.number) - Number(!b.number) || a.number - b.number,
  );
}

export function SeasonPicker({
  seasons,
  value,
  onChange,
  bulk = false,
}: {
  seasons: Season[];
  value: number;
  onChange: (season: number) => void;
  bulk?: boolean;
}) {
  const group = useRef<HTMLDivElement>(null);
  const id = useId();

  // Scroll only the carousel. A series can open on season 25 from the diary
  // while the visitor is still reading the show's header above the fold.
  useLayoutEffect(() => {
    const row = group.current;
    const viewport = row?.parentElement;
    const active = row?.querySelector('[aria-checked="true"]');
    if (!row || !viewport || !active) return;
    const keepVisible = () => {
      const view = viewport.getBoundingClientRect();
      const box = active.getBoundingClientRect();
      if (box.left < view.left || box.right > view.right) {
        viewport.scrollBy({
          left:
            box.left - row.getBoundingClientRect().left - viewport.scrollLeft,
          behavior: "instant",
        });
      }
    };
    keepVisible();
    const observer = new ResizeObserver(keepVisible);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [value, seasons.length]);

  return (
    <HorizontalCarousel
      title={bulk ? "Season" : "Episodes"}
      as={bulk ? "h3" : "h2"}
    >
      <div
        ref={group}
        role="radiogroup"
        aria-label="Season"
        className="relative grid w-full shrink-0 auto-cols-[minmax(max-content,8rem)] grid-flow-col gap-2"
      >
        {seasons.map((s, index) => {
          const active = value === s.number;
          const description = id + "-" + s.number;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={seasonLabel(s.number)}
              aria-describedby={description}
              tabIndex={active ? 0 : -1}
              className={
                "flex min-h-11 min-w-20 snap-start flex-col items-center justify-center whitespace-nowrap rounded-sm border px-1.5 py-1.5 text-xs transition-colors " +
                (active
                  ? "border-accent-primary/40 bg-selection-bg text-fg-primary"
                  : "border-glass-border text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary")
              }
              onClick={() => {
                if (!active) onChange(s.number);
              }}
              onKeyDown={(event) => {
                const count = seasons.length;
                let next: number;
                switch (event.key) {
                  case "ArrowRight":
                  case "ArrowDown":
                    next = (index + 1) % count;
                    break;
                  case "ArrowLeft":
                  case "ArrowUp":
                    next = (index + count - 1) % count;
                    break;
                  case "Home":
                    next = 0;
                    break;
                  case "End":
                    next = count - 1;
                    break;
                  default:
                    return;
                }
                event.preventDefault();
                const buttons = group.current?.querySelectorAll("button");
                buttons?.[next]?.focus({ preventScroll: true });
                if (next !== index) onChange(seasons[next].number);
              }}
            >
              {seasonLabel(s.number)}
              <span
                aria-hidden
                className={
                  "text-micro tabular-nums " +
                  (s.aired && s.watched === s.aired
                    ? "text-accent-sage"
                    : "text-fg-secondary")
                }
              >
                {s.aired ? s.watched + " / " + s.aired : "Pending"}
              </span>
              <span className="sr-only" id={description}>
                {seasonProgress(s)}
              </span>
            </button>
          );
        })}
      </div>
    </HorizontalCarousel>
  );
}
