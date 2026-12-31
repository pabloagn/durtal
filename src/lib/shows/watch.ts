import { currentEvents, isAiredEpisode, progress } from "./progress";
import type { Personal, Show, ShowAction, ShowData } from "./types";

export class ShowError extends Error {}

export type WatchAction = Extract<
  ShowAction,
  { type: "watch" | "watchAll" | "undo" }
>;
type Viewing = Pick<
  Personal,
  "log" | "rewatching" | "cycleEventIds" | "quickUndo"
>;
type Schedule = Pick<ShowData, "episodes" | "ended">;

export type WatchReceipt = Pick<
  Show,
  | "id"
  | "title"
  | "workId"
  | "revision"
  | "updatedAt"
  | "archived"
  | "log"
  | "cycleEventIds"
> &
  ReturnType<typeof measure> & { today: string };

export function measure(data: Schedule, p: Viewing, today: string) {
  const state = progress(
    {
      showId: p.log.showId,
      ended: data.ended,
      complete: true,
      episodes: data.episodes,
    },
    { ...p.log, events: currentEvents(p) },
    today,
  );
  const next = data.episodes.find((e) => e.id === state.next?.id) ?? null;
  const upcoming =
    data.episodes.find((e) => e.id === state.upcoming?.id) ?? null;
  const statusLabel: Show["statusLabel"] =
    p.rewatching && state.status === "watching"
      ? ("rewatching" as const)
      : (state.status as Show["statusLabel"]);
  return {
    count: state.count,
    aired: state.aired,
    next,
    upcoming,
    statusLabel,
  };
}

// The browser and the database write both run this exact transition. Copy only
// what changes, even when the full series has thousands of credits or reviews.
export function changeWatch<T extends Viewing>(
  data: Schedule,
  prior: T,
  action: WatchAction,
  requestId: string,
  today: string,
): T {
  const p = {
    ...prior,
    log: { ...prior.log, events: [...prior.log.events] },
    cycleEventIds: prior.cycleEventIds?.slice(),
  };
  delete p.quickUndo;
  const log = p.log;
  switch (action.type) {
    case "watchAll":
    case "watch": {
      const { episodeIds, date, repeat } =
        action.type === "watch"
          ? action
          : {
              episodeIds: data.episodes
                .filter((e) => isAiredEpisode(e, today))
                .map((e) => e.id),
              date: null,
              repeat: false,
            };
      if (action.type === "watchAll") {
        if (!episodeIds.length)
          throw new ShowError("No regular episodes have aired yet.");
        // Resume pauses and drops without starting a new rewatch cycle.
        log.shelf = "watching";
      }
      if (date && date > today)
        throw new ShowError("Choose today or an earlier date.");
      const seen = new Set(currentEvents(p).map((e) => e.episodeId));
      const episodes = new Map(data.episodes.map((e) => [e.id, e]));
      const existing = new Set(log.events.map((e) => e.id));
      for (const episodeId of new Set(episodeIds)) {
        const episode = episodes.get(episodeId);
        if (!episode || (episode.airDate && episode.airDate > today))
          throw new ShowError("Choose an episode that has aired.");
        const id = requestId + "-" + episodeId;
        if (existing.has(id) || (!repeat && seen.has(episodeId))) continue;
        log.events.push({ id, episodeId, watchedOn: date });
        if (p.rewatching) (p.cycleEventIds ??= []).push(id);
      }
      break;
    }
    case "undo": {
      const remove = new Set(action.eventIds);
      if (action.quick) {
        const priorBatch = prior.quickUndo;
        // A quick watch only appends events. Never restore the old shelf for
        // a partial batch, an unrelated viewing or an expired action.
        if (
          !priorBatch ||
          priorBatch.requestId !== action.quick.requestId ||
          remove.size !== action.eventIds.length ||
          log.events.length - priorBatch.previousCount !== remove.size ||
          !log.events
            .slice(priorBatch.previousCount)
            .every((e) => remove.has(e.id))
        )
          throw new ShowError(
            "This watch action changed. Reload before undoing.",
          );
        log.shelf = priorBatch.shelf;
      }
      log.events = log.events.filter((e) => !remove.has(e.id));
      p.cycleEventIds = p.cycleEventIds?.filter((e) => !remove.has(e));
      break;
    }
  }
  return p;
}
