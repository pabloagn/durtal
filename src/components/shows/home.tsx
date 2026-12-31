"use client";

import {
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CalendarDays, Search, Tv } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { DomainAddLink } from "@/components/domains/domain-add-link";
import { DomainSwitch } from "@/components/domains/domain-switch";
import { Button, buttonClass } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { CapAlignedControls } from "@/components/shared/cap-aligned";
import { SectionHeading } from "@/components/shared/section-heading";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { SortDirection } from "@/components/shared/entity-filters";
import { PaginatedSection } from "@/components/shared/pagination";
import { paginateItems } from "@/lib/utils/pagination";
import { GridSizeSlider } from "@/components/books/grid-size-slider";
import { ViewModeSwitcher } from "@/components/books/view-mode-switcher";
import {
  usePreference,
  useViewModePreference,
} from "@/lib/hooks/use-preference";
import { countLabel } from "@/lib/utils/format";
import { readCookie, writeCookie } from "@/lib/utils/preference-cookies";
import {
  filterShows,
  readFilters,
  showGroups,
  showOrder,
  showSorts,
  writeFilters,
  type ShowFilters,
} from "@/lib/shows/library-filters";
import type { Show, ShowEpisode } from "@/lib/shows/types";
import { useShows } from "./provider";
import { ShowDiary } from "./diary";
import { ShowPreferences } from "./preferences";
import { Discover, SearchField } from "./discover";
import { LoadingShows, LoadError, ShowFilterBar, EpisodeList } from "./common";
import { ShowShelf, NextCard } from "./cards";
import { EpisodeSummary } from "./episode-summary";
import { showNavBar, showNavLink } from "./show-navigation";
import {
  changeEpisodeFilters,
  episodeFilters,
  filterQuery,
  releaseMonth,
  replaceShowParams,
  searchShows,
  selectedEpisodes,
} from "./view-state";

const views = [
  ["next", "Up next"],
  ["library", "Library"],
  ["watchlist", "Watchlist"],
  ["calendar", "Calendar"],
  ["discover", "Discover"],
  ["diary", "Diary"],
] as const;
const href = (view: string, query?: string) => {
  if (view === "next") return "/shows";
  const params = new URLSearchParams({ view });
  if (query?.trim()) params.set("q", query);
  return "/shows?" + params;
};

function ShowsNav({ view, query }: { view: string; query: string }) {
  const params = useSearchParams();
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const strip = row.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !active) return;
    // Scroll this row alone. Scrolling the page would undo Back's saved position.
    const reveal = () => {
      const bounds = strip.getBoundingClientRect();
      const link = active.getBoundingClientRect();
      strip.scrollLeft +=
        link.left - bounds.left - (bounds.width - link.width) / 2;
    };
    const fade = () => {
      const left = strip.scrollLeft > 1;
      const right =
        strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
      strip.style.maskImage =
        left || right
          ? "linear-gradient(to right, " +
            (left ? "transparent, black 1rem" : "black") +
            ", " +
            (right ? "black calc(100% - 1rem), transparent" : "black") +
            ")"
          : "";
    };
    reveal();
    fade();
    const observer = new ResizeObserver(() => {
      reveal();
      fade();
    });
    observer.observe(strip);
    strip.addEventListener("scroll", fade, { passive: true });
    return () => {
      observer.disconnect();
      strip.removeEventListener("scroll", fade);
    };
  }, [view]);
  return (
    <nav
      aria-label="Shows"
      className={showNavBar + " @container -mt-4 print:hidden"}
    >
      <div
        ref={row}
        className="scrollbar-hide flex snap-x items-center gap-2 overflow-x-auto overscroll-x-contain"
      >
        {views.map(([key, label]) => (
          <Link
            prefetch={false}
            key={key}
            href={
              key === view && params.size
                ? "/shows?" + params.toString()
                : href(
                    key,
                    key === "discover" || key === "library" ? query : undefined,
                  )
            }
            scroll={false}
            onNavigate={() => window.scrollTo({ top: 0, behavior: "instant" })}
            aria-current={view === key ? "page" : undefined}
            className={
              showNavLink(key === view) +
              " shrink-0 snap-center whitespace-nowrap focus-visible:-outline-offset-2"
            }
          >
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

export function ShowsHome() {
  const params = useSearchParams();
  const view =
    views.find(([key]) => key === params.get("view"))?.[0] ??
    (params.has("q") ? "discover" : "next");
  const { loading, error, reload } = useShows();
  const query = params.get("q") ?? "";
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
          <CapAlignedControls height={28} coarseHeight={44} className="type-page-title">
            {view !== "discover" && <DomainAddLink kind="show" />}
            <ShowPreferences />
          </CapAlignedControls>
        }
      />
      <ShowsNav view={view} query={query} />
      <div className="@container mb-10 [&_:focus-visible]:scroll-mt-20">
        {error ? (
          <LoadError error={error} retry={reload} />
        ) : loading ? (
          <LoadingShows view={view} />
        ) : view === "discover" ? (
          <Discover initial={query} focus={params.has("focus")} />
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
        <Link prefetch={false} href="/shows/new" className={buttonClass("primary")}>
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
              prefetch={false}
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
          {queue.length > 3 ? (
            <HorizontalCarousel
              title="Continue watching"
              count={queue.length - 1}
            >
              {queue.slice(1).map((s) => (
                <div
                  className="grid w-[min(100%,21rem)] shrink-0 snap-start"
                  key={s.id}
                >
                  <NextCard show={s} />
                </div>
              ))}
            </HorizontalCarousel>
          ) : queue.length > 1 ? (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4">
              {queue.slice(1).map((s) => (
                <NextCard key={s.id} show={s} sideBySide={queue.length === 2} />
              ))}
            </div>
          ) : null}
        </section>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-section-title">Nothing waiting to watch</h2>
          <Link prefetch={false} href={href("discover")} className={buttonClass()}>
            Discover shows
          </Link>
        </div>
      )}
      {upcoming.length > 0 && (
        <section>
          <SectionHeading
            title="Coming soon"
            action={
              <Link prefetch={false} className="text-command text-xs" href={href("calendar")}>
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
        count={planned.length}
      />
      <ShowShelf
        title="In your library"
        href={href("library")}
        hits={rest}
        count={live.length}
      />
    </div>
  );
}

function Library({ watchlist }: { watchlist: boolean }) {
  const { shows, collections, settings } = useShows();
  const params = useSearchParams();
  const view = watchlist ? "watchlist" : "library";
  const query = params.get("q") ?? "";
  const deferredQuery = useDeferredValue(query);
  const criteria = filterQuery(params);
  const filters = useMemo(
    () => readFilters(new URLSearchParams(criteria), watchlist),
    [criteria, watchlist],
  );
  const [savedLayout, setLayout] = useViewModePreference(
    "durtal-shows-view-mode",
    ["grid", "mosaic"] as const,
    "grid",
  );
  const layout =
    params.get("layout") === "mosaic"
      ? "mosaic"
      : params.get("layout") === "grid"
        ? "grid"
        : savedLayout;
  const [size, setSize] = usePreference("durtal-shows-grid-size", 5);
  const sortCookie = watchlist
    ? "durtal-shows-watchlist-sort"
    : "durtal-shows-library-sort";
  const [savedOrder] = useState(() => {
    const saved = typeof document === "undefined" ? "" : readCookie(sortCookie);
    const [field, direction] = (saved ?? "").split(":");
    return showOrder(field, direction);
  });
  const { sort, order } =
    params.has("sort") || params.has("order")
      ? showOrder(params.get("sort"), params.get("order"))
      : savedOrder;
  const selected = useMemo(
    () =>
      watchlist
        ? shows.filter((s) => s.statusLabel === "planned" && !s.archived)
        : shows,
    [shows, watchlist],
  );
  const groups = useMemo(
    () =>
      showGroups(selected, collections, watchlist, filters, settings.region),
    [selected, collections, watchlist, filters, settings.region],
  );
  const matches = useMemo(
    () => filterShows(selected, filters, deferredQuery, sort, order),
    [selected, filters, deferredQuery, sort, order],
  );
  const { items, ...pagination } = paginateItems(matches, params);
  const filtered =
    !!deferredQuery || Object.values(filters).some((values) => values.length);

  function update(
    next: ShowFilters,
    field = sort,
    direction = order,
    reset = false,
  ) {
    replaceShowParams((params) => {
      writeFilters(params, next);
      if (reset) params.delete("q");
      params.set("sort", field);
      if (direction === showOrder(field).order) params.delete("order");
      else params.set("order", direction);
    });
  }

  function chooseOrder(next: ReturnType<typeof showOrder>) {
    writeCookie(sortCookie, next.sort + ":" + next.order);
    update(filters, next.sort, next.order);
  }

  if (!selected.length)
    return (
      <FindShows
        title={watchlist ? "Your watchlist is empty" : "No shows yet"}
        description="Save a show to watch later, or start tracking it now."
      />
    );
  return (
    <div className="[&_[id=list-start]]:scroll-mt-20">
      <ShowFilterBar
        label="Show library controls"
        groups={groups}
        sections={[...new Set(groups.map((group) => group.section))]}
        filters={filters}
        onChange={update}
        display={
          <div
            data-view={layout}
            className="col-span-full flex flex-wrap items-center justify-between gap-3 @min-[52rem]:col-span-1 [&_[data-catalogue-view]]:h-8 pointer-coarse:[&_[data-catalogue-view]]:h-11"
          >
            <ViewModeSwitcher
              value={layout}
              availableModes={["grid", "mosaic"]}
              onChange={(mode) => {
                if (mode !== "grid" && mode !== "mosaic") return;
                setLayout(mode);
                replaceShowParams(
                  (next) => next.set("layout", mode),
                  pagination.page,
                );
              }}
            />
            <GridSizeSlider value={size} onChange={setSize} />
          </div>
        }
      >
        <div className="col-span-full min-w-0 @min-[36rem]:col-span-1">
          <SearchField
            value={query}
            list
            onChange={(value) => searchShows(view, value)}
            placeholder="Search titles, people, tags…"
          />
        </div>
        <div data-sort-menu="" className="min-w-0">
          <Select
            floating
            ariaLabel="Sort shows"
            value={sort}
            options={[...showSorts]}
            onChange={(e) => chooseOrder(showOrder(e.target.value))}
          />
        </div>
        <SortDirection
          effectiveOrder={order}
          onReverse={() =>
            chooseOrder({ sort, order: order === "asc" ? "desc" : "asc" })
          }
        />
      </ShowFilterBar>
      <div aria-busy={deferredQuery !== query}>
        <span className="sr-only" role="status">
          {countLabel(matches.length, "show")}
        </span>
        {matches.length ? (
          <PaginatedSection {...pagination} noun="shows">
            <ShowShelf hits={items} sort={sort} layout={layout} size={size} />
          </PaginatedSection>
        ) : (
          <EmptyState
            icon={Search}
            title={filtered ? "No matching shows" : "No active shows"}
            action={
              filtered ? (
                <div className="flex flex-wrap justify-center gap-2">
                  {query.trim() && (
                    <Link
                      prefetch={false}
                      href={href("discover", query)}
                      className={buttonClass()}
                    >
                      <Search strokeWidth={1.5} />
                      Search Discover
                    </Link>
                  )}
                  <Button onClick={() => update({}, sort, order, true)}>
                    Reset search and filters
                  </Button>
                </div>
              ) : (
                <Button
                  onClick={() => update({ ...filters, status: ["archived"] })}
                >
                  View removed shows
                </Button>
              )
            }
          />
        )}
      </div>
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
    <EpisodeList>
      {rows.map(({ show, ep }) => (
        <EpisodeSummary
          key={show.id + "-" + ep.id}
          show={show}
          episode={ep}
          date={ep.airDate}
          today={today}
          hideTitle={
            settings.spoilers &&
            !show.log.events.some((e) => e.episodeId === ep.id)
          }
        />
      ))}
    </EpisodeList>
  );
}
function Calendar() {
  const { today, shows } = useShows();
  const params = useSearchParams();
  const rows = useMemo(
    () =>
      shows
        .filter((s) => !s.archived && s.statusLabel !== "dropped")
        .flatMap((show) =>
          show.episodes
            .filter((ep) => !!ep.airDate && ep.season > 0)
            .map((ep) => ({ show, ep })),
        )
        .sort(
          (a, b) =>
            a.ep.airDate!.localeCompare(b.ep.airDate!) ||
            a.show.title.localeCompare(b.show.title) ||
            a.ep.season - b.ep.season ||
            a.ep.number - b.ep.number,
        ),
    [shows],
  );
  const options = useMemo(
    () => episodeFilters(rows, "month", ({ ep }) => ep.airDate!.slice(0, 7)),
    [rows],
  );
  const filters = selectedEpisodes(params, options);
  const hasFilters = filters.month.length > 0 || filters.show.length > 0;
  const selected = rows.filter(
    ({ show, ep }) =>
      (!filters.show.length || filters.show.includes(String(show.id))) &&
      (filters.month.length
        ? filters.month.includes(ep.airDate!.slice(0, 7))
        : ep.airDate! >= today),
  );
  const groups = new Map<string, Airing[]>();
  for (const item of selected) {
    const key = item.ep.airDate!.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  return (
    <div className="space-y-8">
      {rows.length > 0 && (
        <ShowFilterBar
          label="Release calendar filters"
          groups={options}
          filters={filters}
          onChange={changeEpisodeFilters}
        >
          <p className="text-sm text-fg-secondary" aria-live="polite">
            {filters.month.length
              ? countLabel(selected.length, "episode")
              : "Today and upcoming"}
          </p>
        </ShowFilterBar>
      )}
      {selected.length ? (
        [...groups].map(([key, airings]) => (
          <section key={key}>
            <SectionHeading title={releaseMonth(key)} count={airings.length} />
            <Airings rows={airings} />
          </section>
        ))
      ) : (
        <EmptyState
          icon={CalendarDays}
          title={
            filters.month.length ? "No releases match" : "No upcoming episodes"
          }
          description={
            rows.length
              ? "Pick a month to revisit past releases."
              : "Upcoming air dates appear here as they’re announced."
          }
          action={
            hasFilters && (
              <Button onClick={() => changeEpisodeFilters({})}>
                Clear filters
              </Button>
            )
          }
        />
      )}
    </div>
  );
}
