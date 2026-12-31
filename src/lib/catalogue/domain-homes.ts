import { getFilms } from "@/lib/actions/films";
import { getPaintings } from "@/lib/actions/paintings";
import { getPerfumes } from "@/lib/actions/perfumes";
import { FILM_SORTS } from "@/lib/validations/films";
import { PAINTING_SORTS } from "@/lib/validations/paintings";
import { PERFUME_SORTS } from "@/lib/validations/perfumes";
import { catalogueDateYears } from "./dates";
import { cache } from "react";
import { batchedRows } from "@/lib/db/read-batch";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { resultRows } from "@/lib/harmonization/store";
import { loadRelatedTiles } from "./related-tiles";
import { WORK_DOMAINS } from "./domains";
import type { WorkKind } from "./kinds";
import { mediaUrl } from "@/lib/s3/media-url";

/** One record on a collection home, whatever its collection. */
export interface DomainTile {
  posterFrame?: import("@/lib/shows/types").ArtworkFrame;
  id: string;
  href: string;
  title: string;
  /** House, director or painter: the people the collection credits first */
  creators: string | null;
  date: string | null;
  imageUrl: string | null;
  /** The picture's main color, for its frame while it loads */
  tone: string | null;
  /** For the card's info row: films, perfumes and paintings have no status yet */
  rating: number | null;
  createdAt: Date;
}

/** The kinds with a generic home; books keep the library at /library. */
export type HomeKind = Exclude<WorkKind, "book">;

function names(people: { name: string | null }[]) {
  const list = people.map((p) => p.name).filter((n): n is string => !!n);
  return list.length ? list.join(", ") : null;
}

function imageUrl(poster: { s3Key: string; thumbnailS3Key: string | null } | null) {
  const key = poster?.thumbnailS3Key ?? poster?.s3Key;
  return key ? mediaUrl(key) : null;
}

/** What every card's info row shows, from a collection's card row */
function cardFields(work: {
  poster: { s3Key: string; thumbnailS3Key: string | null; tone: string | null } | null;
  rating: number | null;
}) {
  return {
    imageUrl: imageUrl(work.poster),
    tone: work.poster?.tone ?? null,
    rating: work.rating,
  };
}

function tile(
  kind: HomeKind,
  work: { id: string; slug: string | null; title: string; createdAt: Date },
  rest: Omit<DomainTile, "id" | "href" | "title" | "createdAt">,
): DomainTile {
  return {
    id: work.id,
    href: `${WORK_DOMAINS[kind].basePath}/${work.slug ?? work.id}`,
    title: work.title,
    createdAt: work.createdAt,
    ...rest,
  };
}

interface HomeQuery {
  sort: string;
  order?: "asc" | "desc";
  limit: number;
  offset: number;
}

/** Each collection's cards as tiles, for the dashboard */
const SOURCES: Record<HomeKind, { list: (query: HomeQuery) => Promise<DomainTile[]> }> = {
  show: {
    list: async ({ limit, offset }) => {
      const recent = resultRows<{ id: string }>(await db.execute(sql`
        select w.id from works w join show_details tv on tv.work_id=w.id
        where not tv.archived order by w.created_at desc, w.id limit ${limit} offset ${offset}`));
      const tiles = await loadRelatedTiles(recent.map(({ id }) => id));
      return recent.flatMap(({ id }) => tiles.get(id) ?? []);
    },
  },
  perfume: {
    list: async (query) =>
      (
        await getPerfumes({
          ...query,
          sort: query.sort as (typeof PERFUME_SORTS)[number],
        })
      ).map((perfume) =>
        tile("perfume", perfume, {
          creators: names(perfume.organizations) ?? names(perfume.perfumers),
          date: catalogueDateYears(perfume.releaseDate),
          ...cardFields(perfume),
        }),
      ),
  },
  film: {
    list: async (query) =>
      (
        await getFilms({
          ...query,
          sort: query.sort as (typeof FILM_SORTS)[number],
        })
      ).map((film) =>
        tile("film", film, {
          creators: names(film.directors),
          date: catalogueDateYears(film.releaseDate),
          ...cardFields(film),
        }),
      ),
  },
  painting: {
    list: async (query) =>
      (
        await getPaintings({
          ...query,
          sort: query.sort as (typeof PAINTING_SORTS)[number],
        })
      ).map((painting) =>
        tile("painting", painting, {
          creators: names(painting.painters),
          date: catalogueDateYears(painting.creationDate),
          ...cardFields(painting),
        }),
      ),
  },
};

/** The newest records of a collection, for the dashboard. */
export function loadRecentTiles(kind: HomeKind, limit: number) {
  return SOURCES[kind].list({ sort: "recent", order: "desc", limit, offset: 0 });
}

/** What the dashboard counts for a collection: its records and its first creators. */
export async function loadDomainCounts(kind: HomeKind) {
  const role = `${kind}.${WORK_DOMAINS[kind].creatorRoles[0]}`;
  const visible = kind === "show"
    ? sql`and exists (select 1 from show_details tv where tv.work_id=w.id and not tv.archived)` : sql``;
  const [row] = resultRows<{ records: number; creators: number }>(
    await db.execute(sql`select
      (select count(*)::int from works w where w.kind = ${kind} ${visible}) as records,
      (select count(distinct c.person_id)::int from work_credits c join works w on w.id = c.work_id
        where w.kind = ${kind} ${visible} and c.role_id = ${role} and c.person_id is not null) as creators`),
  );
  return row;
}

/**
 * Nothing catalogued yet in any collection (SLN-1184): the dashboard
 * shows one empty state in place of its index of zeros. One read per request,
 * shared by the header's Add and the page's body.
 */
export const catalogueIsEmpty = cache(async () => {
  const [row] = await batchedRows<{ empty: boolean }>(sql`select not exists (select 1 from works w where w.kind<>'show' or exists (select 1 from show_details tv where tv.work_id=w.id and not tv.archived)) as empty`);
  return row.empty;
});
