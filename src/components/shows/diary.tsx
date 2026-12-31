"use client";
import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { NumberTiles, RankList } from "@/components/reading/stats-parts";
import { n } from "@/lib/reading/charts";
import { SectionHeading } from "@/components/shared/section-heading";
import { Button, buttonClass } from "@/components/ui/button";
import { showFilterHref } from "@/lib/shows/library-filters";
import { parsePagination } from "@/lib/utils/pagination";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDuration } from "@/lib/ebooks/run-text";
import { countLabel } from "@/lib/utils/format";
import { diary, insights, type Entry } from "@/lib/shows/diary";
import { useShows } from "./provider";
import { EpisodeList, ShowFilterBar } from "./common";
import { EpisodeSummary } from "./episode-summary";
import {
  changeEpisodeFilters,
  episodeFilters,
  filterQuery,
  releaseMonth,
  replaceShowParams,
  selectedEpisodes,
} from "./view-state";

const viewingYear = (entry: Entry) => entry.date?.slice(0, 4) ?? "unknown";

export function ShowDiary() {
  const { shows } = useShows();
  const params = useSearchParams();
  const { page } = parsePagination(params);
  const limit = 40 * page;
  const all = useMemo(() => diary(shows), [shows]);
  const options = useMemo(
    () => episodeFilters(all, "year", viewingYear),
    [all],
  );
  const search = filterQuery(params);
  const { filters, selected, stats } = useMemo(() => {
    const filters = selectedEpisodes(new URLSearchParams(search), options);
    const selected = all.filter(
      (e) =>
        (!filters.year.length || filters.year.includes(viewingYear(e))) &&
        (!filters.show.length || filters.show.includes(String(e.show.id))),
    );
    return { filters, selected, stats: insights(selected) };
  }, [all, options, search]);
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
  const groups = new Map<string, Entry[]>();
  for (const entry of selected.slice(0, limit)) {
    const month = entry.date?.slice(0, 7) ?? "";
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month)!.push(entry);
  }
  return (
    <div className="@container space-y-8">
      <ShowFilterBar
        label="Viewing history filters"
        groups={options}
        filters={filters}
        onChange={changeEpisodeFilters}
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
                { label: "Shows", value: n(stats.count) },
                { label: "Viewings", value: n(selected.length) },
                { label: "Rewatches", value: n(stats.repeats) },
                {
                  label: stats.unknown ? "Known runtime" : "Time watched",
                  value:
                    stats.runtime >= 60
                      ? (stats.runtime / 60).toLocaleString("en", {
                          maximumFractionDigits: 1,
                        }) + "\u00a0h"
                      : stats.runtime
                        ? formatDuration(stats.runtime * 60)
                        : "—",
                  spoken: stats.runtime
                    ? formatDuration(stats.runtime * 60)
                    : "No known runtime",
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
                <RankList
                  title="Genres"
                  items={stats.byGenre.map((item) => ({
                    ...item,
                    href: showFilterHref("genre", item.label),
                  }))}
                />
                <RankList
                  title="Directors"
                  items={stats.directors.map((item) => {
                    if (!item.href.startsWith("/shows?")) return item;
                    const href = new URLSearchParams(params.toString());
                    const person = new URLSearchParams(
                      item.href.slice("/shows?".length),
                    ).get("person");
                    if (!person) return item;
                    href.set("person", person);
                    return { ...item, href: "/shows?" + href };
                  })}
                  tone="blue"
                />
              </div>
              {stats.runtime >= 60 && (
                <p className="mt-4 text-xs text-fg-secondary">
                  Time watched · {formatDuration(stats.runtime * 60)}
                </p>
              )}
              {stats.unknown > 0 && (
                <p className="mt-2 text-xs text-fg-secondary">
                  {countLabel(stats.unknown, "viewing")} without a known
                  runtime.
                </p>
              )}
            </details>
          )}
          {[...groups].map(([month, entries]) => (
            <section key={month}>
              <SectionHeading title={month ? releaseMonth(month) : "Undated"} />
              <EpisodeList>
                {entries.map((entry) => (
                  <EpisodeSummary
                    key={entry.show.id + "-" + entry.eventId}
                    show={entry.show}
                    episode={entry.episode}
                    date={entry.date}
                    viewing={entry}
                  />
                ))}
              </EpisodeList>
            </section>
          ))}
          {selected.length > limit && (
            <div className="flex justify-center">
              <Button onClick={() => replaceShowParams(() => {}, page + 1)}>
                Earlier viewings
              </Button>
            </div>
          )}
        </>
      ) : (
        <EmptyState
          icon={BookOpen}
          title="No viewings match"
          action={
            <Button onClick={() => changeEpisodeFilters({})}>
              Clear filters
            </Button>
          }
        />
      )}
    </div>
  );
}
