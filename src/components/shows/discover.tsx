"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { SectionHeading } from "@/components/shared/section-heading";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { normalizeSearchText } from "@/lib/utils/search-text";
import type { ShowSearch } from "@/lib/shows/types";
import { useShows } from "./provider";
import { LoadError, LoadingShows, useLookup } from "./common";
import { ShowShelf } from "./cards";
import { ShowPerson } from "./person";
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
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  label?: string;
  focus?: boolean;
}) {
  return (
    <Input
      autoFocus={focus}
      type="search"
      value={value}
      maxLength={120}
      aria-label={label}
      placeholder={placeholder}
      containerClassName="min-w-0 flex-1"
      onChange={(e) => onChange(e.currentTarget.value)}
      suffix={
        value ? (
          <button
            type="button"
            onClick={(e) => {
              onChange("");
              e.currentTarget
                .closest("[data-field]")
                ?.querySelector("input")
                ?.focus();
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
        )
      }
    />
  );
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
  const [text, setText] = useState(initial);
  const [page, setPage] = useState(1);
  const [person, setPerson] = useState<number | null>(null);
  // The palette can navigate straight from one search to another without
  // remounting Discover. Keep the input mounted so typing retains focus.
  const [lastQuery, setLastQuery] = useState(initial);
  if (lastQuery !== initial) {
    setLastQuery(initial);
    setText(initial);
    setPage(1);
    setPerson(null);
  }
  const query = text.trim();
  const { data, error, retry } = useLookup<ShowSearch>(
    "/api/shows/search?page=" +
      page +
      (query ? "&q=" + encodeURIComponent(query) : "&feed=" + feed.value),
    query ? 220 : 0,
  );
  const keyword = normalizeSearchText(query);
  const local =
    keyword && page === 1
      ? shows.filter(
          (s) =>
            !s.archived &&
            normalizeSearchText(s.title + " " + s.originalTitle).includes(
              keyword,
            ),
        )
      : [];
  const matches =
    data?.shows.filter((s) => !local.some((l) => l.id === s.id)) ?? [];
  const seed = shows
    .filter((s) => !s.archived && s.related.length && !s.anathema)
    .sort(
      (a, b) =>
        Number(b.favourite) - Number(a.favourite) ||
        (b.rating ?? 0) - (a.rating ?? 0),
    )[0];
  const related =
    seed?.related.filter((hit) => !shows.some((s) => s.id === hit.id)) ?? [];
  return (
    <div className="space-y-8">
      <div className="@container">
        <div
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
              value={text}
              onChange={(v) => {
                setText(v);
                setPage(1);
                const url = new URL(location.href);
                if (v) url.searchParams.set("q", v);
                else url.searchParams.delete("q");
                // Keep the discovery view when clearing a palette search (/shows?q=…).
                url.searchParams.set("view", "discover");
                url.searchParams.delete("focus");
                window.history.replaceState(null, "", url);
              }}
            />
          </div>
          {!query && (
            <SegmentedControl
              fill
              ariaLabel="Discover shows"
              options={feeds}
              value={feed.value}
              onChange={(value) => {
                const url = new URL(window.location.href);
                if (value === "trending") url.searchParams.delete("feed");
                else url.searchParams.set("feed", value);
                window.history.replaceState(null, "", url);
                setPage(1);
              }}
            />
          )}
        </div>
      </div>
      {local.length > 0 && <ShowShelf title="Your shows" hits={local} />}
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
        <HorizontalCarousel title="People">
          {data.people.map((p) => (
            <PersonCard
              key={p.id}
              name={p.title}
              photo={p.poster}
              roles={p.job}
              onClick={() => setPerson(p.id)}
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
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-xs text-fg-secondary">
              <Button
                size="sm"
                className="justify-self-end"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <span className="tabular-nums">
                {page} / {data.pages}
              </span>
              <Button
                size="sm"
                className="justify-self-start"
                disabled={page >= data.pages || page >= 500}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
      {!query && seed && (
        <ShowShelf title={"More like " + seed.title} hits={related} />
      )}
      {person !== null && (
        <ShowPerson id={person} onClose={() => setPerson(null)} />
      )}
    </div>
  );
}
