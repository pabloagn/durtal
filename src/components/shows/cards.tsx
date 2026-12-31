"use client";

import Link from "next/link";
import { Skull } from "lucide-react";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { WORK_CARD, WORK_CARD_BODY } from "@/components/shared/work-card";
import { CardHeading } from "@/components/shared/card-heading";
import { ProgressBar } from "@/components/shared/progress-bar";
import { Mosaic, mosaicPerRow } from "@/components/shared/mosaic";
import { COL_CLASSES } from "@/components/shared/grid-columns";
import { CardRating } from "@/components/books/card-status";
import { FadeImage } from "@/components/shared/fade-image";
import { PhonePairGrid } from "@/components/shared/phone-pair-grid";
import { COVER_BLANK, CoverLetter } from "@/components/books/cover-letter";
import {
  COVER_CHIP,
  COVER_CHIP_ICON,
  COVER_CORNER,
  COVER_CHIP_TONE,
} from "@/components/books/cover-chip";
import { showImage } from "@/lib/shows/image";
import { artworkStyle } from "@/lib/shows/artwork";
import { countLabel } from "@/lib/utils/format";
import { formatAverageRating } from "@/lib/utils/rating";
import { tmdbScore, popularityLabel } from "@/lib/shows/audience";
import { regularSeasons, type ShowSort } from "@/lib/shows/library-filters";
import type { Hit, Show } from "@/lib/shows/types";
import {
  AddShow,
  Poster,
  Star,
  labels,
  showHref,
  Progress,
  WatchNext,
  code,
  displayDate,
  titleFor,
} from "./common";
import { useShows } from "./provider";
import { EpisodeLink, WatchAll } from "./watch-all";

function metric(hit: Hit, saved?: Show, sort?: ShowSort) {
  switch (sort) {
    case "popularity":
      return hit.popularity == null
        ? "No popularity data"
        : "Popularity " + popularityLabel(hit.popularity);
    case "next":
      return saved?.upcoming?.airDate
        ? displayDate(saved.upcoming.airDate)
        : "No date set";
    case "year":
      if (hit.firstAir) return displayDate(hit.firstAir);
      break;
    case "seasons":
      if (saved) return countLabel(regularSeasons(saved), "season");
      break;
    case "aired":
      if (saved) return saved.aired.toLocaleString("en") + " aired";
      break;
  }
  return hit.votes == null ? null : countLabel(hit.votes, "vote");
}

function byline(hit: Hit, saved?: Show) {
  const description = saved
    ? saved.archived
      ? "Removed"
      : labels[saved.statusLabel]
    : hit.job;
  return [hit.year, description].filter(Boolean).join(" · ") || undefined;
}

function CardProgress({ show }: { show: Show }) {
  const label = show.count + " of " + show.aired + " aired episodes watched";
  return (
    <div className="flex min-h-7 w-full flex-col justify-center gap-1 pointer-coarse:min-h-11">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-micro text-fg-secondary">
        <span className="tabular-nums">
          {show.aired ? (
            <>
              <span aria-hidden>
                {show.count} / {show.aired} ep.
              </span>
              <span className="sr-only">{label}</span>
            </>
          ) : (
            "No aired episodes"
          )}
        </span>
        <CardRating rating={show.rating} />
      </div>
      {show.aired > 0 && (
        <ProgressBar
          value={show.count}
          max={show.aired}
          label={label}
          tone={show.count === show.aired ? "sage" : "blue"}
        />
      )}
    </div>
  );
}

export function ShowCard({
  hit,
  saved,
  sort,
}: {
  hit: Hit;
  saved?: Show;
  sort?: ShowSort;
}) {
  const inLibrary = saved && !saved.archived;
  const audience =
    hit.score == null && hit.votes == null && saved ? saved : hit;
  const score = tmdbScore(audience);
  const context = metric(audience, saved, sort);
  return (
    <article className={WORK_CARD}>
      <Link
        href={showHref(hit)}
        prefetch={false}
        aria-label={hit.title}
        data-focus-row=""
        className="absolute inset-0 z-10 rounded-sm"
      />
      <div className="relative cover-shadow">
        <Poster hit={saved ?? hit} />
        {saved?.anathema && (
          <div className={COVER_CORNER.topLeft + " z-20"}>
            <span
              role="img"
              aria-label="Anathema"
              data-tooltip="Anathema"
              className={COVER_CHIP}
            >
              <Skull
                className={COVER_CHIP_ICON + " " + COVER_CHIP_TONE.red}
                strokeWidth={1.5}
              />
            </span>
          </div>
        )}
      </div>
      <div className={WORK_CARD_BODY}>
        <CardHeading
          title={hit.title}
          subtitle={byline(hit, saved)}
          action={inLibrary ? <Star show={saved} /> : undefined}
        />
        <div className="flex flex-col items-start gap-2">
          <div
            data-show-score=""
            className="flex w-full flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-micro tabular-nums text-fg-secondary"
          >
            <span className="whitespace-nowrap">
              TMDB{" "}
              <span className="text-fg-primary">
                {score == null ? (
                  "—"
                ) : (
                  <>
                    {formatAverageRating(score)}
                    <span className="sr-only"> out of 10</span>
                  </>
                )}
              </span>
            </span>
            {context && (
              <span className="text-right [overflow-wrap:anywhere]">
                {context}
              </span>
            )}
          </div>
          {inLibrary ? (
            <CardProgress show={saved} />
          ) : (
            <div className="relative z-20 w-full [&>button]:w-full">
              <AddShow compact hit={hit} restore={saved?.archived} />
            </div>
          )}
          <WatchAll compact inCard hit={hit} saved={saved} />
        </div>
      </div>
    </article>
  );
}

export function ShowShelf({
  title,
  hits,
  href,
  sort,
  layout,
  count,
  size = 5,
}: {
  title?: string;
  hits: Hit[];
  href?: string;
  sort?: ShowSort;
  layout?: "grid" | "mosaic";
  count?: number;
  size?: number;
}) {
  const { shows } = useShows();
  if (!hits.length) return null;
  const saved = new Map(shows.map((s) => [s.id, s]));
  if (layout === "mosaic")
    return (
      <Mosaic
        aspect={2 / 3}
        perRow={mosaicPerRow(size)}
        items={hits.map((hit) => {
          const show = saved.get(hit.id);
          return {
            key: String(hit.id),
            href: showHref(hit),
            title: hit.title,
            subtitle: byline(hit, show),
            aspect: 2 / 3,
            media: <Poster hit={show ?? hit} />,
          };
        })}
      />
    );
  // Home previews link through to the complete, filterable collection.
  // Unlinked shelves (person credits and related shows) keep all their cards.
  const visible = title && href ? hits.slice(0, 12) : hits;
  const cards = visible.map((hit) => (
    <ShowCard key={hit.id} hit={hit} saved={saved.get(hit.id)} sort={sort} />
  ));
  if (layout === "grid")
    return (
      <div className="@container">
        <div
          data-catalogue-grid=""
          data-grid-density={size}
          data-focus-list="shows"
          className={"grid gap-4 " + (COL_CLASSES[size] ?? COL_CLASSES[5])}
        >
          {cards}
        </div>
      </div>
    );
  return title ? (
    <section>
      <HorizontalCarousel
        title={title}
        titleHref={href}
        count={count ?? (href ? hits.length : undefined)}
      >
        {cards.map((card) => (
          <div key={card.key} className="carousel-card">
            {card}
          </div>
        ))}
      </HorizontalCarousel>
    </section>
  ) : (
    <PhonePairGrid endOnFullRow={false}>{cards}</PhonePairGrid>
  );
}

// The next episode gets a single obvious action. Never load a spoiler still
// while protection is on, even under a blur or a CSS overlay.
export function NextCard({
  show,
  lead = false,
  sideBySide = false,
}: {
  show: Show;
  lead?: boolean;
  sideBySide?: boolean;
}) {
  const { settings } = useShows();
  const next = show.next;
  if (!next) return null;
  const hide =
    settings.spoilers && !show.log.events.some((e) => e.episodeId === next.id);
  const still = !hide && next.still;
  const src = showImage(
    still || show.backdrop || show.poster,
    lead ? "wide" : "backdropPreview",
  );
  const fallback = lead ? null : (
    <span className={"absolute inset-0 " + COVER_BLANK}>
      <CoverLetter title={show.title} />
    </span>
  );
  const style = still
    ? { objectPosition: "center 34%" }
    : show.backdrop
      ? artworkStyle("backdrop", show.backdropFrame)
      : artworkStyle("poster", show.posterFrame);
  return (
    <article
      className={
        "relative isolate flex min-w-0 flex-col overflow-hidden rounded-sm border border-glass-border bg-bg-secondary " +
        (lead && src
          ? "min-h-72 justify-end sm:min-h-80"
          : sideBySide
            ? "@min-[38rem]:flex-row"
            : "")
      }
    >
      <div
        className={
          lead
            ? "absolute inset-0 -z-10 overflow-hidden"
            : "relative aspect-video overflow-hidden bg-bg-tertiary" +
              (sideBySide ? " @min-[38rem]:w-2/5" : "")
        }
      >
        {src ? (
          <FadeImage
            src={src}
            alt=""
            fallback={fallback}
            loading={lead ? "eager" : "lazy"}
            className="absolute inset-0 h-full w-full object-cover"
            style={style}
          />
        ) : (
          fallback
        )}
        {lead && (
          <div className="absolute inset-0 bg-linear-to-t from-bg-primary via-bg-primary/95 via-65% to-transparent min-[900px]:bg-linear-to-r min-[900px]:via-bg-primary/85 min-[900px]:via-50%" />
        )}
      </div>
      <div
        className={
          lead
            ? "w-full max-w-lg space-y-4 p-4 sm:p-8" +
              (src ? " mt-24 min-[900px]:mt-0" : "")
            : "flex flex-1 flex-col gap-3 p-4"
        }
      >
        <div>
          <div className="type-caption">
            {show.statusLabel === "planned"
              ? "From your watchlist"
              : labels[show.statusLabel]}
          </div>
          <h3
            className={
              (lead ? "type-section-title" : "type-item-title") +
              " mt-1 [overflow-wrap:anywhere]"
            }
          >
            <Link
              prefetch={false}
              className="hover:text-fg-heading after:absolute after:inset-0"
              href={showHref(show)}
            >
              {show.title}
            </Link>
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-fg-primary [overflow-wrap:anywhere]">
            <span className="font-mono">{code(next)}</span>
            {!hide && next.title && " · " + titleFor(next, false)}
            {next.runtime ? (
              <span className="whitespace-nowrap"> · {next.runtime} min</span>
            ) : (
              ""
            )}
          </p>
        </div>
        <div className="mt-auto space-y-4">
          <Progress show={show} />
          <div className="relative z-10 flex w-fit max-w-full flex-wrap items-center gap-2 max-[374px]:w-full max-[374px]:[&>*]:w-full">
            <WatchNext show={show} />
            {lead && <EpisodeLink show={show} />}
          </div>
        </div>
      </div>
    </article>
  );
}
