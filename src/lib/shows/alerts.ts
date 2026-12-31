import { addDays } from "@/lib/utils/date";
import { countLabel, formatDate } from "@/lib/utils/format";
import type { Episode, WatchLog } from "./progress";
import type { ShowSettings } from "./types";

interface Broadcast {
  id: number;
  status: string;
  season: number;
  counts?: { season: number; count: number }[];
  episodes: Episode[];
}
interface Tracked {
  id: number;
  title: string;
  archived: boolean;
  log: Pick<WatchLog, "shelf" | "events">;
  status: string;
  seasons: { number: number }[];
  episodes: Episode[];
}
export interface AlertUpdates {
  partial?: boolean;
  series: Broadcast[];
  people: {
    id: number;
    name: string;
    shows: { id: number; title: string; firstAir: string | null }[];
  }[];
}
interface Observation {
  savedStatus: string;
  status: string;
  season: number;
  seen: string[];
}
export interface AlertHistory {
  series: Record<number, Observation>;
  actors: Record<number, number[]>;
  checked?: string;
  attempt?: { stamp: string; count: number; retryAt: number };
  refreshed?: Record<number, string>;
}
interface Notice {
  id: string;
  title: string;
  description: string;
  showId: number;
}
export const emptyAlerts = (): AlertHistory => ({ series: {}, actors: {} });
export function dailyBatch<T>(items: T[], limit: number, today: string) {
  if (items.length <= limit) return items;
  const offset = Math.floor(Date.parse(today) / 86400000) * limit;
  return Array.from(
    { length: limit },
    (_, i) => items[(offset + i) % items.length],
  );
}

/** Prioritise ongoing series, but save one rotating slot for revivals. */
export function scheduleBatch<T extends { ended: boolean }>(
  items: T[],
  today: string,
) {
  const current = items.filter((s) => !s.ended);
  const past = items.filter((s) => s.ended);
  const ongoing = dailyBatch(current, past.length ? 7 : 8, today);
  return [...ongoing, ...dailyBatch(past, 8 - ongoing.length, today)];
}

export function alertCheck(shows: Tracked[], settings: ShowSettings) {
  const params = new URLSearchParams();
  // Up next needs the schedule even when inbox categories are muted.
  if (shows.some((s) => included(s, settings))) {
    params.set("series", "1");
    if (settings.watchlist) params.set("watchlist", "1");
  }
  if (settings.actors) params.set("actors", "1");
  return params.toString();
}

function included(s: Tracked, settings: ShowSettings) {
  return (
    !s.archived &&
    (s.log.shelf === "watching" ||
      (s.log.shelf === "planned" &&
        (settings.watchlist || s.log.events.length > 0)))
  );
}

/**
 * Only a concrete delta justifies a full refresh. The compact provider
 * response cannot replace a timeline: it has at most the latest and next
 * broadcasts. Never treat a missing item in that response as a deletion.
 */
export function changedSchedules(
  shows: Tracked[],
  settings: ShowSettings,
  updates: AlertUpdates,
) {
  const known = new Map(shows.map((s) => [s.id, s]));
  return updates.series.flatMap((live) => {
    const saved = known.get(live.id);
    if (!saved || !included(saved, settings)) return [];
    if (
      live.status !== saved.status ||
      live.season > Math.max(0, ...saved.seasons.map((s) => s.number))
    )
      return [live.id];
    const episodes = new Map(saved.episodes.map((e) => [e.id, e]));
    const counts = new Map<number, number>();
    for (const e of saved.episodes)
      counts.set(e.season, (counts.get(e.season) ?? 0) + 1);
    if (live.counts?.some((s) => s.count > (counts.get(s.season) ?? 0)))
      return [live.id];
    const different = live.episodes.some((e) => {
      if (!e.season || !e.number) return false;
      const old = episodes.get(e.id);
      return (
        !old ||
        e.season !== old.season ||
        e.number !== old.number ||
        (!!e.airDate && old.airDate !== e.airDate)
      );
    });
    return different ? [live.id] : [];
  });
}

function statusChange(status: string, prior: string) {
  if (status === "Canceled" || status === "Cancelled")
    return "The series was cancelled.";
  if (status === "Ended") return "The series has ended.";
  if (
    status === "Returning Series" &&
    ["Ended", "Canceled", "Cancelled"].includes(prior)
  )
    return "The series is returning.";
  return "TMDB now lists this series as " + status.toLowerCase() + ".";
}

/**
 * Advances the device's observations even for disabled categories. Inbox
 * removal never alters this history. The first encounter with each title or
 * favourite actor establishes a quiet baseline, including whole back seasons.
 *
 * A lightweight TMDB check never overwrites the catalogue. Carry the last
 * observed status separately so loading an older saved snapshot cannot
 * announce an imaginary reversal before the viewer refreshes the series.
 */
export function showAlerts(
  shows: Tracked[],
  settings: ShowSettings,
  today: string,
  prior: AlertHistory,
  updates?: AlertUpdates,
) {
  const state: AlertHistory = {
    series: {},
    actors: settings.actors ? { ...prior.actors } : {},
    checked: prior.checked,
    attempt: prior.attempt,
    refreshed: Object.fromEntries(
      Object.entries(prior.refreshed ?? {}).filter(([, day]) => day === today),
    ),
  };
  const notices: Notice[] = [];
  const soon = addDays(today, 7);
  const recent = addDays(today, -14);
  for (const show of shows) {
    const old = prior.series[show.id];
    const live = updates?.series.find((s) => s.id === show.id);
    const status =
      live?.status ??
      (old?.savedStatus === show.status ? old.status : show.status);
    const season = Math.max(
      old?.season ?? 0,
      live?.season ?? 0,
      ...show.seasons.map((s) => s.number),
    );
    const enabled = old && included(show, settings);
    const seen = new Set(old?.seen);
    const emit = (key: string, description: string) => {
      notices.push({
        id: "shows-" + show.id + "-" + key,
        showId: show.id,
        title: show.title,
        description,
      });
    };
    if (old && status !== old.status) {
      const key = "status-" + old.status + "-" + status + "-" + season;
      if (enabled && settings.changes && !seen.has(key))
        emit(key, statusChange(status, old.status));
      seen.add(key);
    }
    if (enabled && settings.announcements && season > old.season)
      emit(
        "season-" + season,
        "Season " + season + " has been listed on TMDB.",
      );
    const watched = new Set(show.log.events.map((e) => e.episodeId));
    const episodes = new Map(show.episodes.map((e) => [e.id, e]));
    for (const episode of live?.episodes ?? [])
      episodes.set(episode.id, episode);
    const aired: Episode[] = [];
    for (const episode of episodes.values()) {
      const { id, airDate, season, number } = episode;
      if (!airDate || !season || !number || airDate < recent || airDate > soon)
        continue;
      const premiere = number === 1;
      const upcoming = airDate > today;
      if (upcoming && !premiere) continue;
      const key = (upcoming ? "soon-" : "aired-") + id;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!enabled || watched.has(id)) continue;
      if (upcoming) {
        if (settings.premieres)
          emit(
            key,
            "Season " + season + " premieres on " + formatDate(airDate) + ".",
          );
      } else if (premiere ? settings.premieres : settings.episodes)
        aired.push(episode);
    }
    // One inbox entry for a whole season released together. Titles and
    // plot details never leak, even after the spoiler preference changes.
    if (aired.length) {
      const first = aired[0];
      emit(
        "aired-" + first.id,
        aired.length > 1
          ? countLabel(aired.length, "new episode") + " have aired."
          : first.number === 1
            ? "Season " + first.season + " has premiered."
            : "Season " +
              first.season +
              ", episode " +
              first.number +
              " has aired.",
      );
    }
    state.series[show.id] = {
      savedStatus: show.status,
      status,
      season,
      seen: [...seen],
    };
  }
  if (settings.actors)
    for (const person of updates?.people ?? []) {
      const before = prior.actors[person.id];
      const seen = new Set(before);
      for (const show of person.shows) {
        if (seen.has(show.id)) continue;
        seen.add(show.id);
        // This records a newly listed role, never a claim about a casting date.
        if (before && (!show.firstAir || show.firstAir >= recent))
          notices.push({
            id: "shows-actor-" + person.id + "-" + show.id,
            showId: show.id,
            title: show.title,
            description: person.name + " has a new cast credit.",
          });
      }
      state.actors[person.id] = [...seen];
    }
  return { state, notices };
}
