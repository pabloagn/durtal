"use client";

import Link from "next/link";
import { Skull } from "lucide-react";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { WORK_CARD, WORK_CARD_BODY } from "@/components/shared/work-card";
import { CardHeading } from "@/components/shared/card-heading";
import { RatingStars } from "@/components/shared/rating";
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
  const score = tmdbScore(hit);
  const context = metric(hit, saved, sort);
  return (
    <article className={WORK_CARD}>
      <Link
        href={showHref(hit)}
        prefetch={false}
        aria-label={hit.title}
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
          subtitle={
            [hit.year, inLibrary ? labels[saved.statusLabel] : hit.job]
              .filter(Boolean)
              .join(" · ") || undefined
          }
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
                {score == null ? "—" : formatAverageRating(score)}
              </span>
            </span>
            {context && <span>{context}</span>}
          </div>
          {inLibrary ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-micro text-fg-secondary [overflow-wrap:anywhere]">
                {saved.aired ? saved.count + " / " + saved.aired : saved.status}
              </span>
              {saved.rating && <RatingStars value={saved.rating} />}
            </div>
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
}: {
  title?: string;
  hits: Hit[];
  href?: string;
  sort?: ShowSort;
}) {
  const { shows } = useShows();
  if (!hits.length) return null;
  const saved = new Map(shows.map((s) => [s.id, s]));
  const cards = hits.map((hit) => (
    <ShowCard key={hit.id} hit={hit} saved={saved.get(hit.id)} sort={sort} />
  ));
  return title ? (
    <section>
      <HorizontalCarousel title={title} titleHref={href}>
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
}: {
  show: Show;
  lead?: boolean;
}) {
  const { settings } = useShows();
  const next = show.next;
  if (!next) return null;
  const hide =
    settings.spoilers && !show.log.events.some((e) => e.episodeId === next.id);
  const still = !hide && next.still;
  const src = showImage(still || show.backdrop || show.poster, "wide");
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
        (lead && src ? "min-h-72 justify-end sm:min-h-80" : "")
      }
    >
      <div
        className={
          lead
            ? "absolute inset-0 -z-10 overflow-hidden"
            : "relative aspect-video overflow-hidden bg-bg-tertiary"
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
              className="hover:text-fg-heading after:absolute after:inset-0"
              href={showHref(show)}
            >
              {show.title}
            </Link>
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-fg-primary [overflow-wrap:anywhere]">
            <span className="font-mono">{code(next)}</span>
            {!hide && next.title && " · " + titleFor(next, false)}
            {next.runtime ? " · " + next.runtime + " min" : ""}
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
