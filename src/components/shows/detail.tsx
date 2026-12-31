"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderPlus,
  Image as ImageIcon,
  Play,
  RefreshCw,
  Skull,
  Trash2,
} from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { BackToShows } from "./back-to-shows";
import { showNavBar, showNavLink } from "./show-navigation";
import { CapAligned } from "@/components/shared/cap-aligned";
import {
  DetailColumns,
  DetailTitleRow,
  DetailControls,
  RecordPanel,
  RecordGroup,
  RecordFields,
  RecordField,
} from "@/components/shared/detail-layout";
import { EntityActionMenu } from "@/components/shared/entity-action-menu";
import { FadeImage } from "@/components/shared/fade-image";
import { Prose } from "@/components/shared/prose";
import { RatingInput } from "@/components/shared/rating";
import { goToSection } from "@/components/shared/section-rail";
import { SectionHeading } from "@/components/shared/section-heading";
import { MarkToggle } from "@/components/books/mark-toggle";
import { MARKS } from "@/lib/constants/marks";
import { toast } from "@/lib/notifications/toast";
import { countLabel } from "@/lib/utils/format";
import { formatAverageRating } from "@/lib/utils/rating";
import { tmdbScore, popularityLabel } from "@/lib/shows/audience";
import {
  audienceBand,
  regularSeasons,
  showFilterHref,
  showFilterLabel,
  spokenLanguages,
  type ShowFilterKey,
} from "@/lib/shows/library-filters";
import { showImage } from "@/lib/shows/image";
import { artworkStyle } from "@/lib/shows/artwork";
import type { ShowData, Show, Shelf } from "@/lib/shows/types";
import { useShows } from "./provider";
import {
  useLookup,
  ShowRegion,
  LoadingShows,
  LoadError,
  Poster,
  Star,
  AddShow,
  Progress,
  WatchNext,
  labels,
  displayDate,
  code,
} from "./common";
import { ReviewEditor, ArtPicker, Organise, RemoveShow } from "./editors";
import { ShowShelf } from "./cards";
import { WatchAll } from "./watch-all";
import { EpisodeDialog, Episodes } from "./episodes";
import { Credits } from "./credits";

export function ShowDetail({ id }: { id: number }) {
  const { shows, error, libraryError, loading, reload } = useShows();
  const saved = shows.find((s) => s.id === id);
  const preview = useLookup<ShowData>(
    !saved && !loading && !error
      ? "/api/shows/preview/" + id + "?summary=1"
      : null,
  );
  const show = saved ?? preview.data;
  return (
    <>
      <BackToShows />
      {libraryError && (
        <div
          className="mb-4 flex flex-wrap items-center gap-2 text-sm text-fg-secondary"
          role="alert"
        >
          Couldn’t refresh your full library.
          <Button size="sm" onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      {error ? (
        <LoadError error={error} retry={reload} />
      ) : preview.error ? (
        <LoadError error={preview.error} retry={preview.retry} />
      ) : loading || !show ? (
        <LoadingShows />
      ) : (
        <ShowPage key={id} data={show} saved={saved} />
      )}
    </>
  );
}

type FactLink = { hint?: string } & (
  | { key: ShowFilterKey; value: string; label?: string }
  | { href: string; label: string }
);

function factLinks(...items: FactLink[]) {
  if (!items.length) return null;
  return (
    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pointer-coarse:-my-2">
      {items.map((item) => {
        const href =
          "href" in item ? item.href : showFilterHref(item.key, item.value);
        return (
          <Link
            key={href}
            href={href}
            prefetch={false}
            data-tooltip={item.hint}
            className="text-command-ink inline-flex min-w-0 max-w-full items-center [overflow-wrap:anywhere] pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            {"href" in item
              ? item.label
              : (item.label ?? showFilterLabel(item.key, item.value))}
          </Link>
        );
      })}
    </span>
  );
}

function factsFor(key: ShowFilterKey, values: string[]) {
  return [...new Set(values.filter(Boolean))].map((value) => ({ key, value }));
}

type Editor = "poster" | "backdrop" | "review" | "organise" | "remove";
function ShowPage({ data, saved }: { data: ShowData; saved?: Show }) {
  const { act, busy, settings, partial, libraryError } = useShows();
  // On a direct visit or Back the section may not exist until the series
  // loads. The episode guide handles its own season and episode deep links.
  useLayoutEffect(() => {
    const id = location.hash.slice(1);
    if (["overview", "cast", "details", "related"].includes(id))
      document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);
  const [editor, setEditor] = useState<Editor>();
  const [refreshing, setRefreshing] = useState(false);
  const close = () => setEditor(undefined);
  const active = saved && !saved.archived ? saved : undefined;
  const backdrop = showImage(data.backdrop, "wide");
  const seasons = regularSeasons(data);
  const related = data.related.filter((s) => s.id !== data.id);
  const creators = data.credits.filter((c) => c.job === "Creator");
  const score = tmdbScore(data);
  const subtitle: FactLink[] = [];
  if (data.year) subtitle.push({ key: "premiere", value: String(data.year) });
  if (seasons)
    subtitle.push({
      key: "seasons",
      value: String(seasons),
      label: countLabel(seasons, "season"),
    });
  subtitle.push(...factsFor("genre", data.genres.slice(0, 2)));
  if (score != null)
    subtitle.push({
      key: "score",
      value: audienceBand("score", data),
      label: "TMDB " + formatAverageRating(score) + " / 10",
      hint: "Shows with a similar TMDB score",
    });
  const seen = new Set(saved?.log.events.map((e) => e.episodeId));
  const hideCast =
    settings.spoilers &&
    (!active || data.episodes.some((e) => e.season > 0 && !seen.has(e.id)));
  async function refresh() {
    if (busy) return;
    setRefreshing(true);
    try {
      await act({ type: "refresh", id: data.id });
      toast.success("Updated from TMDB");
    } catch {
      /* The provider reports the error and retains the previous version. */
    } finally {
      setRefreshing(false);
    }
  }
  return (
    <article className="mb-10 min-w-0 [&_:focus-visible]:scroll-mt-20">
      <header
        id="overview"
        tabIndex={-1}
        className="relative mb-4 scroll-mt-20 outline-none [--hero-height:clamp(10rem,28vw,21rem)]"
      >
        {!backdrop && (editor === "poster" || editor === "backdrop") && (
          // Measure the future banner even when choosing a first-ever backdrop.
          <div
            data-show-hero
            aria-hidden
            className="invisible absolute inset-x-0 top-0 h-(--hero-height)"
          />
        )}
        {backdrop && (
          <div
            data-show-hero
            className="relative isolate h-(--hero-height) overflow-hidden rounded-t-sm bg-bg-secondary"
          >
            <FadeImage
              key={backdrop}
              src={backdrop}
              alt=""
              loading="eager"
              className="absolute inset-0 -z-20 size-full object-cover"
              style={artworkStyle("backdrop", saved?.backdropFrame)}
              fallback={null}
            />
            <div className="absolute inset-0 -z-10 bg-linear-to-t from-bg-primary via-bg-primary/20 to-transparent" />
            {active && (
              <button
                className="glass-chip absolute right-3 top-3 inline-flex size-9 items-center justify-center rounded-sm text-fg-primary pointer-coarse:size-11"
                aria-label="Change backdrop"
                data-tooltip="Change backdrop"
                onClick={() => setEditor("backdrop")}
              >
                <ImageIcon className="size-4" strokeWidth={1.5} />
              </button>
            )}
          </div>
        )}
        <div className="relative grid grid-cols-[minmax(4.5rem,24%)_minmax(0,1fr)] items-start gap-x-4 gap-y-4 sm:grid-cols-[clamp(8rem,19%,13rem)_minmax(0,1fr)] sm:gap-x-7">
          <div
            className={
              "relative row-start-1 cover-shadow sm:row-span-2 " +
              (backdrop ? "-mt-12 sm:-mt-24 sm:ml-5" : "")
            }
          >
            <Poster hit={saved ?? data} eager />
            {active && (
              <button
                aria-label="Change poster"
                data-tooltip="Change poster"
                className="group absolute inset-0 rounded-sm"
                onClick={() => setEditor("poster")}
              >
                <span className="glass-chip absolute bottom-1 right-1 inline-flex size-7 items-center justify-center rounded-sm text-fg-primary transition-colors group-hover:text-accent-primary pointer-coarse:size-9">
                  <ImageIcon strokeWidth={1.5} className="size-4" />
                </span>
              </button>
            )}
          </div>
          <div className="min-w-0 max-sm:contents sm:space-y-3">
            <DetailTitleRow title={data.title}>
              {active && (
                <DetailControls>
                  <Star show={active} shortcut />
                  <MarkToggle
                    mark={MARKS.poison}
                    icon={Skull}
                    tone="text-accent-red"
                    marked={active.anathema}
                    pending={busy}
                    onToggle={() =>
                      void act({
                        type: "edit",
                        id: data.id,
                        anathema: !active.anathema,
                      }).catch(() => {})
                    }
                  />
                  <EntityActionMenu
                    items={[
                      {
                        label: "Organise show",
                        icon: FolderPlus,
                        onClick: () => setEditor("organise"),
                      },
                      {
                        label: "Change artwork",
                        icon: ImageIcon,
                        onClick: () => setEditor("poster"),
                      },
                      {
                        label: refreshing ? "Refreshing…" : "Refresh from TMDB",
                        icon: RefreshCw,
                        onClick: refresh,
                      },
                      {
                        label: "Remove show",
                        icon: Trash2,
                        variant: "destructive",
                        onClick: () => setEditor("remove"),
                      },
                    ]}
                  />
                </DetailControls>
              )}
            </DetailTitleRow>
            {subtitle.length > 0 && (
              <p className="col-span-full text-xs leading-relaxed text-fg-secondary [overflow-wrap:anywhere]">
                {factLinks(...subtitle)}
              </p>
            )}
          </div>
          <div className="col-span-2 flex flex-wrap items-center gap-2 max-sm:[&>*]:min-w-max max-sm:[&>*]:flex-[1_0_8rem] sm:col-span-1 sm:col-start-2 sm:self-end">
            {active ? (
              <>
                <StatusPicker show={active} />
                <WatchAll hit={active} saved={active} />
                <Button onClick={() => setEditor("organise")}>
                  <FolderPlus strokeWidth={1.5} />
                  Organise
                </Button>
              </>
            ) : (
              <>
                <AddShow hit={data} restore={saved?.archived} />
                {!saved && <AddShow hit={data} start />}
                <WatchAll hit={data} saved={saved} />
                {saved?.archived && (
                  <Button variant="danger" onClick={() => setEditor("remove")}>
                    Delete permanently
                  </Button>
                )}
              </>
            )}
            {data.trailer && (
              <a
                href={data.trailer}
                target="_blank"
                rel="noreferrer"
                className={buttonClass()}
              >
                <Play strokeWidth={1.5} />
                Trailer
              </a>
            )}
            {refreshing && (
              <span role="status" className="text-xs text-fg-secondary">
                Refreshing from TMDB…
              </span>
            )}
          </div>
        </div>
      </header>
      <nav
        aria-label="Show sections"
        className={showNavBar}
        onClick={(event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return;
          const link =
            event.target instanceof Element ? event.target.closest("a") : null;
          if (!link?.hash) return;
          event.preventDefault();
          // A section change should preserve the route state and keep Back
          // one step from the list, regardless of how many sections we visit.
          window.history.replaceState(null, "", link.hash);
          goToSection(link.hash.slice(1));
        }}
      >
        <div className="@container flex items-center justify-between gap-1 sm:justify-start">
          <a
            href="#overview"
            className={showNavLink(false)}
            aria-label="Back to the top"
          >
            <ArrowUp className="size-4" strokeWidth={1.5} />
          </a>
          {active && data.seasons.length > 0 && (
            <a href="#episodes" className={showNavLink(false)}>
              Episodes
            </a>
          )}
          {data.credits.length > 0 && (
            <a
              href="#cast"
              className={showNavLink(false)}
              aria-label="Cast and crew"
            >
              Cast
            </a>
          )}
          <a href="#details" className={showNavLink(false)}>
            Details
          </a>
          {related.length > 0 && (
            <a
              href="#related"
              className={showNavLink(false) + " @max-[22rem]:hidden"}
            >
              Related
            </a>
          )}
        </div>
      </nav>
      <DetailColumns
        record={
          <div id="details" tabIndex={-1} className="scroll-mt-20 outline-none">
            <ShowRecord
              data={data}
              show={active}
              organise={() => setEditor("organise")}
            />
          </div>
        }
      >
        <div className="mb-8 space-y-8">
          {active && (
            <Tracking show={active} onReview={() => setEditor("review")} />
          )}
          {(data.tagline || data.overview || creators.length > 0) && (
            <div className="space-y-3">
              {data.tagline && data.tagline !== data.overview && (
                <Prose className="italic text-fg-secondary [overflow-wrap:anywhere]">
                  {data.tagline}
                </Prose>
              )}
              {data.overview && (
                <Prose className="[overflow-wrap:anywhere]">
                  {data.overview}
                </Prose>
              )}
              {creators.length > 0 && (
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-fg-secondary">
                  Created by
                  {factLinks(
                    ...creators.map(({ id, name }) => ({
                      key: "credit" as const,
                      value: String(id),
                      label: name,
                      hint: "Shows with " + name,
                    })),
                  )}
                </div>
              )}
            </div>
          )}
          {active && <Episodes show={active} />}
          {data.credits.length > 0 && (
            <div id="cast" tabIndex={-1} className="scroll-mt-20 outline-none">
              <Credits credits={data.credits} protectedCast={hideCast} />
            </div>
          )}
        </div>
      </DetailColumns>
      {related.length > 0 && (
        <div id="related" tabIndex={-1} className="scroll-mt-20 outline-none">
          {partial ? (
            !libraryError && <LoadingShows view="results" />
          ) : (
            <ShowShelf title="More like this" hits={related} />
          )}
        </div>
      )}
      {active && editor === "review" && (
        <ReviewEditor
          show={active}
          target={{ key: "show", label: active.title }}
          onClose={close}
        />
      )}
      {active && (editor === "poster" || editor === "backdrop") && (
        <ArtPicker show={active} initial={editor} onClose={close} />
      )}
      {active && editor === "organise" && (
        <Organise show={active} onClose={close} />
      )}
      {saved && editor === "remove" && (
        <RemoveShow show={saved} onClose={close} />
      )}
    </article>
  );
}

function StatusPicker({ show }: { show: Show }) {
  const { act, busy } = useShows();
  const [confirm, setConfirm] = useState(false);
  const options: { shelf: Shelf; label: string }[] = [];
  if (
    show.statusLabel !== "watching" &&
    show.statusLabel !== "rewatching" &&
    show.statusLabel !== "finished" &&
    show.statusLabel !== "caught-up"
  ) {
    options.push({
      shelf: "watching",
      label: show.log.events.length ? "Resume watching" : "Start watching",
    });
  }
  if (!show.log.events.length && show.statusLabel !== "planned")
    options.push({ shelf: "planned", label: "Move to watchlist" });
  if (show.statusLabel !== "paused")
    options.push({ shelf: "paused", label: "Pause" });
  if (show.statusLabel !== "dropped")
    options.push({ shelf: "dropped", label: "Drop show" });
  if (show.log.events.length && (!show.rewatching || show.count === show.aired))
    options.push({ shelf: "rewatching", label: "Start a rewatch" });
  async function move(shelf: Shelf) {
    try {
      await act({ type: "shelf", id: show.id, shelf });
      setConfirm(false);
    } catch {
      /* Retain existing status. */
    }
  }
  return (
    <>
      <DropdownMenu
        align="start"
        trigger={
          <button disabled={busy} className={buttonClass() + " w-full"}>
            {labels[show.statusLabel]}
            <ChevronDown strokeWidth={1.5} />
          </button>
        }
      >
        {options.map((o) => (
          <DropdownMenuItem
            key={o.shelf}
            onClick={() =>
              o.shelf === "rewatching" ? setConfirm(true) : void move(o.shelf)
            }
          >
            {o.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenu>
      {confirm && (
        <Dialog
          open
          title="Start a rewatch?"
          description={show.title}
          onClose={() => setConfirm(false)}
          className="max-w-md"
        >
          <p className="text-sm">
            Progress will start again at the first episode. Your earlier watches
            and ratings will stay in your diary.
          </p>
          <DialogFooter>
            <Button
              variant="ghost"
              data-dismiss
              onClick={() => setConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              busy={busy}
              onClick={() => move("rewatching")}
            >
              Start rewatch
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </>
  );
}

function Tracking({ show, onReview }: { show: Show; onReview: () => void }) {
  const { act, busy, settings } = useShows();
  const [details, setDetails] = useState<string>();
  const episode = details && show.episodes.find((ep) => ep.id === details);
  const review = show.reviews.show?.review ?? "";
  const next = show.next ?? show.upcoming;
  return (
    <section aria-label="Your progress" className="space-y-4">
      <div className="rounded-sm border border-glass-border bg-bg-secondary p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 not-last:mb-3 max-sm:[&>button:last-child:not(:only-child)]:grow">
          {next ? (
            <button
              className="group inline-flex min-h-11 flex-col items-start justify-center gap-1 rounded-sm text-left"
              aria-label={"View " + code(next) + " details"}
              onClick={() => setDetails(next.id)}
            >
              <span className="type-caption flex items-start gap-1">
                {show.next ? "Up next" : "Coming up"}
                <CapAligned height={14}>
                  <ChevronRight
                    className="size-3.5 text-fg-secondary group-hover:text-accent-primary"
                    strokeWidth={1.5}
                  />
                </CapAligned>
              </span>
              <span className="block font-mono text-xs group-hover:text-accent-primary">
                {code(next)}
                {show.next
                  ? next.runtime
                    ? " · " + next.runtime + " min"
                    : ""
                  : " · " + displayDate(next.airDate)}
              </span>
            </button>
          ) : (
            <p className="type-caption">{labels[show.statusLabel]}</p>
          )}
          <WatchNext show={show} />
        </div>
        <Progress show={show} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-3 max-sm:justify-between max-sm:[&>button]:grow sm:gap-x-4">
        <RatingInput
          value={show.rating}
          size={16}
          label="Your show rating"
          disabled={busy}
          onChange={(rating) =>
            void act({
              type: "review",
              id: show.id,
              key: "show",
              rating,
              review,
            }).catch(() => {})
          }
        />
        <Button
          size="sm"
          onClick={onReview}
          aria-label={review ? "Edit review" : "Write a review"}
        >
          <span className="max-sm:hidden">
            {review ? "Edit review" : "Write a review"}
          </span>
          <span className="sm:hidden">Review</span>
        </Button>
      </div>
      {episode && (
        <EpisodeDialog
          key={episode.id}
          show={show}
          ep={episode}
          hide={
            settings.spoilers &&
            !show.log.events.some((event) => event.episodeId === episode.id)
          }
          onClose={() => setDetails(undefined)}
        />
      )}
      {review && (
        <section>
          <SectionHeading title="Your review" />
          <Prose className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {review}
          </Prose>
        </section>
      )}
    </section>
  );
}

function ShowRecord({
  data,
  show,
  organise,
}: {
  data: ShowData;
  show?: Show;
  organise: () => void;
}) {
  const { collections } = useShows();
  const lists = collections.filter((c) => show?.collectionIds.includes(c.id));
  const score = tmdbScore(data);
  const audience: FactLink[] = [];
  if (score != null) {
    const value = audienceBand("score", data);
    audience.push({
      key: "score",
      value,
      label: formatAverageRating(score) + " / 10",
      hint: "TMDB score " + value,
    });
  }
  if (data.votes) {
    const value = audienceBand("votes", data);
    audience.push({
      key: "votes",
      value,
      label: countLabel(data.votes, "vote"),
      hint: "TMDB votes " + value,
    });
  }
  const facts: [string, ReactNode][] = [
    [
      "Original title",
      data.originalTitle !== data.title ? data.originalTitle : null,
    ],
    [
      "Status",
      data.status && factLinks({ key: "broadcast", value: data.status }),
    ],
    [
      "Format",
      data.seriesType &&
        factLinks({ key: "seriesType", value: data.seriesType }),
    ],
    [
      "Premiere",
      data.firstAir &&
        data.year != null &&
        factLinks({
          key: "premiere",
          value: String(data.year),
          label: displayDate(data.firstAir),
          hint: "Premiered in " + data.year,
        }),
    ],
    ["Networks", factLinks(...factsFor("network", data.networks))],
    [
      "Production companies",
      factLinks(...factsFor("company", data.productionCompanies ?? [])),
    ],
    ["Genres", factLinks(...factsFor("genre", data.genres))],
    ["Countries", factLinks(...factsFor("country", data.countries))],
    [
      "Original language",
      data.originalLanguage &&
        factLinks({ key: "language", value: data.originalLanguage }),
    ],
    [
      "Spoken languages",
      factLinks(...factsFor("spoken", spokenLanguages(data))),
    ],
    ["TMDB score", factLinks(...audience)],
    [
      "TMDB popularity",
      data.popularity != null &&
        factLinks({
          href: "/shows?view=library&sort=popularity",
          label: popularityLabel(data.popularity)!,
          hint: "Sort shows by popularity",
        }),
    ],
  ];
  return (
    <RecordPanel>
      {show && (show.notes || show.tags.length > 0 || lists.length > 0) && (
        <RecordGroup
          title="In your library"
          action={
            <button
              className="touch-hit text-command text-xs"
              onClick={organise}
            >
              Edit
            </button>
          }
        >
          <RecordFields>
            {lists.length > 0 && (
              <RecordField label="Collections">
                <div className="flex flex-wrap gap-2">
                  {lists.map((c) => (
                    <Link
                      key={c.id}
                      className="row-chip show-chip"
                      href={showFilterHref("collection", c.id)}
                    >
                      {c.name}
                    </Link>
                  ))}
                </div>
              </RecordField>
            )}
            {show.tags.length > 0 && (
              <RecordField label="Tags">
                <div className="flex flex-wrap gap-2">
                  {show.tags.map((t) => (
                    <Link
                      key={t}
                      className="row-chip show-chip"
                      href={showFilterHref("tag", t)}
                    >
                      #{t}
                    </Link>
                  ))}
                </div>
              </RecordField>
            )}
            {show.notes && (
              <RecordField label="Private notes">
                <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {show.notes}
                </span>
              </RecordField>
            )}
          </RecordFields>
        </RecordGroup>
      )}
      <Availability data={data} />
      <RecordGroup title="Details">
        <RecordFields>
          {facts.map(
            ([label, value]) =>
              value && (
                <RecordField key={label} label={label}>
                  {value}
                </RecordField>
              ),
          )}
        </RecordFields>
      </RecordGroup>
      <RecordGroup title="Links">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {[
            ["TMDB", "https://www.themoviedb.org/tv/" + data.id],
            ["IMDb", data.imdb],
            ["Official site", data.homepage],
          ].map(
            ([label, href]) =>
              href && (
                <a
                  className="text-command-ink inline-flex items-center gap-1 pointer-coarse:min-h-11"
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                >
                  {label}
                  <ExternalLink className="size-3" strokeWidth={1.5} />
                </a>
              ),
          )}
        </div>
      </RecordGroup>
    </RecordPanel>
  );
}

function Availability({ data }: { data: ShowData }) {
  const { settings } = useShows();
  const offer = data.providers[settings.region];
  return (
    <RecordGroup title="Where to watch">
      <div className="mb-3">
        <ShowRegion available={Object.keys(data.providers)} />
      </div>
      {offer ? (
        <RecordFields>
          {(
            [
              ["stream", "Stream"],
              ["rent", "Rent"],
              ["buy", "Buy"],
            ] as const
          ).map(
            ([key, label]) =>
              offer[key].length > 0 && (
                <RecordField key={key} label={label}>
                  {key === "stream"
                    ? factLinks(
                        ...offer.stream.map((name) => ({
                          key: "streaming" as const,
                          value: settings.region + ":" + name,
                          label: name,
                          hint:
                            "Shows streaming on " +
                            name +
                            " in " +
                            settings.region,
                        })),
                      )
                    : offer[key].join(" · ")}
                </RecordField>
              ),
          )}
        </RecordFields>
      ) : (
        <p className="text-xs text-fg-secondary">
          No listings for this region.
        </p>
      )}
      <p className="mt-3 text-xs text-fg-secondary">
        {offer ? (
          <a
            href={offer.link}
            target="_blank"
            rel="noreferrer"
            className="text-command"
          >
            See options via JustWatch
          </a>
        ) : (
          "Availability by JustWatch"
        )}
      </p>
    </RecordGroup>
  );
}
