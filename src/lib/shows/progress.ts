import { z } from "zod";
import { HALF_STEPS } from "@/lib/utils/rating";

// IDs are opaque. Silently trimming them can merge unrelated history on import.
const key = z
  .string()
  .min(1)
  .refine((s) => s.trim() === s);
const date = z.iso.date();
const score = z
  .number()
  .refine((n) => (HALF_STEPS as readonly number[]).includes(n));

// A provider may renumber or reorder episodes. Watch events refer only to
// Durtal IDs. An unknown original viewing date stays unknown after import.
export const watchLogSchema = z
  .strictObject({
    version: z.literal(1),
    showId: key,
    shelf: z.enum(["planned", "watching", "paused", "dropped"]),
    showRating: score.nullable(),
    seasonRatings: z.record(key, score),
    episodeRatings: z.record(key, score),
    events: z.array(
      z.strictObject({
        id: key,
        episodeId: key,
        watchedOn: date.nullable(),
      }),
    ),
  })
  .refine(
    (log) =>
      new Set(log.events.map((event) => event.id)).size === log.events.length,
    "Each viewing needs a distinct id",
  );

export type WatchLog = z.infer<typeof watchLogSchema>;
export function currentEvents(p: {
  log: WatchLog;
  rewatching: boolean;
  cycleEventIds?: string[];
}) {
  if (!p.rewatching) return p.log.events;
  const cycle = new Set(p.cycleEventIds);
  return p.log.events.filter((e) => cycle.has(e.id));
}
export interface Episode {
  id: string;
  season: number;
  number: number;
  airDate: string | null;
}
/** Bulk watches and progress use the same air-date and season boundary. */
export function isAiredEpisode(
  episode: Episode,
  today: string,
  includeSpecials = false,
) {
  return (
    (includeSpecials || episode.season > 0) &&
    !!episode.airDate &&
    episode.airDate <= today
  );
}
export interface Schedule {
  showId: string;
  ended: boolean;
  /** Avoid declaring completion from a partially loaded season list. */
  complete: boolean;
  episodes: readonly Episode[];
}

/** Return the earliest gap in broadcast order, even if a later episode was seen. */
export function progress(schedule: Schedule, log: WatchLog, today: string) {
  date.parse(today);
  if (schedule.showId !== log.showId) throw new Error("Mismatched show");
  for (const episode of schedule.episodes) {
    key.parse(episode.id);
    if (episode.airDate !== null) date.parse(episode.airDate);
  }
  if (
    new Set(schedule.episodes.map((e) => e.id)).size !==
    schedule.episodes.length
  )
    throw new Error("Duplicate episode");
  const viewed = new Set(log.events.map((event) => event.episodeId));
  const regular = schedule.episodes
    .filter((e) => e.season > 0)
    .sort((a, b) => a.season - b.season || a.number - b.number);
  const aired = regular.filter((e) => isAiredEpisode(e, today));
  const remaining = aired.filter((e) => !viewed.has(e.id));
  const upcoming = regular
    .filter((e) => e.airDate && e.airDate > today && !viewed.has(e.id))
    .sort((a, b) => a.airDate!.localeCompare(b.airDate!))[0];
  const count = aired.length - remaining.length;
  const allKnown =
    schedule.complete && !regular.some((e) => !e.airDate && !viewed.has(e.id));
  const status =
    log.shelf === "dropped" || log.shelf === "paused"
      ? log.shelf
      : !count
        ? log.shelf
        : remaining.length || !allKnown
          ? "watching"
          : schedule.ended && !upcoming
            ? "finished"
            : "caught-up";
  return {
    status,
    count,
    aired: aired.length,
    next: remaining[0] ?? null,
    upcoming: upcoming ?? null,
    queue: status === "watching" && !!remaining.length,
  };
}

/** No plot, still, or cast from unseen episodes enters the default actor history. */
export function seenRoles(
  personId: string,
  credits: readonly {
    episodeId: string;
    personId: string;
    character: string;
  }[],
  log: WatchLog,
) {
  const watched = new Set(log.events.map((event) => event.episodeId));
  return credits.filter(
    (c) => c.personId === personId && watched.has(c.episodeId),
  );
}

export function watch(
  log: WatchLog,
  event: WatchLog["events"][number],
): WatchLog {
  const existing = log.events.find((e) => e.id === event.id);
  if (existing) {
    if (
      existing.episodeId !== event.episodeId ||
      existing.watchedOn !== event.watchedOn
    )
      throw new Error("Conflicting viewing id");
    return log;
  }
  return watchLogSchema.parse({ ...log, events: [...log.events, event] });
}

export function undoWatch(log: WatchLog, eventId: string): WatchLog {
  return { ...log, events: log.events.filter((event) => event.id !== eventId) };
}
