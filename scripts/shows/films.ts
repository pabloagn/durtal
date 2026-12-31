import { randomUUID } from "node:crypto";
import { z } from "zod";
import { fileRow, type Row } from "@/lib/interchange/columns";
import { table } from "@/lib/interchange/tables";
import {
  INTERCHANGE_FORMAT,
  INTERCHANGE_VERSION,
  readRecord,
  type InterchangeDocument,
  type InterchangeRecord,
} from "@/lib/interchange/format";
import { normalize } from "@/lib/harmonization/normalize";
import { slugify } from "@/lib/utils/slugify";
import { checkTitle, type BingersItem } from "@/lib/shows/bingers";

const movie = z.object({
  id: z.int().positive(),
  title: z.string().min(1),
  original_title: z.string(),
  release_date: z.iso.date(),
  overview: z.string().optional(),
  runtime: z.int().nonnegative().nullish(),
  imdb_id: z
    .string()
    .regex(/^tt\d+$/)
    .nullish(),
});

// A film uses the same versioned import document and dry run as a book.
// Build only the sections supplied by Bingers and the verified movie lookup.
function row(name: string, values: Row) {
  return fileRow(table(name).shape, values);
}
export function filmRecord(
  entry: BingersItem,
  response: unknown,
): InterchangeRecord {
  if (entry.type !== "movie" || entry.list_status !== "following")
    throw Error("Unsupported film state");
  const film = movie.parse(response),
    [year, month, day] = film.release_date.split("-").map(Number);
  checkTitle(entry, {
    id: film.id,
    year,
    title: film.title,
    originalTitle: film.original_title,
  });
  const id = randomUUID(),
    date = randomUUID(),
    title = film.title;
  const timestamps = { created_at: entry.added_at, updated_at: entry.added_at };
  const identifier = (provider: string, external_id: string) =>
    row("catalogue_identifiers", {
      id: randomUUID(),
      entity_kind: "film",
      work_id: id,
      provider,
      external_id,
      created_at: entry.added_at,
    });
  const record: InterchangeRecord = {
    domain: "film",
    id,
    title,
    sections: {
      identity: {
        works: [
          row("works", {
            id,
            kind: "film",
            title,
            slug: (slugify(title) || "film") + "-tmdb-" + film.id,
            description: film.overview || null,
            metadata_source: "tmdb",
            metadata_source_id: String(film.id),
            is_anthology: false,
            is_favourite: entry.favorite === "yes",
            is_poison: false,
            catalogue_status: "tracked",
            acquisition_priority: "none",
            is_rare: false,
            ...timestamps,
          }),
        ],
        film_details: [
          row("film_details", {
            work_id: id,
            release_date_id: date,
            original_title:
              film.original_title !== title
                ? film.original_title || null
                : null,
          }),
        ],
      },
      dates: {
        catalogue_dates: [
          row("catalogue_dates", {
            id: date,
            precision: "day",
            start_year: year,
            start_month: month,
            start_day: day,
            approximate: false,
          }),
        ],
      },
      sources: {
        catalogue_identifiers: [
          identifier("tmdb", String(film.id)),
          ...(film.imdb_id ? [identifier("imdb", film.imdb_id)] : []),
        ],
      },
      ...(film.runtime
        ? {
            realizations: {
              film_versions: [
                row("film_versions", {
                  id: randomUUID(),
                  work_id: id,
                  runtime_seconds: film.runtime * 60,
                  sort_order: 0,
                  ...timestamps,
                }),
              ],
            },
          }
        : {}),
    },
  };
  const checked = readRecord(record, 0);
  if (!checked.ok) throw Error(checked.problems.join(", "));
  return record;
}
export function missingMovies(
  movies: BingersItem[],
  saved: InterchangeRecord[],
) {
  const ids = new Set<string>();
  for (const r of saved) {
    for (const ref of r.sections.sources?.catalogue_identifiers ?? [])
      if (ref.provider === "tmdb" && ref.entity_kind === "film")
        ids.add(String(ref.external_id));
    const work = r.sections.identity?.works[0];
    if (work?.metadata_source === "tmdb")
      ids.add(String(work.metadata_source_id));
  }
  return movies.filter((entry) => {
    if (ids.has(String(entry.tmdb_id))) return false;
    if (saved.some((r) => normalize(entry.title) === normalize(r.title)))
      throw Error(
        "Review an existing film with the same title as TMDB " + entry.tmdb_id,
      );
    return true;
  });
}
export function filmDocument(
  records: InterchangeRecord[],
): InterchangeDocument {
  return {
    format: INTERCHANGE_FORMAT,
    version: INTERCHANGE_VERSION,
    exportedAt: new Date().toISOString(),
    records,
    shared: {},
  };
}
