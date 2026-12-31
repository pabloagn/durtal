import { z } from "zod";
import { RATING_SCHEMA } from "@/lib/validations/helpers";
import {
  currentEvents,
  isAiredEpisode,
  progress,
  watchLogSchema,
} from "./progress";
import { imagePath } from "./image";
import type { Personal, Show, ShowData, ShowAction, Shelf } from "./types";

export class ShowError extends Error {}
const rating = RATING_SCHEMA.unwrap();
const text = (limit: number) =>
  z
    .string()
    .max(limit)
    .refine((s) => !s.includes("\0"));
const path = z
  .string()
  .refine((p) => !!imagePath(p))
  .nullable();
const id = z.number().int().positive().max(2147483647);
const position = z.number().min(0).max(100);
const frame = z.strictObject({
  x: position,
  y: position,
  zoom: z.number().min(1).max(3),
});
const shelf = z.enum([
  "planned",
  "watching",
  "paused",
  "dropped",
  "rewatching",
]);
const ids = z.array(z.string().min(1).max(120)).min(1).max(30000);
const tags = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((s) => !s.includes("\0")),
  )
  .max(150);
const key = z.string().regex(/^(show|(season|episode):[0-9]+)$/);
const verdict = z.strictObject({ rating, review: text(10000) });
const simple = z.strictObject({
  type: z.enum(["archive", "restore", "delete", "refresh", "sync"]),
  id,
});
export const commandSchema = z.discriminatedUnion("type", [
  simple,
  z.strictObject({ type: z.literal("add"), id, shelf: shelf.optional() }),
  z.strictObject({ type: z.literal("shelf"), id, shelf }),
  z.strictObject({ type: z.literal("watchAll"), id }),
  z.strictObject({
    type: z.literal("watch"),
    id,
    episodeIds: ids,
    date: z.iso.date().nullable(),
    repeat: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("history"),
    id,
    events: z
      .array(
        z.strictObject({
          id: z.string().regex(/^[\w.-]{1,120}$/),
          episodeId: z.string().regex(/^\d+$/),
          watchedOn: z.iso.date().nullable(),
        }),
      )
      .min(1)
      .max(30000),
  }),
  z
    .strictObject({
      type: z.literal("undo"),
      id,
      eventIds: ids.or(z.tuple([])),
      quick: z.strictObject({ requestId: z.uuid(), revision: id }).optional(),
    })
    .refine((undo) => undo.eventIds.length > 0 || !!undo.quick),
  verdict.extend({ type: z.literal("review"), id, key }),
  z.strictObject({
    type: z.literal("collection"),
    id,
    name: z.string().trim().min(1).max(120),
  }),
  z.strictObject({
    type: z.literal("edit"),
    id,
    favourite: z.boolean().optional(),
    anathema: z.boolean().optional(),
    notes: text(10000).optional(),
    poster: path.optional(),
    backdrop: path.optional(),
    posterFrame: frame.nullish(),
    backdropFrame: frame.nullish(),
    tags: tags.optional(),
    newCollection: z.string().trim().min(1).max(120).optional(),
    collectionIds: z.array(z.uuid()).max(500).optional(),
    originalCollectionIds: z.array(z.uuid()).max(500).optional(),
    originalTags: tags.optional(),
  }),
]);
export const backupSchema = z.strictObject({
  id,
  title: text(500),
  archived: z.boolean(),
  favourite: z.boolean(),
  anathema: z.boolean(),
  rating,
  notes: text(10000),
  tags,
  lists: z.array(z.string().trim().min(1).max(300)).max(500),
  personal: z.strictObject({
    log: watchLogSchema,
    rewatching: z.boolean(),
    cycleEventIds: ids.or(z.tuple([])).optional(),
    reviews: z.record(key, verdict),
    ratings: z.array(z.strictObject({ key, rating, at: z.iso.datetime() })),
    poster: path.optional(),
    backdrop: path.optional(),
    posterFrame: frame.optional(),
    backdropFrame: frame.optional(),
  }),
});
export type Backup = z.infer<typeof backupSchema>;
export const requestSchema = z.strictObject({
  action: z.union([
    commandSchema,
    z.strictObject({ type: z.literal("import"), id, backup: backupSchema }),
  ]),
  revision: z.number().int().positive().optional(),
  requestId: z.uuid(),
});
export type RequestData = z.infer<typeof requestSchema>;
export function initial(workId: string, start: Shelf = "planned"): Personal {
  return {
    log: {
      version: 1,
      showId: workId,
      shelf: start === "rewatching" ? "watching" : start,
      events: [],
      showRating: null,
      episodeRatings: {},
      seasonRatings: {},
    },
    reviews: {},
    ratings: [],
    rewatching: start === "rewatching",
    cycleEventIds: start === "rewatching" ? [] : undefined,
  };
}
export function measure(data: ShowData, p: Personal, today: string) {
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
export function hasTarget(data: ShowData, target: string) {
  const [kind, ref] = target.split(":");
  return (
    target === "show" ||
    (kind === "season" ? data.seasons : data.episodes).some((e) => e.id === ref)
  );
}
export function checkHistory(data: ShowData, p: Personal, today: string) {
  const valid = new Set(data.episodes.map((e) => e.id));
  const seasons = new Set(data.seasons.map((s) => s.id));
  const events = new Set(p.log.events.map((e) => e.id));
  if (
    p.log.events.some(
      (e) => !valid.has(e.episodeId) || (e.watchedOn && e.watchedOn > today),
    ) ||
    p.cycleEventIds?.some((e) => !events.has(e)) ||
    Object.keys(p.log.episodeRatings).some((e) => !valid.has(e)) ||
    Object.keys(p.log.seasonRatings).some((s) => !seasons.has(s)) ||
    [...Object.keys(p.reviews), ...p.ratings.map((r) => r.key)].some(
      (k) => !hasTarget(data, k),
    )
  )
    throw new ShowError(
      "This episode list no longer matches your history. Your saved copy is unchanged.",
    );
}
export function change(
  data: ShowData,
  prior: Personal,
  action: ShowAction,
  requestId: string,
  today: string,
  now: string,
) {
  const p = structuredClone(prior);
  delete p.quickUndo;
  const log = p.log;
  switch (action.type) {
    case "shelf":
      if (action.shelf === "rewatching") {
        if (
          !p.rewatching ||
          measure(data, p, today).count === measure(data, p, today).aired
        )
          p.cycleEventIds = [];
        p.rewatching = true;
        log.shelf = "watching";
      } else {
        log.shelf = action.shelf;
        if (action.shelf === "planned") {
          p.rewatching = false;
          delete p.cycleEventIds;
        }
      }
      break;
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
    case "history": {
      const ids = new Set(log.events.map((e) => e.id));
      const available = new Set(
        data.episodes
          .filter((e) => !e.airDate || e.airDate <= today)
          .map((e) => e.id),
      );
      for (const e of action.events) {
        if (!available.has(e.episodeId) || (e.watchedOn && e.watchedOn > today))
          throw new ShowError("Check the episode and viewing date.");
        if (!ids.has(e.id)) {
          log.events.push(e);
          ids.add(e.id);
        }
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
    case "review": {
      if (!hasTarget(data, action.key))
        throw new ShowError("That item is no longer in this show.");
      const [kind, ref] = action.key.split(":");
      const value = action.rating;
      const old =
        kind === "show"
          ? log.showRating
          : (p.reviews[action.key]?.rating ?? null);
      if (old !== value)
        p.ratings.push({ key: action.key, rating: value, at: now });
      if (kind === "show") log.showRating = value;
      else {
        const group =
          kind === "season" ? log.seasonRatings : log.episodeRatings;
        if (value === null) delete group[ref];
        else group[ref] = value;
      }
      if (value === null && !action.review) delete p.reviews[action.key];
      else p.reviews[action.key] = { rating: value, review: action.review };
      break;
    }
    case "edit":
      for (const field of ["poster", "backdrop"] as const) {
        const value = action[field];
        const key = field === "poster" ? "posterFrame" : "backdropFrame";
        const crop = action[key];
        // A frame belongs to one picture. Choosing a different picture
        // clears its old crop unless the editor supplied a new one.
        if (crop) p[key] = crop;
        else if (
          crop === null ||
          (value !== undefined &&
            (value ?? data[field]) !== (p[field] ?? data[field]))
        )
          delete p[key];
        if (value === undefined) continue;
        if (
          value &&
          value !== data[field] &&
          !data[field === "poster" ? "posters" : "backdrops"].includes(value)
        )
          throw new ShowError("Choose artwork from this show.");
        p[field] = value;
      }
  }
  return p;
}
export function backupOf(
  show: Show,
  collections: { id: string; name: string }[],
): Backup {
  const {
    id,
    title,
    archived,
    favourite,
    anathema,
    rating,
    notes,
    tags,
    log,
    rewatching,
    reviews,
    ratings,
    cycleEventIds,
    customPoster: poster,
    customBackdrop: backdrop,
  } = show;
  return {
    id,
    title,
    archived,
    favourite,
    anathema,
    rating,
    notes,
    tags,
    lists: collections
      .filter((c) => show.collectionIds.includes(c.id))
      .map((c) => c.name),
    personal: {
      log,
      rewatching,
      reviews,
      ratings,
      cycleEventIds,
      posterFrame: show.posterFrame,
      backdropFrame: show.backdropFrame,
      poster,
      backdrop,
    },
  };
}
