"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CalendarDays, Search, Tv } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { DomainAddLink } from "@/components/domains/domain-add-link";
import { DomainSwitch } from "@/components/domains/domain-switch";
import { Button, buttonClass } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionHeading } from "@/components/shared/section-heading";
import { FilterDropdown } from "@/components/shared/filter-dropdown";
import { ActiveFilters } from "@/components/shared/active-filters";
import {
  filterShows,
  readFilters,
  showGroups,
  showSorts,
  writeFilters,
  type ShowFilters,
} from "@/lib/shows/library-filters";
import type { Show, ShowEpisode } from "@/lib/shows/types";
import { useShows } from "./provider";
import { ShowDiary } from "./diary";
import { ShowPreferences } from "./preferences";
import { Discover, SearchField } from "./discover";
import {
  LoadingShows,
  LoadError,
  code,
  displayDate,
  showHref,
  titleFor,
  Poster,
} from "./common";
import { ShowShelf, NextCard } from "./cards";

const views = [
  ["next", "Up next"],
  ["library", "Library"],
  ["watchlist", "Watchlist"],
  ["calendar", "Calendar"],
  ["discover", "Discover"],
  ["diary", "Diary"],
] as const;
const href = (view: string) =>
  view === "next" ? "/shows" : "/shows?view=" + view;

export function ShowsHome() {
  const params = useSearchParams();
  const view =
    views.find(([key]) => key === params.get("view"))?.[0] ??
    (params.has("q") ? "discover" : "next");
  const { loading, error, reload } = useShows();
  return (
    <>
      <PageHeader
        title="Shows"
        tabs={
          <DomainSwitch
            current="show"
            searchParams={{ q: params.get("q") ?? undefined }}
          />
        }
        actions={
          <>
            {view !== "discover" && <DomainAddLink kind="show" />}
            <ShowPreferences />
          </>
        }
      />
      <nav
        aria-label="Shows"
        className="mb-6 grid grid-cols-3 gap-y-1 border-b border-glass-border min-[390px]:flex min-[390px]:flex-wrap min-[390px]:justify-between sm:justify-start sm:gap-x-6"
      >
        {views.map(([key, label]) => (
          <Link
            key={key}
            href={href(key)}
            scroll={false}
            aria-current={view === key ? "page" : undefined}
            className={
              "inline-flex min-h-9 min-w-11 items-center justify-center border-b-2 text-xs transition-colors pointer-coarse:min-h-11 " +
              (key === view
                ? "border-accent-primary text-fg-heading"
                : "border-transparent text-fg-secondary hover:text-fg-primary")
            }
          >
            {label}
          </Link>
        ))}
      </nav>
      <div className="mb-10">
        {error ? (
          <LoadError error={error} retry={reload} />
        ) : loading ? (
          <LoadingShows />
        ) : view === "discover" ? (
          <Discover
            initial={params.get("q") ?? ""}
            focus={params.has("focus")}
          />
        ) : view === "calendar" ? (
          <Calendar />
        ) : view === "diary" ? (
          <ShowDiary />
        ) : view === "next" ? (
          <UpNext />
        ) : (
          <Library key={view} watchlist={view === "watchlist"} />
        )}
      </div>
    </>
  );
}

function FindShows({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <EmptyState
      heading="h2"
      icon={Tv}
      title={title}
      description={description}
      action={
        <Link href="/shows/new" className={buttonClass("primary")}>
          <Search strokeWidth={1.5} />
          Find a show
        </Link>
      }
    />
  );
}

function UpNext() {
  const { shows } = useShows();
  const live = shows.filter((s) => !s.archived);
  const queue = live
    .filter((s) => s.next && ["watching", "rewatching"].includes(s.statusLabel))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const planned = live.filter((s) => s.statusLabel === "planned");
  const first = queue[0] ?? planned.find((s) => s.next);
  const upcoming = live
    .filter((s) => s.upcoming && !["paused", "dropped"].includes(s.statusLabel))
    .sort((a, b) => a.upcoming!.airDate!.localeCompare(b.upcoming!.airDate!));
  const rest = live.filter(
    (s) =>
      s.id !== first?.id &&
      !queue.includes(s) &&
      !planned.includes(s) &&
      !upcoming.includes(s),
  );
  if (!live.length)
    return (
      <>
        <FindShows
          title="What are you watching?"
          description="Find a show and pick the episode you’re on. Your next episode will be here."
        />
        {shows.length > 0 && (
          <div className="text-center">
            <Link
              href={href("library") + "&filter=archived"}
              className="text-command"
            >
              View removed shows
            </Link>
          </div>
        )}
      </>
    );
  return (
    <div className="space-y-8">
      {first ? (
        <section aria-label="Next episode" className="space-y-4">
          <NextCard show={first} lead />
          {queue.length > 1 && (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4">
              {queue.slice(1).map((s) => (
                <NextCard key={s.id} show={s} />
              ))}
            </div>
          )}
        </section>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-section-title">Nothing waiting to watch</h2>
          <Link href={href("discover")} className={buttonClass()}>
            Discover shows
          </Link>
        </div>
      )}
      {upcoming.length > 0 && (
        <section>
          <SectionHeading
            title="Coming soon"
            action={
              <Link className="text-command text-xs" href={href("calendar")}>
                Calendar
              </Link>
            }
          />
          <Airings
            rows={upcoming
              .slice(0, 4)
              .map((show) => ({ show, ep: show.upcoming! }))}
          />
        </section>
      )}
      <ShowShelf
        title="Watchlist"
        href={href("watchlist")}
        hits={planned.filter((s) => s.id !== first?.id)}
      />
      <ShowShelf title="In your library" href={href("library")} hits={rest} />
    </div>
  );
}

function Library({ watchlist }: { watchlist: boolean }) {
  const { shows, collections } = useShows();
  const params = useSearchParams();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(48);
  const filters = useMemo(
    () => readFilters(params, watchlist),
    [params, watchlist],
  );
  const sort =
    showSorts.find((s) => s.value === params.get("sort"))?.value ?? "recent";
  const selected = useMemo(
    () =>
      watchlist
        ? shows.filter((s) => s.statusLabel === "planned" && !s.archived)
        : shows,
    [shows, watchlist],
  );
  const groups = useMemo(
    () => showGroups(selected, collections, watchlist, filters),
    [selected, collections, watchlist, filters],
  );
  const chips = groups.flatMap(({ key, label, options }) =>
    options
      .filter((o) => filters[key].includes(o.value))
      .map((o) => ({
        key,
        group: label,
        value: o.value,
        label: o.label,
      })),
  );
  const matches = filterShows(selected, filters, query, sort);
  const filtered = !!query || chips.length > 0;

  function update(next: ShowFilters, order = sort) {
    const url = new URL(window.location.href);
    writeFilters(url.searchParams, next);
    if (order === "recent") url.searchParams.delete("sort");
    else url.searchParams.set("sort", order);
    window.history.replaceState(null, "", url);
    setLimit(48);
  }

  function change(key: string, values: string[]) {
    update({ ...filters, [key]: values });
  }

  if (!selected.length)
    return (
      <FindShows
        title={watchlist ? "Your watchlist is empty" : "No shows yet"}
        description="Save a show to watch later, or start tracking it now."
      />
    );
  return (
    <div className="space-y-6">
      <div className="@container">
        <div
          role="group"
          aria-label="Show library controls"
          data-show-controls=""
          className="grid grid-cols-2 items-center gap-2 @min-[34rem]:grid-cols-[minmax(0,1fr)_9rem_7rem] @min-[34rem]:gap-3"
        >
          <div className="col-span-full min-w-0 @min-[34rem]:col-span-1">
            <SearchField
              value={query}
              onChange={(value) => {
                setQuery(value);
                setLimit(48);
              }}
              placeholder="Search titles, people, tags…"
            />
          </div>
          <Select
            ariaLabel="Sort shows"
            value={sort}
            options={showSorts}
            onChange={(e) => update(filters, e.target.value)}
          />
          <div className="min-w-0 [&_[data-list-focus=filters]]:w-full [&_[data-list-focus=filters]]:justify-center pointer-coarse:[&_[data-list-focus=filters]]:text-sm [&_.glass]:w-[26rem] [&_.glass_label]:[overflow-wrap:anywhere]">
            <FilterDropdown
              groups={groups}
              sections={groups.map((group) => group.section)}
              activeFilters={filters}
              onFilterChange={change}
              onClearAll={() => update({})}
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
          onClearAll={() => update({})}
        />
      </div>
      {matches.length ? (
        <>
          <p className="type-caption" aria-live="polite">
            {matches.length} {matches.length === 1 ? "show" : "shows"}
          </p>
          <ShowShelf hits={matches.slice(0, limit)} />
          {limit < matches.length && (
            <Button onClick={() => setLimit(limit + 48)}>Show more</Button>
          )}
        </>
      ) : (
        <EmptyState
          icon={Search}
          title={filtered ? "No matching shows" : "No active shows"}
          action={
            filtered ? (
              <Button
                onClick={() => {
                  setQuery("");
                  update({});
                }}
              >
                Reset search and filters
              </Button>
            ) : (
              <Button onClick={() => change("status", ["archived"])}>
                View removed shows
              </Button>
            )
          }
        />
      )}
    </div>
  );
}

interface Airing {
  show: Show;
  ep: ShowEpisode;
}
function Airings({ rows }: { rows: Airing[] }) {
  const { today, settings } = useShows();
  return (
    <ul className="divide-y divide-glass-border rounded-sm border border-glass-border">
      {rows.map(({ show, ep }) => (
        <li
          key={show.id + "-" + ep.id}
          className="first:rounded-t-sm last:rounded-b-sm"
        >
          <Link
            href={
              showHref(show) +
              "?episode=" +
              encodeURIComponent(ep.id) +
              "#episodes"
            }
            className="flex items-center gap-3 rounded-[inherit] bg-bg-secondary p-3 transition-colors hover:bg-bg-tertiary focus-visible:bg-bg-tertiary sm:gap-4 sm:p-4"
          >
            <div className="w-11 shrink-0 overflow-hidden rounded-sm">
              <Poster hit={show} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1 min-[390px]:flex-row min-[390px]:items-center min-[390px]:gap-4">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p className="type-item-title">{show.title}</p>
                <p className="text-xs text-fg-secondary">
                  {code(ep)}
                  {settings.spoilers &&
                  !show.log.events.some((e) => e.episodeId === ep.id)
                    ? ""
                    : " · " + titleFor(ep, false)}
                </p>
              </div>
              <time
                className="shrink-0 whitespace-nowrap font-mono text-micro text-fg-secondary"
                dateTime={ep.airDate ?? undefined}
              >
                {ep.airDate === today ? "Today" : displayDate(ep.airDate)}
              </time>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
function Calendar() {
  const { today, shows } = useShows();
  const [month, setMonth] = useState("");
  const rows = shows
    .filter((s) => !s.archived && s.statusLabel !== "dropped")
    .flatMap((show) =>
      show.episodes
        .filter((ep) => !!ep.airDate && ep.season > 0)
        .map((ep) => ({ show, ep })),
    )
    .sort((a, b) => a.ep.airDate!.localeCompare(b.ep.airDate!));
  const months = [...new Set(rows.map((r) => r.ep.airDate!.slice(0, 7)))];
  const keyLabel = (key: string) =>
    new Date(key + "-01T12:00:00Z").toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  const selected = rows.filter((r) =>
    month ? r.ep.airDate!.startsWith(month) : r.ep.airDate! >= today,
  );
  const groups = new Map<string, Airing[]>();
  for (const item of selected) {
    const key = item.ep.airDate!.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  return (
    <div className="space-y-6">
      <div className="w-56">
        <Select
          ariaLabel="Release month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          options={[
            { value: "", label: "Today and upcoming" },
            ...months
              .toReversed()
              .map((key) => ({ value: key, label: keyLabel(key) })),
          ]}
        />
      </div>
      {selected.length ? (
        [...groups].map(([key, airings]) => (
          <section key={key}>
            <SectionHeading title={keyLabel(key)} count={airings.length} />
            <Airings rows={airings} />
          </section>
        ))
      ) : (
        <EmptyState
          icon={CalendarDays}
          title="No upcoming episodes"
          description={
            months.length
              ? "Pick a month to revisit past releases."
              : "Upcoming air dates appear here as they’re announced."
          }
        />
      )}
    </div>
  );
}
