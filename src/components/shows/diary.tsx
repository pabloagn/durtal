"use client";
import { useState } from "react";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { NumberTiles, RankList } from "@/components/reading/stats-parts";
import { RatingStars } from "@/components/shared/rating";
import { SectionHeading } from "@/components/shared/section-heading";
import { Button, buttonClass } from "@/components/ui/button";
import type { ShowFilters } from "@/lib/shows/library-filters";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDuration } from "@/lib/ebooks/run-text";
import { countLabel } from "@/lib/utils/format";
import { diary, insights, type Entry } from "@/lib/shows/diary";
import { useShows } from "./provider";
import {
  EpisodeList,
  EpisodeListItem,
  ShowFilterBar,
  displayDate,
  code,
} from "./common";

function DiaryRow({ entry }: { entry: Entry }) {
  const { show, episode, date, repeat } = entry;
  const review = show.reviews["episode:" + episode.id];
  const rating = show.log.episodeRatings[episode.id];
  return (
    <EpisodeListItem show={show} episode={episode}>
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
          <p className="type-item-title">{show.title}</p>
          <p className="text-xs text-fg-secondary">
            <span className="whitespace-nowrap tabular-nums">
              {code(episode)}
            </span>
            {episode.title && " · " + episode.title}
          </p>
          {review?.review && (
            <p className="line-clamp-2 text-sm text-fg-secondary">
              {review.review}
            </p>
          )}
        </div>
        {(date || rating != null || repeat) && (
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-micro text-fg-secondary sm:flex-col sm:items-end">
            {date && <time dateTime={date}>{displayDate(date)}</time>}
            {rating != null && <RatingStars value={rating} />}
            {repeat && <span>Rewatch</span>}
          </div>
        )}
      </div>
    </EpisodeListItem>
  );
}
export function ShowDiary() {
  const { shows } = useShows();
  const [filters, setFilters] = useState<ShowFilters>({});
  const [limit, setLimit] = useState(40);
  function update(next: ShowFilters) {
    setFilters(next);
    setLimit(40);
  }
  const all = diary(shows);
  if (!all.length)
    return (
      <EmptyState
        heading="h2"
        icon={BookOpen}
        title="Your first viewing"
        description="Mark an episode watched to start your diary. You can also log past viewings, even without a date."
        action={
          <Link className={buttonClass("primary")} href="/shows?view=library">
            Browse library
          </Link>
        }
      />
    );
  const years = Array.from(
    new Set(all.map((e) => e.date?.slice(0, 4) ?? "unknown")),
  );
  const selected = all.filter(
    (e) =>
      (!filters.year?.length ||
        filters.year.includes(e.date?.slice(0, 4) ?? "unknown")) &&
      (!filters.show?.length || filters.show.includes(String(e.show.id))),
  );
  const stats = insights(selected);
  const groups = new Map<string, Entry[]>();
  for (const entry of selected.slice(0, limit)) {
    const month = entry.date?.slice(0, 7) ?? "";
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month)!.push(entry);
  }
  return (
    <div className="@container space-y-6">
      <ShowFilterBar
        label="Viewing history filters"
        groups={[
          {
            key: "year",
            label: "Viewing year",
            options: years.map((value) => ({
              value,
              label: value === "unknown" ? "Undated" : value,
            })),
          },
          {
            key: "show",
            label: "Show",
            options: shows
              .filter((s) => s.log.events.length)
              .sort((a, b) => a.title.localeCompare(b.title))
              .map((s) => ({
                value: String(s.id),
                label: s.title + (s.archived ? " (removed)" : ""),
              })),
          },
        ]}
        filters={filters}
        onChange={update}
      >
        <p className="text-sm text-fg-secondary" aria-live="polite">
          {filters.year?.length || filters.show?.length
            ? countLabel(selected.length, "viewing")
            : "All viewings"}
        </p>
      </ShowFilterBar>
      {selected.length ? (
        <>
          <div data-show-totals="">
            <NumberTiles
              tiles={[
                { label: "Shows", value: String(stats.count) },
                { label: "Viewings", value: String(selected.length) },
                { label: "Rewatches", value: String(stats.repeats) },
                {
                  label: stats.unknown ? "Known runtime" : "Time watched",
                  value: stats.runtime
                    ? formatDuration(stats.runtime * 60).replace(
                        / (h|min)/g,
                        "\u00a0$1",
                      )
                    : "—",
                },
              ]}
            />
          </div>
          {(stats.byGenre.length > 0 || stats.directors.length > 0) && (
            <details>
              <summary className="cursor-pointer text-sm text-command-ink pointer-coarse:py-3">
                Most watched genres and directors
              </summary>
              <div className="mt-4 grid gap-6 sm:grid-cols-2">
                <RankList title="Genres" items={stats.byGenre} />
                <RankList
                  title="Directors"
                  items={stats.directors}
                  tone="blue"
                />
              </div>
              {stats.unknown > 0 && (
                <p className="type-caption mt-4">
                  {countLabel(stats.unknown, "viewing")} without a known
                  runtime.
                </p>
              )}
            </details>
          )}
          {[...groups].map(([month, entries]) => (
            <section key={month}>
              <SectionHeading
                title={
                  month
                    ? new Date(month + "-01T12:00:00").toLocaleDateString(
                        "en-GB",
                        { month: "long", year: "numeric" },
                      )
                    : "Undated"
                }
              />
              <EpisodeList>
                {entries.map((entry) => (
                  <DiaryRow
                    key={entry.show.id + "-" + entry.eventId}
                    entry={entry}
                  />
                ))}
              </EpisodeList>
            </section>
          ))}
          {selected.length > limit && (
            <div className="flex justify-center">
              <Button onClick={() => setLimit((n) => n + 40)}>
                Earlier viewings
              </Button>
            </div>
          )}
        </>
      ) : (
        <EmptyState
          icon={BookOpen}
          title="No viewings match"
          action={<Button onClick={() => update({})}>Clear filters</Button>}
        />
      )}
    </div>
  );
}
