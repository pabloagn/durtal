import { z } from "zod";
import { csvTable, detectDelimiter } from "@/lib/reading/import/csv";
import { toCSV } from "@/lib/export/delimited";
import { normalizeSearchText } from "@/lib/utils/search-text";
import { backupSchema, backupOf, type RequestData } from "./tracking";
import type { Show, ShowLibrary } from "./types";

const documentSchema = z.strictObject({
  format: z.literal("durtal-shows"),
  version: z.literal(1),
  shows: z.array(backupSchema).max(10000),
});
export function exportShows({
  shows,
  collections,
}: Pick<ShowLibrary, "shows" | "collections">) {
  return JSON.stringify(
    documentSchema.parse({
      format: "durtal-shows",
      version: 1,
      shows: shows.map((s) => backupOf(s, collections)),
    }),
    null,
    2,
  );
}
export function exportViewings(shows: Show[]) {
  return toCSV(
    shows.flatMap((show) => {
      const episodes = new Map(show.episodes.map((e) => [e.id, e]));
      return show.log.events.map((event) => {
        const e = episodes.get(event.episodeId);
        return {
          tmdb_id: show.id,
          show: show.title,
          season: e?.season,
          episode: e?.number,
          watched_on: event.watchedOn,
          event_id: event.id,
        };
      });
    }),
    ["tmdb_id", "show", "season", "episode", "watched_on", "event_id"],
  );
}
type Step = {
  title: string;
  action: Extract<RequestData["action"], { type: "import" | "history" }>;
};
export interface ImportPlan {
  steps: Step[];
  skipped: number;
  unmatched: number;
  viewings: number;
}
const integer = /^\d+$/;
const date = z.iso.date();
function canonicalHeader(s: string) {
  return normalizeSearchText(s).replaceAll(" ", "_");
}
// Preview is local. Import never infers dates, creates ambiguous title matches
// or silently replaces a saved show. Changes are atomic per show.
export function planImport(
  text: string,
  shows: Show[],
  today: string,
): ImportPlan {
  const plan: ImportPlan = { steps: [], skipped: 0, unmatched: 0, viewings: 0 };
  if (text.trimStart().startsWith("{")) {
    const parsed = documentSchema.safeParse(JSON.parse(text.trimStart()));
    if (!parsed.success)
      throw new Error("Choose a Durtal Shows backup or a viewing history CSV.");
    const saved = new Set(shows.map((s) => s.id));
    for (const backup of parsed.data.shows) {
      if (saved.has(backup.id)) {
        plan.skipped++;
        continue;
      }
      saved.add(backup.id);
      plan.steps.push({
        title: backup.title,
        action: { type: "import", id: backup.id, backup },
      });
      plan.viewings += backup.personal.log.events.length;
    }
    return plan;
  }
  const { headers, rows } = csvTable(text, detectDelimiter(text));
  const names = headers.map(canonicalHeader);
  if (
    new Set(names).size !== names.length ||
    !names.some((n) =>
      ["tmdb_id", "show", "series", "title", "show_name"].includes(n),
    ) ||
    !names.some((n) => ["season", "season_number"].includes(n)) ||
    !names.some((n) => ["episode", "episode_number"].includes(n))
  )
    throw new Error(
      "The file needs a show name or TMDB ID, season number and episode number.",
    );
  const active = shows.filter((s) => !s.archived);
  const byId = new Map(active.map((s) => [s.id, s]));
  const byName = new Map<string, Show | null>();
  for (const s of active)
    for (const key of new Set(
      [s.title, s.originalTitle].map(normalizeSearchText),
    ))
      if (key) byName.set(key, byName.has(key) ? null : s);
  const entries = new Map<
    number,
    Extract<Step["action"], { type: "history" }>
  >();
  const eventIds = new Set<string>(),
    pairs = new Set<string>();
  const index = new Map(
    active.map((s) => [
      s.id,
      new Map(s.episodes.map((e) => [e.season + "-" + e.number, e])),
    ]),
  );
  for (const show of active)
    for (const e of show.log.events) {
      eventIds.add(show.id + "-" + e.id);
      pairs.add([show.id, e.episodeId, e.watchedOn].join("/"));
    }
  for (const row of rows) {
    const r = Object.fromEntries(
      headers.map((h, i) => [names[i], row[h].trim()]),
    );
    const s = r.tmdb_id
      ? integer.test(r.tmdb_id) && byId.get(Number(r.tmdb_id))
      : byName.get(
          normalizeSearchText(
            r.show || r.series || r.title || r.show_name || "",
          ),
        );
    const season = r.season || r.season_number,
      number = r.episode || r.episode_number;
    const e =
      s &&
      integer.test(season) &&
      integer.test(number) &&
      index.get(s.id)?.get(Number(season) + "-" + Number(number));
    const when = r.watched_on || r.watched_at || r.watch_date || r.date || null;
    const watchedOn =
      when && z.iso.datetime({ offset: true }).safeParse(when).success
        ? when.slice(0, 10)
        : when;
    if (
      !s ||
      !e ||
      (e.airDate && e.airDate > today) ||
      (watchedOn && (!date.safeParse(watchedOn).success || watchedOn > today))
    ) {
      plan.unmatched++;
      continue;
    }
    const pair = [s.id, e.id, watchedOn].join("/");
    const id = r.event_id || "csv-" + e.id + "-" + (watchedOn ?? "unknown");
    if (!/^[\w.-]{1,120}$/.test(id)) {
      plan.unmatched++;
      continue;
    }
    if (eventIds.has(s.id + "-" + id) || (!r.event_id && pairs.has(pair))) {
      plan.skipped++;
      continue;
    }
    pairs.add(pair);
    eventIds.add(s.id + "-" + id);
    const command = entries.get(s.id) ?? {
      type: "history" as const,
      id: s.id,
      events: [] as Show["log"]["events"],
    };
    command.events.push({ id, episodeId: e.id, watchedOn });
    entries.set(s.id, command);
    plan.viewings++;
  }
  for (const action of entries.values())
    plan.steps.push({ title: byId.get(action.id)!.title, action });
  return plan;
}
