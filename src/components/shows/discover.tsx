"use client";

import { useMemo, useRef, useState, type ComponentProps } from "react";
import { useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { SectionHeading } from "@/components/shared/section-heading";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { filterBySearch } from "@/lib/utils/search-text";
import { parsePagination } from "@/lib/utils/pagination";
import { useListSearchClear } from "@/lib/hooks/use-list-search-clear";
import type { Show, ShowSearch } from "@/lib/shows/types";
import { useShows } from "./provider";
import { LoadError, LoadingShows, useLookup } from "./common";
import { ShowShelf } from "./cards";
import { replaceShowParams, searchShows } from "./view-state";
import { PersonCard } from "./person-card";

const feeds = [
  { value: "trending", label: "Trending" },
  { value: "top_rated", label: "Top rated" },
  { value: "popular", label: "Popular" },
] as const;

export function SearchField({
  value,
  onChange,
  placeholder,
  label = placeholder,
  focus = false,
  list = false,
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  label?: string;
  focus?: boolean;
  list?: boolean;
}) {
  // Let the input update synchronously while Next publishes the new URL.
  // A palette search can also replace the query without remounting the view.
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(value);
  const [previous, setPrevious] = useState(value);
  if (value !== previous) {
    setPrevious(value);
    setDraft(value);
  }
  function change(next: string) {
    setDraft(next);
    onChange(next);
  }
  useListSearchClear(input, (navigate) => {
    setDraft("");
    if (navigate) onChange("");
  });
  const field: ComponentProps<typeof Input> = {
    ref: input,
    autoFocus: focus,
    type: "search",
    value: draft,
    maxLength: 120,
    "aria-label": label,
    placeholder,
    containerClassName: "min-w-0 flex-1",
    onChange: (e) => change(e.currentTarget.value),
    suffix: draft ? (
      <button
        type="button"
        onClick={() => {
          change("");
          input.current?.focus();
        }}
        className="rounded-sm p-1 text-fg-secondary hover:text-fg-primary pointer-coarse:p-3.5"
        aria-label="Clear search"
        data-tooltip="Clear search"
      >
        <X strokeWidth={1.5} className="size-4" />
      </button>
    ) : (
      <Search
        className="mr-1 size-4 text-fg-secondary pointer-coarse:mr-3.5"
        strokeWidth={1.5}
        aria-hidden
      />
    ),
  };
  // The global slash shortcut targets the page search, never a dialog field.
  return list ? (
    <Input
      {...field}
      data-list-focus="search"
      data-shortcut-search=""
      aria-keyshortcuts="/"
    />
  ) : (
    <Input {...field} />
  );
}

function relatedToFavourite(shows: readonly Show[]) {
  const known = new Set(shows.map((show) => show.id));
  const candidates = shows
    .filter((show) => !show.archived && show.related.length && !show.anathema)
    .sort(
      (a, b) =>
        Number(b.favourite) - Number(a.favourite) ||
        (b.rating ?? 0) - (a.rating ?? 0),
    );
  for (const show of candidates) {
    const hits = show.related.filter((hit) => !known.has(hit.id));
    if (hits.length) return { show, hits };
  }
}

export function Discover({
  initial,
  focus,
}: {
  initial: string;
  focus: boolean;
}) {
  const { shows } = useShows();
  const params = useSearchParams();
  const feed = feeds.find((f) => f.value === params.get("feed")) ?? feeds[0];
  const page = Math.min(500, parsePagination(params).page);
  const query = initial.trim();
  const results = useRef<HTMLDivElement>(null);
  function goToPage(next: number) {
    replaceShowParams((params) => params.delete("focus"), next);
    results.current?.focus({ preventScroll: true });
    results.current?.scrollIntoView({ block: "start" });
  }
  const { data, error, retry } = useLookup<ShowSearch>(
    "/api/shows/search?page=" +
      page +
      (query ? "&q=" + encodeURIComponent(query) : "&feed=" + feed.value),
    query ? 220 : 0,
  );
  const local = useMemo(
    () =>
      query && page === 1
        ? filterBySearch(
            shows.filter((show) => !show.archived),
            query,
            (show) =>
              [show.title, show.originalTitle, show.year]
                .filter(Boolean)
                .join(" "),
          )
        : [],
    [shows, query, page],
  );
  const matches =
    data?.shows.filter((s) => !local.some((l) => l.id === s.id)) ?? [];
  const recommendations = useMemo(
    () => (!query && page === 1 ? relatedToFavourite(shows) : undefined),
    [shows, query, page],
  );
  return (
    <div className="space-y-8">
      <div
        ref={results}
        tabIndex={-1}
        className="@container scroll-mt-20 outline-none"
      >
        <div
          data-show-controls=""
          className={
            query
              ? ""
              : "grid items-center gap-3 @min-[36rem]:grid-cols-[minmax(0,1fr)_auto]"
          }
        >
          <div className="min-w-0">
            <SearchField
              focus={focus}
              label="Search shows, actors, writers, directors…"
              placeholder="Search shows and people…"
              list
              value={initial}
              onChange={(value) => searchShows("discover", value)}
            />
          </div>
          {!query && (
            <SegmentedControl
              fill
              ariaLabel="Discover shows"
              options={feeds}
              value={feed.value}
              onChange={(value) =>
                replaceShowParams((params) => {
                  params.set("view", "discover");
                  params.delete("focus");
                  if (value === "trending") params.delete("feed");
                  else params.set("feed", value);
                })
              }
            />
          )}
        </div>
      </div>
      {local.length > 0 && (
        <ShowShelf
          title="Your shows"
          hits={local}
          href={"/shows?" + new URLSearchParams({ view: "library", q: query })}
        />
      )}
      {data?.unavailable && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
          <span role="status">
            {data.unavailable === "people"
              ? "People search is unavailable."
              : "Show search is unavailable."}
          </span>
          <Button size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
      {data?.people.length ? (
        <HorizontalCarousel
          key={query + "-" + page}
          title="People"
          count={data.people.length}
        >
          {data.people.map((p) => (
            <PersonCard
              key={p.id}
              personId={p.id}
              portrait={p.portrait}
              portraitCrop={p.portraitCrop}
              name={p.title}
              photo={p.poster}
              roles={[p.job, p.knownFor].filter(Boolean).join(" · ")}
              onClick={() =>
                replaceShowParams((params) => {
                  params.set("person", String(p.id));
                  params.delete("focus");
                }, page)
              }
            />
          ))}
        </HorizontalCarousel>
      ) : null}
      {error ? (
        <LoadError error={error} retry={retry} />
      ) : !data ? (
        <LoadingShows view="results" />
      ) : (
        <>
          {matches.length ? (
            <section>
              <SectionHeading
                title={
                  query
                    ? "Shows"
                    : feed.value === "trending"
                      ? "Trending this week"
                      : feed.label + " on TMDB"
                }
              />
              <ShowShelf
                hits={matches}
                sort={
                  !query && feed.value === "popular" ? "popularity" : undefined
                }
              />
            </section>
          ) : !local.length && !data.people.length && !data.unavailable ? (
            <EmptyState
              icon={Search}
              title="No matches"
              description="Try another title, a person’s name or the original spelling."
            />
          ) : null}
          {(data.pages > 1 || page > 1) && (
            <nav
              aria-label="Discover pages"
              className="flex flex-wrap items-center justify-center gap-3 text-xs text-fg-secondary"
            >
              <Button
                size="sm"
                disabled={page === 1}
                onClick={() => goToPage(page - 1)}
              >
                Previous
              </Button>
              <span className="tabular-nums" aria-live="polite">
                {page} / {data.pages}
              </span>
              <Button
                size="sm"
                disabled={page >= data.pages || page >= 500}
                onClick={() => goToPage(page + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
      {recommendations && (
        <ShowShelf
          title={"More like " + recommendations.show.title}
          hits={recommendations.hits}
        />
      )}
    </div>
  );
}
