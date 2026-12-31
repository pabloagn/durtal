"use client";
import { useState } from "react";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { NumberTiles, RankList } from "@/components/reading/stats-parts";
import { RatingStars } from "@/components/shared/rating";
import { SectionHeading } from "@/components/shared/section-heading";
import { Button, buttonClass } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDuration } from "@/lib/ebooks/run-text";
import { countLabel } from "@/lib/utils/format";
import { diary, insights, type Entry } from "@/lib/shows/diary";
import { useShows } from "./provider";
import { Poster, displayDate, code, showHref } from "./common";

function DiaryRow({ entry }: { entry: Entry }) {
  const { show, episode, date, repeat } = entry;
  const review = show.reviews["episode:" + episode.id];
  const rating = show.log.episodeRatings[episode.id];
  return (
    <li>
      <Link
        className="group flex items-center gap-3 py-3 sm:gap-5"
        href={showHref(show) + "?episode=" + episode.id}
      >
        <div className="w-10 shrink-0">
          <Poster hit={show} />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="truncate text-sm text-fg-primary group-hover:text-command">
            {show.title}
          </p>
          <p className="type-caption truncate">
            <span className="tabular-nums">{code(episode)}</span>
            {episode.title && " · " + episode.title}
          </p>
          {review?.review && (
            <p className="line-clamp-2 text-sm text-fg-secondary [overflow-wrap:anywhere]">
              {review.review}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 text-right">
          {date && (
            <time className="type-caption" dateTime={date}>
              {displayDate(date)}
            </time>
          )}
          {rating != null && <RatingStars value={rating} />}
          {repeat && <span className="type-caption">Rewatch</span>}
        </div>
      </Link>
    </li>
  );
}
export function ShowDiary() {
  const { shows } = useShows();
  const [year, setYear] = useState(""),
    [filter, setFilter] = useState(""),
    [limit, setLimit] = useState(40);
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
      (!year || (e.date?.slice(0, 4) ?? "unknown") === year) &&
      (!filter || String(e.show.id) === filter),
  );
  const stats = insights(selected);
  const groups = new Map<string, Entry[]>();
  for (const entry of selected.slice(0, limit)) {
    const month = entry.date?.slice(0, 7) ?? "";
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month)!.push(entry);
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Select
          compact
          ariaLabel="Viewing year"
          options={[
            { label: "All years", value: "" },
            ...years.map((value) => ({
              value,
              label: value === "unknown" ? "Undated" : value,
            })),
          ]}
          value={year}
          onChange={(e) => {
            setYear(e.target.value);
            setLimit(40);
          }}
        />
        <div className="min-w-0 max-w-full sm:w-64">
          <Select
            ariaLabel="Viewing history by show"
            options={[
              { label: "All shows", value: "" },
              ...shows
                .filter((s) => s.log.events.length)
                .sort((a, b) => a.title.localeCompare(b.title))
                .map((s) => ({
                  value: String(s.id),
                  label: s.title + (s.archived ? " (removed)" : ""),
                })),
            ]}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setLimit(40);
            }}
          />
        </div>
      </div>
      {selected.length ? (
        <>
          <NumberTiles
            tiles={[
              { label: "Shows", value: String(stats.count) },
              { label: "Viewings", value: String(selected.length) },
              { label: "Rewatches", value: String(stats.repeats) },
              {
                label: stats.unknown ? "Known runtime" : "Time watched",
                value: stats.runtime ? formatDuration(stats.runtime * 60) : "—",
              },
            ]}
          />
          {(stats.byGenre.length > 0 || stats.directors.length > 0) && (
            <details>
              <summary className="cursor-pointer text-sm text-command pointer-coarse:py-3">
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
                <p className="type-caption">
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
              <ul className="divide-y divide-glass-border">
                {entries.map((entry) => (
                  <DiaryRow
                    key={entry.show.id + "-" + entry.eventId}
                    entry={entry}
                  />
                ))}
              </ul>
            </section>
          ))}
          {selected.length > limit && (
            <Button onClick={() => setLimit((n) => n + 40)}>
              Earlier viewings
            </Button>
          )}
        </>
      ) : (
        <EmptyState
          icon={BookOpen}
          title="No viewings match"
          action={
            <Button
              onClick={() => {
                setYear("");
                setFilter("");
              }}
            >
              Clear filters
            </Button>
          }
        />
      )}
    </div>
  );
}
