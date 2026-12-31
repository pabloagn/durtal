import type { Show, ShowEpisode } from "@/lib/shows/types";
import { CardRating } from "@/components/books/card-status";
import { EpisodeListItem, code, displayDate } from "./common";

/** Same poster inset, line breaks and trailing column on every episode list.
 * Only Diary entries include the owner's review, rating and watch date. */
export function EpisodeSummary({
  show,
  episode,
  date,
  today,
  hideTitle,
  viewing,
}: {
  show: Show;
  episode: ShowEpisode;
  date: string | null;
  today?: string;
  hideTitle?: boolean;
  viewing?: { repeat: boolean };
}) {
  const review = viewing && show.reviews["episode:" + episode.id]?.review;
  const rating = viewing && show.log.episodeRatings[episode.id];
  return (
    <EpisodeListItem show={show} episode={episode}>
      <div className="@container min-w-0 flex-1">
        <div className="flex min-w-0 flex-col gap-1 @min-[23rem]:flex-row @min-[23rem]:items-center @min-[23rem]:gap-4">
          <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
            <p className="type-item-title">{show.title}</p>
            <p className="text-xs text-fg-secondary">
              <span className="whitespace-nowrap tabular-nums">
                {code(episode)}
              </span>
              {!hideTitle && episode.title && " · " + episode.title}
              {!!episode.runtime && (
                <span className="whitespace-nowrap">
                  {" "}
                  · {episode.runtime} min
                </span>
              )}
            </p>
            {review && (
              <p className="line-clamp-2 text-sm text-fg-secondary">{review}</p>
            )}
          </div>
          {(date || rating || viewing?.repeat) && (
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-micro text-fg-secondary @min-[23rem]:flex-col @min-[23rem]:items-end">
              {date && (
                <time dateTime={date}>
                  {date === today ? "Today" : displayDate(date)}
                </time>
              )}
              <CardRating rating={rating} />
              {viewing?.repeat && <span>Rewatch</span>}
            </div>
          )}
        </div>
      </div>
    </EpisodeListItem>
  );
}
