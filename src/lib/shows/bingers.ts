import { z } from "zod";
import { csvTable } from "@/lib/reading/import/csv";
import { normalize } from "@/lib/harmonization/normalize";
import { initial, requestSchema, type RequestData } from "./tracking";
import type { Show, ShowData } from "./types";

const providerId = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.int().max(2147483647));
const moment = z.iso.datetime({ offset: true });
const item = z.object({
  type: z.enum(["show", "movie"]),
  tmdb_id: providerId,
  tvdb_id: z.string(),
  title: z.string().trim().min(1),
  original_title: z.string(),
  year: z
    .string()
    .regex(/^\d{4}$/)
    .transform(Number),
  favorite: z.enum(["yes", "no"]),
  list_status: z.enum(["watching", "following", "for_later"]),
  added_at: moment,
  stopped_watching_at: z.literal(""),
  hidden_at: z.literal(""),
  for_later_at: z.union([moment, z.literal("")]),
});
const watch = z.object({
  type: z.literal("episode"),
  tmdb_id: providerId,
  tvdb_id: z.string(),
  season_number: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.int().nonnegative()),
  episode_number: providerId,
  plays: z.literal("1"),
  first_watched_at: moment,
  last_watched_at: moment,
});
export type BingersItem = z.output<typeof item> & {
  watches: z.output<typeof watch>[];
};
export type BingersOptions = { bulkDates: boolean; watching: boolean };
export type BingersTables = Record<
  "library" | "watches" | "ratings" | "lists",
  string
>;

/** Refuse unsupported information before planning any writes. Never match by name alone. */
export function readBingers(files: BingersTables) {
  const rows = (name: keyof BingersTables, required: string[]) => {
    const csv = csvTable(files[name], ",", false);
    if (!required.every((h) => csv.headers.includes(h)))
      throw Error("Missing columns in " + name + ".csv");
    return csv.rows;
  };
  if (rows("ratings", ["rating"]).length || rows("lists", ["list_name"]).length)
    throw Error(
      "This archive contains ratings or custom lists. Review these before importing.",
    );
  const entries = new Map<string, BingersItem>();
  for (const [i, row] of rows("library", Object.keys(item.shape)).entries()) {
    const parsed = item.safeParse(row);
    if (!parsed.success) throw Error("Unsupported library row " + (i + 2));
    const v = parsed.data,
      key = v.type + "-" + v.tmdb_id;
    if (entries.has(key)) throw Error("Duplicate library row " + (i + 2));
    entries.set(key, { ...v, watches: [] });
  }
  const seen = new Set<string>();
  for (const [i, row] of rows("watches", Object.keys(watch.shape)).entries()) {
    const parsed = watch.safeParse(row);
    if (!parsed.success)
      throw Error("Unsupported viewing or multiple plays on row " + (i + 2));
    const v = parsed.data,
      show = entries.get("show-" + v.tmdb_id);
    const key = [v.tmdb_id, v.season_number, v.episode_number].join("/");
    if (
      !show ||
      show.tvdb_id !== v.tvdb_id ||
      seen.has(key) ||
      v.first_watched_at !== v.last_watched_at
    )
      throw Error("Conflicting or unlinked viewing on row " + (i + 2));
    seen.add(key);
    show.watches.push(v);
  }
  return [...entries.values()].sort(
    (a, b) => Date.parse(a.added_at) - Date.parse(b.added_at),
  );
}

export function checkTitle(
  entry: BingersItem,
  data: Pick<ShowData, "id" | "year" | "title" | "originalTitle">,
) {
  // Keep sequel numbers intact. A stylized 1 can stand for i inside a word.
  const key = (name: string) =>
    normalize(name.replace(/\s+\((?:\d{4}|[A-Z]{2})\)$/, "")).replace(
      /([a-z])1(?=[a-z])/g,
      "$1i",
    );
  const names = [key(data.title), key(data.originalTitle)].filter(Boolean);
  if (
    entry.tmdb_id !== data.id ||
    entry.year !== data.year ||
    ![entry.title, entry.original_title].some((name) =>
      names.includes(key(name)),
    )
  )
    throw Error("Check title and year for " + entry.type + " " + entry.tmdb_id);
}

/** Bingers sometimes stamps a whole series at the moment it was added. */
function bulkStamp(entry: BingersItem) {
  const first = entry.watches[0]?.first_watched_at;
  return (
    entry.watches.length > 1 &&
    entry.watches.every((w) => w.first_watched_at === first) &&
    Math.abs(Date.parse(first) - Date.parse(entry.added_at)) <= 120000
  );
}

export function planSeries(
  entry: BingersItem,
  data: ShowData,
  saved: Show | undefined,
  today: string,
  options: BingersOptions,
) {
  checkTitle(entry, data);
  const id = entry.tmdb_id;
  if (entry.type !== "show" || (saved && saved.id !== id) || saved?.archived)
    throw Error("Check archived or mismatched series " + id);
  const positions = new Map(
    data.episodes.map((e) => [e.season + "/" + e.number, e]),
  );
  if (positions.size !== data.episodes.length)
    throw Error("Conflicting episode numbers for " + id);
  const datesUnknown = !options.bulkDates && bulkStamp(entry);
  const seen = new Set(saved?.log.events.map((e) => e.episodeId));
  const savedIds = new Set(saved?.log.events.map((e) => e.id));
  const events: Show["log"]["events"] = [];
  let combined = 0,
    existing = 0;
  const source = new Map(
    entry.watches.map((w) => [w.season_number + "/" + w.episode_number, w]),
  );
  for (const w of entry.watches) {
    const prefix = w.season_number + "/",
      key = prefix + w.episode_number;
    const e = positions.get(key);
    if (!e) {
      // A combined broadcast like "Forty (1) / Forty (2)" occupies the
      // first slot. Never shift the rest of the season or invent a rewatch.
      const previous = prefix + (w.episode_number - 1);
      const prev = positions.get(previous);
      if (
        prev &&
        /^(.+) \(1\)\s*\/\s*\1 \(2\)$/i.test(prev.title) &&
        source.get(previous)?.first_watched_at === w.first_watched_at &&
        positions.has(prefix + (w.episode_number + 1))
      ) {
        combined++;
        continue;
      }
      throw Error("Unmatched episode " + id + "/" + key);
    }
    if (
      (e.airDate && e.airDate > today) ||
      w.first_watched_at.slice(0, 10) > today
    )
      throw Error("Future viewing " + id + "/" + key);
    if (seen.has(e.id)) {
      existing++;
      continue;
    }
    const eventId = "bingers-" + id + "-" + e.id;
    if (savedIds.has(eventId)) throw Error("Conflicting event " + eventId);
    events.push({
      id: eventId,
      episodeId: e.id,
      watchedOn: datesUnknown ? null : w.first_watched_at.slice(0, 10),
    });
  }
  const personal = initial(
    "tmdb-" + id,
    entry.watches.length ||
      (options.watching &&
        entry.list_status === "watching" &&
        !entry.for_later_at)
      ? "watching"
      : "planned",
  );
  personal.log.events = events;
  const action = saved
    ? events.length
      ? { type: "history", id, events }
      : null
    : {
        type: "import",
        id,
        backup: {
          id,
          title: data.title,
          personal,
          archived: false,
          favourite: entry.favorite === "yes",
          anathema: false,
          rating: null,
          notes: "",
          tags: [],
          lists: [],
        },
      };
  const request: RequestData | null = action
    ? requestSchema.parse({
        action,
        revision: saved?.revision,
        requestId: crypto.randomUUID(),
      })
    : null;
  return { request, existing, combined, events };
}
