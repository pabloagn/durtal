"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  Eye,
  EyeOff,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { RatingStars } from "@/components/shared/rating";
import { pagerControl } from "@/components/shared/pager-control";
import { ProgressBar } from "@/components/shared/progress-bar";
import { Prose } from "@/components/shared/prose";
import { FadeImage } from "@/components/shared/fade-image";
import { SectionHeading } from "@/components/shared/section-heading";
import { formatAverageRating } from "@/lib/utils/rating";
import { lastPage } from "@/lib/utils/pagination";
import { countLabel } from "@/lib/utils/format";
import { formatDuration } from "@/lib/ebooks/run-text";
import { audienceLabel, tmdbScore } from "@/lib/shows/audience";
import { showImage } from "@/lib/shows/image";
import type { Show, ShowEpisode } from "@/lib/shows/types";
import { useShows } from "./provider";
import { code, currentEvents, displayDate, titleFor } from "./common";
import { ReviewEditor } from "./editors";
import { Credits } from "./credits";
import { watchSelection, type Range } from "./watch-selection";
import {
  seasonChoices,
  seasonLabel,
  SeasonPicker,
  seasonProgress,
} from "./season-picker";

const pageSize = 50;

// Start a long season on the linked episode or the next one to watch. Keep
// the chosen page stable while logging or undoing a watch.
function episodePage(list: ShowEpisode[], target?: ShowEpisode | null) {
  return Math.floor(
    Math.max(
      0,
      list.findIndex((ep) => ep.id === target?.id),
    ) / pageSize,
  );
}

function seasonInfo(list: ShowEpisode[]) {
  const years = list.flatMap((ep) => ep.airDate?.slice(0, 4) ?? []).sort();
  const minutes = list.every((ep) => ep.runtime && ep.runtime > 0)
    ? list.reduce((sum, ep) => sum + (ep.runtime ?? 0), 0)
    : 0;
  return [
    years[0] === years.at(-1) ? years[0] : years[0] + "–" + years.at(-1),
    list.length ? countLabel(list.length, "episode") : "",
    minutes ? formatDuration(minutes * 60) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function Episodes({ show }: { show: Show }) {
  const { settings, today, busy, act } = useShows();
  const requested = useSearchParams().get("episode");
  const fromLink = show.episodes.find((e) => e.id === requested);
  const events = currentEvents(show);
  const byEpisode = new Map(events.map((event) => [event.episodeId, event]));
  const seasons = seasonChoices(show, today, byEpisode);
  const [selected, setSelected] = useState(
    fromLink?.season ?? show.next?.season ?? seasons[0]?.number,
  );
  const [details, setDetails] = useState(fromLink?.id);
  const [bulk, setBulk] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [review, setReview] = useState(false);
  const season = seasons.find((s) => s.number === selected) ?? seasons[0];
  const list = show.episodes.filter((e) => e.season === season?.number);
  const [page, setPage] = useState(() =>
    episodePage(list, fromLink ?? show.next),
  );
  const pages = lastPage(list.length, pageSize);
  const current = Math.min(page, pages - 1);
  const offset = current * pageSize;
  const rows = useRef<HTMLOListElement>(null);
  function moveToPage(next: number) {
    setPage(next);
    requestAnimationFrame(() => {
      rows.current?.querySelector("button")?.focus({ preventScroll: true });
      rows.current?.scrollIntoView({ block: "start" });
    });
  }
  const guide = useRef<HTMLElement>(null);
  const ready = !!season;
  // The route can finish navigating before the asynchronous guide is present.
  useEffect(() => {
    if (ready && !requested && location.hash === "#episodes")
      guide.current?.scrollIntoView({ block: "start" });
  }, [ready, requested]);
  if (!season)
    return (
      <p className="text-sm text-fg-secondary">
        The episode guide hasn’t been announced yet.
      </p>
    );
  const seen = new Set(show.log.events.map((event) => event.episodeId));
  const hidden = (ep: ShowEpisode) =>
    settings.spoilers && !reveal && !seen.has(ep.id);
  const episode = show.episodes.find((e) => e.id === details);
  const seasonKey = "season:" + season.id;
  const target = { key: seasonKey, label: seasonLabel(season.number) };
  const scores = list.flatMap(
    (ep) => show.reviews["episode:" + ep.id]?.rating ?? [],
  );
  const rating = show.reviews[seasonKey];
  const Icon = reveal ? EyeOff : Eye;
  const canLog = seasons.some((s) => s.aired > s.watched);
  const art = showImage(season.poster, "small");
  const info = seasonInfo(list);
  return (
    <section
      ref={guide}
      id="episodes"
      tabIndex={-1}
      className="scroll-mt-20 outline-none"
    >
      <SeasonPicker
        seasons={seasons}
        value={season.number}
        onChange={(number) => {
          setSelected(number);
          setPage(
            episodePage(
              show.episodes.filter((e) => e.season === number),
              show.next,
            ),
          );
          setReveal(false);
        }}
      />
      <div className="my-4 space-y-4">
        <div className="flex items-center gap-4" aria-live="polite">
          {art && (
            <FadeImage
              key={art}
              src={art}
              alt=""
              loading="lazy"
              className="aspect-2/3 w-14 shrink-0 rounded-sm object-cover"
              fallback={null}
            />
          )}
          <div className="min-w-0 flex-1 space-y-2 text-xs text-fg-secondary">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-sm font-medium text-fg-primary [overflow-wrap:anywhere]">
                {season.title || target.label}
              </h3>
              {info && <span className="tabular-nums">{info}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{seasonProgress(season)}</span>
              {rating?.rating && <RatingStars value={rating.rating} />}
              {scores.length > 0 && (
                <span>
                  Your episode average ·{" "}
                  {formatAverageRating(
                    scores.reduce((a, b) => a + b, 0) / scores.length,
                  )}{" "}
                  / 5
                </span>
              )}
            </div>
            {!!season.aired && (
              <ProgressBar
                value={season.watched}
                max={season.aired}
                tone={season.watched === season.aired ? "sage" : "blue"}
                label={seasonProgress(season)}
              />
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:[&>button]:grow">
          {canLog && (
            <Button size="sm" onClick={() => setBulk(true)}>
              <CheckCheck strokeWidth={1.5} />
              Mark episodes watched
            </Button>
          )}
          <Button size="sm" onClick={() => setReview(true)}>
            {rating ? "Edit season review" : "Rate season"}
          </Button>
          {settings.spoilers && list.some((ep) => !seen.has(ep.id)) && (
            <Button
              size="sm"
              aria-pressed={reveal}
              aria-description="Spoilers for unwatched episodes in this season"
              onClick={() => setReveal((v) => !v)}
            >
              <Icon strokeWidth={1.5} />
              {reveal
                ? "Hide titles & thumbnails"
                : "Reveal titles & thumbnails"}
            </Button>
          )}
        </div>
        {season.overview && !list.some(hidden) && (
          <details key={season.id}>
            <summary className="cursor-pointer rounded-sm py-1 text-xs text-fg-secondary hover:text-fg-primary pointer-coarse:py-3">
              Season overview
            </summary>
            <Prose className="mt-2">{season.overview}</Prose>
          </details>
        )}
        {rating?.review && (
          <p className="whitespace-pre-wrap border-l border-glass-border pl-3 text-sm [overflow-wrap:anywhere]">
            {rating.review}
          </p>
        )}
        {pages > 1 && (
          <Select
            ariaLabel="Episode range"
            value={String(current)}
            options={Array.from({ length: pages }, (_, index) => {
              const first = list[index * pageSize].number;
              const last =
                list[Math.min(list.length, (index + 1) * pageSize) - 1].number;
              return {
                value: String(index),
                label:
                  first === last
                    ? "Episode " + first
                    : "Episodes " + first + "–" + last,
              };
            })}
            onChange={(event) => setPage(Number(event.target.value))}
          />
        )}
      </div>
      <ol
        ref={rows}
        start={offset + 1}
        className="scroll-mt-20 divide-y divide-glass-border rounded-sm border border-glass-border empty:hidden"
      >
        {list.slice(offset, offset + pageSize).map((ep) => {
          const previous = byEpisode.get(ep.id);
          const future = !!ep.airDate && ep.airDate > today;
          const protectedEpisode = hidden(ep);
          const src = protectedEpisode ? "" : showImage(ep.still, "small");
          const title = titleFor(ep, protectedEpisode) || titleFor(ep, true);
          const audience = protectedEpisode ? null : tmdbScore(ep);
          const scored = show.reviews["episode:" + ep.id];
          const SeenIcon = previous ? CircleCheck : Circle;
          const action = previous
            ? "Undo latest watch for " + code(ep)
            : "Mark " + code(ep) + " watched";
          return (
            <li
              key={ep.id}
              className="show-inset-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"
            >
              <button
                className="@container flex min-w-0 items-center gap-3 rounded-sm text-left only:col-span-full"
                aria-label={"View " + code(ep) + " · " + title}
                onClick={() => setDetails(ep.id)}
              >
                <div className="relative flex aspect-video w-20 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-bg-tertiary font-mono text-xs text-fg-secondary min-[390px]:w-24 sm:w-28">
                  {src ? (
                    <FadeImage
                      key={src}
                      src={src}
                      srcSet={
                        src + " 1x, " + showImage(ep.still, "poster") + " 2x"
                      }
                      loading="lazy"
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover"
                      fallback={code(ep)}
                    />
                  ) : (
                    <span>E{String(ep.number).padStart(2, "0")}</span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  {ep.id === show.next?.id && (
                    <div className="type-caption text-accent-primary">
                      Up next
                    </div>
                  )}
                  <div className="text-sm [overflow-wrap:anywhere]">
                    {!protectedEpisode && title !== titleFor(ep, true) && (
                      <span className="mr-2 font-mono text-xs text-fg-secondary">
                        {ep.number}
                      </span>
                    )}
                    {title}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-secondary">
                    <span>
                      {ep.airDate
                        ? displayDate(ep.airDate)
                        : "Air date pending"}
                      {ep.runtime && (
                        <span className="whitespace-nowrap">
                          {" "}
                          · {ep.runtime} min
                        </span>
                      )}
                    </span>
                    {scored?.rating && <RatingStars value={scored.rating} />}
                  </div>
                </div>
                {audience != null && (
                  <span
                    data-tooltip={audienceLabel(ep) ?? undefined}
                    className="hidden shrink-0 text-xs tabular-nums text-fg-secondary @min-[30rem]:block"
                  >
                    TMDB {formatAverageRating(audience)}
                  </span>
                )}
              </button>
              {!future && (
                <button
                  className={
                    "inline-flex size-11 shrink-0 items-center justify-center rounded-sm hover:bg-bg-tertiary " +
                    (previous
                      ? "text-accent-sage"
                      : "text-fg-secondary hover:text-fg-primary")
                  }
                  aria-pressed={!!previous}
                  disabled={busy}
                  data-tooltip={action}
                  aria-label={action}
                  onClick={() =>
                    void act(
                      previous
                        ? { type: "undo", id: show.id, eventIds: [previous.id] }
                        : {
                            type: "watch",
                            id: show.id,
                            episodeIds: [ep.id],
                            date: today,
                          },
                    ).catch(() => {})
                  }
                >
                  <SeenIcon className="size-5" strokeWidth={1.5} />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {pages > 1 && (
        <nav
          aria-label="Episode pages"
          className="mt-4 flex items-center justify-between gap-2"
        >
          <button
            className={pagerControl}
            disabled={current === 0}
            onClick={() => moveToPage(current - 1)}
          >
            <ChevronLeft className="size-4" strokeWidth={1.5} /> Previous
          </button>
          <span className="text-xs tabular-nums text-fg-secondary">
            {current + 1} / {pages}
          </span>
          <button
            className={pagerControl}
            disabled={current + 1 === pages}
            onClick={() => moveToPage(current + 1)}
          >
            Next <ChevronRight className="size-4" strokeWidth={1.5} />
          </button>
        </nav>
      )}
      {!list.length && (
        <p className="text-sm text-fg-secondary">
          No episodes announced for this season yet.
        </p>
      )}
      {bulk && (
        <WatchDialog
          show={show}
          season={season.number}
          onClose={() => setBulk(false)}
        />
      )}
      {episode && (
        <EpisodeDialog
          key={episode.id}
          show={show}
          ep={episode}
          hide={hidden(episode)}
          onClose={() => {
            setDetails(undefined);
            if (requested) {
              const url = new URL(location.href);
              url.searchParams.delete("episode");
              window.history.replaceState(null, "", url);
            }
          }}
        />
      )}
      {review && (
        <ReviewEditor
          show={show}
          target={target}
          onClose={() => setReview(false)}
        />
      )}
    </section>
  );
}

type DialogProps = { show: Show; onClose: () => void };
export function EpisodeDialog({
  show,
  ep,
  hide,
  onClose,
}: DialogProps & {
  ep: ShowEpisode;
  hide: boolean;
}) {
  const { act, today, busy } = useShows();
  const [reveal, setReveal] = useState(false);
  const [log, setLog] = useState(false);
  const [review, setReview] = useState(false);
  const hidden = hide && !reveal;
  const key = "episode:" + ep.id;
  const score = show.reviews[key];
  const audience = audienceLabel(ep);
  const title = titleFor(ep, hidden) || titleFor(ep, true);
  const history = show.log.events
    .filter((e) => e.episodeId === ep.id)
    .reverse();
  const current = currentEvents(show).some((e) => e.episodeId === ep.id);
  const src = hidden ? "" : showImage(ep.still, "poster");
  return (
    <Dialog
      open
      title={title}
      description={[
        show.title,
        code(ep).replaceAll(" ", "\u00a0"),
        ep.airDate ? displayDate(ep.airDate) : "",
        ep.runtime ? ep.runtime + "\u00a0min" : "",
      ]
        .filter(Boolean)
        .join(" · ")}
      onClose={onClose}
    >
      <div className="space-y-5">
        {hidden ? (
          <Button onClick={() => setReveal(true)}>
            <Eye strokeWidth={1.5} />
            Reveal episode details
          </Button>
        ) : (
          <>
            {src && (
              <FadeImage
                src={src}
                srcSet={src + " 1x, " + showImage(ep.still, "wide") + " 2x"}
                alt=""
                className="aspect-video w-full rounded-sm object-cover"
                fallback={null}
              />
            )}
            {audience && (
              <p className="text-xs tabular-nums text-fg-secondary">
                TMDB {audience}
              </p>
            )}
            {ep.overview && <Prose>{ep.overview}</Prose>}
          </>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {(!ep.airDate || ep.airDate <= today) && (
            <Button onClick={() => setLog(true)}>
              <Check strokeWidth={1.5} />
              {current ? "Log a rewatch" : "Log watch"}
            </Button>
          )}
          <Button variant="ghost" onClick={() => setReview(true)}>
            {score ? "Edit episode review" : "Rate episode"}
          </Button>
          {score?.rating && <RatingStars value={score.rating} />}
        </div>
        {score?.review && (
          <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
            {score.review}
          </p>
        )}
        {history.length > 0 && (
          <section>
            <SectionHeading
              title="Watch history"
              count={history.length}
              as="h3"
            />
            <ul className="divide-y divide-glass-border">
              {history.map((event) => (
                <li
                  key={event.id}
                  className="flex items-center justify-between gap-3 py-2 text-xs"
                >
                  <span>{displayDate(event.watchedOn)}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void act({
                        type: "undo",
                        id: show.id,
                        eventIds: [event.id],
                      }).catch(() => {})
                    }
                  >
                    <Undo2 strokeWidth={1.5} />
                    Undo
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!hidden && (
          <Credits
            credits={show.credits.filter((c) => c.episodes?.includes(ep.id))}
          />
        )}
      </div>
      {log && (
        <WatchDialog
          show={show}
          season={ep.season}
          single={ep}
          repeat={current}
          onClose={() => setLog(false)}
        />
      )}
      {review && (
        <ReviewEditor
          show={show}
          target={{ key, label: code(ep) + " · " + title }}
          onClose={() => setReview(false)}
        />
      )}
    </Dialog>
  );
}

function WatchDialog({
  show,
  season,
  single,
  repeat,
  onClose,
}: DialogProps & { season: number; single?: ShowEpisode; repeat?: boolean }) {
  const { act, busy, today } = useShows();
  const [range, setRange] = useState<Range>("season");
  const [which, setWhich] = useState(season);
  const [date, setDate] = useState(single ? today : "");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const seen = new Set(currentEvents(show).map((e) => e.episodeId));
  const available = show.episodes
    .filter((ep) => ep.airDate && ep.airDate <= today && !seen.has(ep.id))
    .sort((a, b) => a.season - b.season || a.number - b.number);
  const regular = available.filter((ep) => ep.season > 0);
  const [through, setThrough] = useState(
    regular.findLast((ep) => ep.season === season)?.id ??
      regular.at(-1)?.id ??
      "",
  );
  const selected = single
    ? [single]
    : watchSelection(available, today, seen, range, which, through, picked);
  async function save() {
    if (!selected.length || busy) return;
    try {
      await act({
        type: "watch",
        id: show.id,
        episodeIds: selected.map((e) => e.id),
        date: date || null,
        repeat,
      });
      onClose();
    } catch {
      /* Keep the selection on failure. */
    }
  }
  return (
    <Dialog
      open
      title={
        single
          ? repeat
            ? "Log a rewatch"
            : "Log watch"
          : "Mark episodes watched"
      }
      description={[show.title, single && code(single)]
        .filter(Boolean)
        .join(" · ")}
      onClose={onClose}
      onSave={save}
    >
      <div className="space-y-4">
        {!single && (
          <>
            <Select
              label="Episodes"
              value={range}
              onChange={(e) => setRange(e.target.value as Range)}
              options={[
                { value: "season", label: "One season" },
                { value: "through", label: "Up to and including…" },
                { value: "all", label: "Entire show" },
                { value: "pick", label: "Choose individually" },
              ]}
            />
            {range === "season" && (
              <SeasonPicker
                bulk
                seasons={seasonChoices(show, today, seen)}
                value={which}
                onChange={setWhich}
              />
            )}
            {range === "through" && (
              <Select
                label="Last episode watched"
                value={through}
                options={regular.map((e) => ({ value: e.id, label: code(e) }))}
                onChange={(e) => setThrough(e.target.value)}
              />
            )}
            {range === "pick" && (
              <div className="max-h-52 divide-y divide-glass-border overflow-auto overscroll-contain rounded-sm border border-glass-border">
                {available.map((ep) => (
                  <label
                    key={ep.id}
                    className="flex min-h-8 cursor-pointer items-center gap-3 px-3 py-2 text-xs hover:bg-bg-tertiary pointer-coarse:min-h-11"
                  >
                    <input
                      type="checkbox"
                      checked={picked.has(ep.id)}
                      className="size-4 shrink-0 accent-accent-primary"
                      onChange={() => {
                        const copy = new Set(picked);
                        if (!copy.delete(ep.id)) copy.add(ep.id);
                        setPicked(copy);
                      }}
                    />
                    {code(ep)} · {displayDate(ep.airDate)}
                  </label>
                ))}
              </div>
            )}
            <p
              className="text-xs leading-relaxed text-fg-secondary"
              aria-live="polite"
            >
              {selected.length
                ? countLabel(selected.length, "episode") + " to log."
                : range === "season"
                  ? "No unwatched episodes have aired in this season. Choose another season."
                  : "No episodes selected."}{" "}
              Only aired episodes you haven’t marked this time are included.
              {(range === "through" || range === "all") &&
                " Specials are separate."}
            </p>
          </>
        )}
        <DatePicker
          inline
          label="Watched on"
          max={today}
          value={date}
          onChange={setDate}
          placeholder="Date unknown"
        />
        {date && (
          <Button
            size="sm"
            variant="ghost"
            className="-ml-2.5"
            onClick={() => setDate("")}
          >
            I don’t know the date
          </Button>
        )}
      </div>
      <DialogFooter>
        <Button variant="ghost" data-dismiss onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={!selected.length}
          busy={busy}
          onClick={save}
        >
          {single
            ? "Save watch"
            : selected.length
              ? "Log " + countLabel(selected.length, "episode")
              : "Log episodes"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
