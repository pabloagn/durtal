"use client";

import { useState } from "react";
import { Search, X } from "lucide-react";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { SectionHeading } from "@/components/shared/section-heading";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { normalizeSearchText } from "@/lib/utils/search-text";
import type { Hit } from "@/lib/shows/types";
import { useShows } from "./provider";
import { Portrait, LoadError, LoadingShows, useLookup } from "./common";
import { ShowShelf } from "./cards";
import { ShowPerson } from "./person";

type Results = { shows: Hit[]; people: Hit[]; page: number; pages: number };

export function SearchField({
  value,
  onChange,
  placeholder,
  focus = false,
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  focus?: boolean;
}) {
  return (
    <Input
      autoFocus={focus}
      type="search"
      value={value}
      maxLength={120}
      aria-label={placeholder}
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
            className="mr-2 size-4 text-fg-secondary"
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
  const [text, setText] = useState(initial);
  const [page, setPage] = useState(1);
  const [person, setPerson] = useState<number | null>(null);
  const query = text.trim();
  const { data, error, retry } = useLookup<Results>(
    "/api/shows/search?page=" +
      page +
      (query ? "&q=" + encodeURIComponent(query) : ""),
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
      <SearchField
        focus={focus}
        placeholder="Search shows, actors, writers, directors…"
        value={text}
        onChange={(v) => {
          setText(v);
          setPage(1);
          const url = new URL(location.href);
          if (v.trim()) url.searchParams.set("q", v);
          else url.searchParams.delete("q");
          url.searchParams.delete("focus");
          window.history.replaceState(null, "", url);
        }}
      />
      {local.length > 0 && <ShowShelf title="Your shows" hits={local} />}
      {data?.people.length ? (
        <HorizontalCarousel title="People">
          {data.people.map((p) => (
            <button
              key={p.id}
              onClick={() => setPerson(p.id)}
              className="w-28 shrink-0 snap-start rounded-sm text-left transition-colors hover:text-accent-primary"
            >
              <Portrait photo={p.poster} name={p.title} />
              <span className="mt-2 block text-xs [overflow-wrap:anywhere]">
                {p.title}
              </span>
              <span className="block text-micro text-fg-secondary">
                {p.job}
              </span>
            </button>
          ))}
        </HorizontalCarousel>
      ) : null}
      {error ? (
        <LoadError error={error} retry={retry} />
      ) : !data ? (
        <LoadingShows />
      ) : (
        <>
          {matches.length ? (
            <section>
              <SectionHeading title={query ? "Shows" : "Trending this week"} />
              <ShowShelf hits={matches} />
            </section>
          ) : !local.length && !data.people.length ? (
            <EmptyState
              icon={Search}
              title="No matches"
              description="Try another title, a person’s name or the original spelling."
            />
          ) : null}
          {(data.pages > 1 || page > 1) && (
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-fg-secondary">
              <Button
                size="sm"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <span>
                {page} / {data.pages}
              </span>
              <Button
                size="sm"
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
