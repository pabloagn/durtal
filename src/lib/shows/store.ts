import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { atomic } from "@/lib/db/atomic";
import { readTogether } from "@/lib/db/read-together";
import { uuidArraySql } from "@/lib/db/sql-arrays";
import {
  catalogueIdentifiers,
  collections,
  showDetails,
  works,
} from "@/lib/db/schema";
import { curationQueries } from "@/lib/catalogue/curation-store";
import { assertSql } from "@/lib/harmonization/store";
import { slugify } from "@/lib/utils/slugify";
import { todayLocal } from "@/lib/utils/date";
import { creditStatements, showPeopleQuery, withPeople } from "./people";
import { fetchShow } from "./provider";
import { rowSnapshot } from "./row-snapshot";
import {
  change,
  checkHistory,
  initial,
  measure,
  ShowError,
  type RequestData,
} from "./tracking";
import type { Personal, Show, ShowData, ShowLibrary } from "./types";
import type { WatchReceipt } from "./watch";

type Db = typeof db;
// A single owner and database per process. On subsequent list requests Postgres
// can omit the large snapshots it has already sent. Check both row versions,
// including changes made outside Shows. Lists and keywords are read every time.
const rowVersion = sql<string>`concat_ws(':', ${showDetails.revision},
  ${showDetails}.xmin::text, ${works}.xmin::text)`;
// Older imports already have these fields in the private TMDB snapshot.
// Extract the small allowlist once, without returning the raw response
// or fetching the series again. New, projected fields take precedence.
const showProjection = sql<ShowData>`(
        select jsonb_strip_nulls(jsonb_build_object(
          'votes', vote_count, 'popularity', popularity, 'firstAir', first_air_date,
          'originalLanguage', original_language, 'seriesType', type,
          'tagline', nullif(btrim(tagline), ''),
          'productionCompanies', (
            select jsonb_agg(distinct btrim(c->>'name'))
            from jsonb_array_elements(case when jsonb_typeof(production_companies) = 'array'
              then production_companies else '[]'::jsonb end) c
            where nullif(btrim(c->>'name'), '') is not null
          )
        ))
        from jsonb_to_record(${showDetails.data} #> '{extra,details}') as details(
          vote_count jsonb, popularity jsonb, first_air_date text, original_language text, type text,
          tagline text, production_companies jsonb
        )
      ) || (${showDetails.data} - 'extra')`;

// Project a changed row before it crosses the network. Keep the episode
// stills and text until measure() has identified next and upcoming. Unpack
// the provider snapshot once, even when the planner can flatten subqueries.
const listProjection = sql<ShowData>`(
  select (tv.data - array['posters','backdrops','credits','related','providers']) ||
    jsonb_build_object(
      'posters', '[]'::jsonb, 'backdrops', '[]'::jsonb,
      'credits', coalesce((
        select json_agg(c) from jsonb_to_recordset(tv.data->'credits')
          c(id integer, name text, job text, episodes jsonb)
      ), '[]'::json),
      'related', coalesce((
        select json_agg(hit) from (
          select hit from jsonb_array_elements(tv.data->'related') as hits(hit) limit 12
        ) first_hits
      ), '[]'::json),
      'providers', coalesce((
        select json_object_agg(region, json_build_object('stream', offer->'stream'))
        from jsonb_each(tv.data->'providers') as offers(region, offer)
      ), '{}'::json)
    )
  from (select ${showProjection} as data offset 0) tv
)`;

// Watch transitions need the episode schedule, never the raw provider
// payload or the cast, galleries, recommendations and regional offers.
const watchProjection = sql<ShowData>`(
  ${showDetails.data} - array['extra','credits','posters','backdrops','related','providers']
) || '{"credits":[],"posters":[],"backdrops":[],"related":[],"providers":{}}'::jsonb`;

function selectShows(d: Db, id?: number, known?: string, fields = showProjection) {
  const unchanged = known
    ? sql`(${known}::jsonb ->> ${works.id}::text) = ${rowVersion}`
    : null;
  const projection = unchanged
    ? sql<ShowData>`case when ${unchanged} then null else ${fields} end`
    : fields;
  return d
    .select({
      workId: works.id,
      slug: works.slug,
      title: works.title,
      updatedAt: works.updatedAt,
      favourite: works.isFavourite,
      anathema: works.isPoison,
      rating: works.rating,
      notes: works.notes,
      archived: showDetails.archived,
      personal: unchanged
        ? sql<Personal>`case when ${unchanged} then null else ${showDetails.personal} end`
        : showDetails.personal,
      rowVersion,
      revision: showDetails.revision,
      data: projection,
      tags: sql<
        string[]
      >`coalesce((select json_agg(k.name order by k.name) from keywords k join work_keywords wk on k.id=wk.keyword_id where wk.work_id=${works.id}),'[]'::json)`,
      collectionIds: sql<
        string[]
      >`coalesce((select json_agg(c.collection_id order by c.collection_id) from collection_works c where c.work_id=${works.id}),'[]'::json)`,
    })
    .from(showDetails)
    .innerJoin(works, eq(showDetails.workId, works.id))
    .where(
      and(eq(works.kind, "show"), id ? eq(showDetails.tmdbId, id) : undefined),
    )
    .orderBy(sql`${works.updatedAt} desc,${works.id}`);
}
type Row = Awaited<ReturnType<typeof selectShows>>[number];

function present(row: Row, today: string, full: boolean): Show {
  const { personal, data, rowVersion: _rowVersion, ...fields } = row;
  const { log, quickUndo: _quickUndo, ...fieldsOfViewer } = personal;
  const projected = measure(data, personal, today);
  const credits = full
    ? data.credits
    : data.credits.map(({ id, name, job, episodes }) => ({
        id,
        name,
        job,
        episodes: episodes ?? undefined,
        photo: null,
      }));
  const light = full
    ? {}
    : {
        posters: [],
        backdrops: [],
        providers: {},
        related: data.related.slice(0, 12),
        seasons: data.seasons.map((s) => ({ ...s, overview: "" })),
        episodes: data.episodes.map((e) => ({
          ...e,
          overview: "",
          still: null,
        })),
      };
  return {
    ...data,
    ...fields,
    ...fieldsOfViewer,
    ...light,
    ...projected,
    credits,
    log: { ...log, showRating: row.rating },
    regions: Object.keys(data.providers),
    streaming: Object.fromEntries(
      Object.entries(data.providers)
        .filter(([, offer]) => offer.stream.length)
        .map(([region, offer]) => [region, offer.stream]),
    ),
    defaultPoster: data.poster,
    defaultBackdrop: data.backdrop,
    customPoster: personal.poster,
    customBackdrop: personal.backdrop,
    slug: row.slug ?? row.workId,
    notes: row.notes ?? "",
    poster: personal.poster ?? data.poster,
    backdrop: personal.backdrop ?? data.backdrop,
    updatedAt: row.updatedAt.toISOString(),
  };
}
function selectLists(d: Db) {
  return d
    .select({ id: collections.id, name: collections.name })
    .from(collections)
    .orderBy(collections.name, collections.id);
}

export async function library(
  detail?: number,
  only?: number,
): Promise<ShowLibrary> {
  const today = todayLocal();
  const [shows, lists, people] = detail
    ? await readTogether((d) => [selectShows(d, only), selectLists(d), showPeopleQuery(detail)] as const)
    : await readTogether((d) => [selectShows(d, only), selectLists(d)] as const);
  const presented = shows.map((row) => present(row, today, row.data.id === detail));
  const full = presented.find((show) => show.id === detail);
  if (full) full.credits = await withPeople(full.credits, people);
  return {
    shows: presented,
    collections: lists,
    today,
  };
}

const summaries = rowSnapshot<Show>(500);

/** Only cache summaries. A detail's linked portraits must always be current.
 * Keep the reference captured for this request, even if another tab saves
 * while the query is running. The DB decides which snapshots can be reused. */
export async function librarySummary(today = todayLocal()) {
  const snapshot = summaries(today);
  const [rows, lists] = await readTogether((d) =>
    [selectShows(d, undefined, snapshot.versions, listProjection), selectLists(d)] as const,
  );
  const versions = createHash("sha256").update(JSON.stringify(["shows-v1", today, lists]));
  const shows = rows.map((row) => {
    const { workId, rowVersion, tags, collectionIds } = row;
    versions.update(JSON.stringify([workId, rowVersion, tags, collectionIds]));
    const show = snapshot.read(workId, rowVersion, row.data == null ? null : present(row, today, false));
    return { ...show, tags, collectionIds };
  });
  snapshot.finish();
  return {
    library: { today, collections: lists, shows },
    etag: `W/"${versions.digest("base64url")}"`,
  };
}

function tagStatements(d: Db, workId: string, tags: string[]) {
  const names = [...new Set(tags)];
  const rows = names.map((name) => ({
    id: randomUUID(),
    name,
    slug: (slugify(name) || "tag") + "-" + randomUUID().slice(0, 10),
  }));
  return [
    d.execute(sql`delete from work_keywords where work_id=${workId}::uuid`),
    ...(rows.length
      ? [
          d.execute(
            sql`insert into keywords(id,name,slug) select id,name,slug from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as x(id uuid,name text,slug text) on conflict(name) do nothing`,
          ),
          d.execute(
            sql`insert into work_keywords(work_id,keyword_id) select ${workId}::uuid,id from keywords where name in (select jsonb_array_elements_text(${JSON.stringify(names)}::jsonb))`,
          ),
        ]
      : []),
  ];
}
function listStatements(d: Db, workId: string, ids: string[], replace = true) {
  const typed = uuidArraySql([...new Set(ids)]);
  return [
    ...(replace
      ? [
          d.execute(
            sql`delete from collection_works where work_id=${workId}::uuid and not (collection_id=any(${typed}))`,
          ),
        ]
      : []),
    ...(ids.length
      ? [
          d.execute(sql`insert into collection_works(collection_id,work_id,sort_order)
 select c.id,${workId}::uuid,1+greatest(coalesce((select max(sort_order) from collection_works where collection_id=c.id),-1),coalesce((select max(sort_order) from collection_editions where collection_id=c.id),-1))
 from unnest(${typed}) as c(id) on conflict do nothing`),
        ]
      : []),
  ];
}

export async function saveShow(
  { action, revision, requestId }: RequestData,
  load: typeof fetchShow = fetchShow,
) {
  const viewing = action.type === "watch" || action.type === "watchAll" || action.type === "undo";
  const [row] = await selectShows(db, action.id, undefined, viewing ? watchProjection : showProjection);
  const now = new Date(),
    today = todayLocal(now);
  if (action.type === "import" && action.backup.id !== action.id)
    throw new ShowError("This backup belongs to a different show.");
  if (!row) {
    if (
      action.type !== "add" &&
      action.type !== "import" &&
      action.type !== "watchAll"
    )
      throw new ShowError("Add this show first.");
    if (action.type === "watchAll" && revision !== undefined)
      throw new ShowError(
        "This show changed elsewhere. Reload before editing.",
      );
    const data = await load(action.id);
    if (data.id !== action.id)
      throw new ShowError("The returned show did not match.");
    const workId = randomUUID(),
      slug = "tmdb-" + action.id;
    const backup = action.type === "import" ? action.backup : undefined;
    const seed: Personal = backup
      ? structuredClone(backup.personal)
      : initial(workId, action.type === "add" ? action.shelf : undefined);
    seed.log.showId = workId;
    // Build the complete history before inserting any work or People rows.
    const personal =
      action.type === "watchAll"
        ? change(data, seed, action, requestId, today, now.toISOString())
        : seed;
    if (action.type === "watchAll")
      personal.quickUndo = {
        requestId,
        shelf: "watching",
        archived: false,
        previousCount: 0,
      };
    checkHistory(data, personal, today);
    const lists = backup?.lists.length
      ? await db
          .select({ id: collections.id, name: collections.name })
          .from(collections)
      : [];
    const newLists = [...new Set(backup?.lists ?? [])].map(
      (name) =>
        lists.find((l) => l.name === name) ?? { id: randomUUID(), name },
    );
    const create = newLists.filter((l) => !lists.includes(l));
    await atomic((d) => [
      d.insert(works).values({
        id: workId,
        slug,
        title: data.title,
        originalTitle:
          data.originalTitle.trim() && data.originalTitle !== data.title
            ? data.originalTitle.trim()
            : null,
        kind: "show",
        originalLanguage: null,
        originalYear: data.year,
        description: data.overview,
        metadataSource: "tmdb",
        metadataSourceId: String(data.id),
        rating: backup?.rating,
        notes: backup?.notes,
        isFavourite: backup?.favourite,
        isPoison: backup?.anathema,
      }),
      d.insert(showDetails).values({
        workId,
        tmdbId: data.id,
        data,
        personal,
        archived: backup?.archived,
      }),
      d.insert(catalogueIdentifiers).values({
        workId,
        entityKind: "show",
        provider: "tmdb",
        externalId: String(data.id),
      }),
      ...creditStatements(workId, data.credits, d),
      ...(create.length ? [d.insert(collections).values(create)] : []),
      ...listStatements(
        d,
        workId,
        newLists.map((l) => l.id),
        false,
      ),
      ...(backup?.tags.length ? tagStatements(d, workId, backup.tags) : []),
    ]);
    return;
  }
  if (action.type === "import")
    throw new ShowError("Already saved. Imports never overwrite a show.");
  if (action.type === "add" && !row.archived) return;
  const quickUndo = action.type === "undo" ? action.quick : undefined;
  if (
    (row.revision !== revision && action.type !== "add") ||
    (quickUndo && quickUndo.revision !== row.revision)
  )
    throw new ShowError("This show changed elsewhere. Reload before editing.");
  if (
    row.archived &&
    !["restore", "add", "watchAll", "delete"].includes(action.type)
  )
    throw new ShowError("Restore this show first.");
  if (action.type === "delete" && !row.archived)
    throw new ShowError(
      "Remove the show from your library before deleting its history.",
    );
  const { workId } = row;
  const refresh = action.type === "refresh" || action.type === "sync";
  const data = refresh ? await load(action.id, { refresh: true }) : row.data;
  const personal = change(
    row.data,
    { ...row.personal, log: { ...row.personal.log, showRating: row.rating } },
    action,
    requestId,
    today,
    now.toISOString(),
  );
  if (data.id !== action.id)
    throw new ShowError("The returned show did not match.");
  // A watch changes no artwork, links or metadata. Acknowledge it from the
  // committed input rather than reading the show, lists and all people again.
  const receipt = (saved: boolean): WatchReceipt => ({
    id: action.id,
    title: row.title,
    workId,
    revision: row.revision + Number(saved),
    updatedAt: (saved ? now : row.updatedAt).toISOString(),
    archived: quickUndo ? !!row.personal.quickUndo?.archived : false,
    log: personal.log,
    cycleEventIds: personal.cycleEventIds,
    today,
    ...measure(data, personal, today),
  });
  if (
    action.type === "watchAll" &&
    !row.archived &&
    row.personal.log.shelf === personal.log.shelf &&
    row.personal.log.events.length === personal.log.events.length
  )
    return receipt(false);
  if (action.type === "watchAll")
    personal.quickUndo = {
      requestId,
      shelf: row.personal.log.shelf,
      archived: row.archived,
      previousCount: row.personal.log.events.length,
    };
  if (action.type === "sync") {
    const episodes = new Set(data.episodes.map((e) => e.id)),
      seasons = new Set(data.seasons.map((s) => s.id));
    if (
      row.data.episodes.some((e) => !episodes.has(e.id)) ||
      row.data.seasons.some((s) => !seasons.has(s.id))
    )
      throw new ShowError(
        "TMDB removed an episode or season. Check the schedule before refreshing.",
      );
  }
  if (refresh) checkHistory(data, personal, today);
  const edit = action.type === "edit" ? action : undefined;
  // Collection and taxonomy screens also edit these relationships. Apply the
  // user's additions/removals to the current set, never replay a stale form.
  const patchSelection = (
    before: string[] | undefined,
    after: string[] | undefined,
    current: string[],
  ) => {
    if (!before || !after) return after;
    const prior = new Set(before),
      selected = new Set(after);
    return [
      ...new Set([
        ...current.filter((v) => !prior.has(v) || selected.has(v)),
        ...after.filter((v) => !prior.has(v)),
      ]),
    ];
  };
  const lists = patchSelection(
    edit?.originalCollectionIds,
    edit?.collectionIds,
    row.collectionIds,
  );
  const tags = patchSelection(edit?.originalTags, edit?.tags, row.tags);
  const newList =
    action.type === "collection"
      ? { id: randomUUID(), name: action.name }
      : edit?.newCollection
        ? { id: randomUUID(), name: edit.newCollection }
        : null;
  await atomic((d) => {
    const lock = [
      d.execute(
        sql`select 1 from show_details where work_id=${workId}::uuid for update`,
      ),
      d.execute(
        assertSql(
          sql`exists(select 1 from show_details where work_id=${workId}::uuid and revision=${row.revision})`,
          "Show changed. Reload before editing.",
        ),
      ),
    ];
    if (action.type === "delete")
      return [
        ...lock,
        d
          .delete(works)
          .where(and(eq(works.id, workId), eq(works.kind, "show"))),
      ];
    return [
      ...lock,
      d
        .update(showDetails)
        .set({
          personal,
          revision: row.revision + 1,
          archived: quickUndo
            ? row.personal.quickUndo?.archived
            : action.type === "archive",
          data: refresh ? data : undefined,
        })
        .where(eq(showDetails.workId, workId)),
      d
        .update(works)
        .set({
          updatedAt: action.type === "sync" ? undefined : now,
          isPoison: edit?.anathema,
          ...(refresh
            ? {
                title: data.title,
                originalTitle:
                  data.originalTitle.trim() && data.originalTitle !== data.title
                    ? data.originalTitle.trim()
                    : null,
                originalYear: data.year,
                description: data.overview,
              }
            : {}),
        })
        .where(eq(works.id, workId)),
      ...curationQueries(
        d,
        { id: workId, kind: "show" },
        {
          isFavourite: edit?.favourite,
          notes: edit?.notes,
          rating:
            action.type === "review" && action.key === "show"
              ? action.rating
              : undefined,
        },
      ),
      ...(refresh ? creditStatements(workId, data.credits, d) : []),
      ...(tags ? tagStatements(d, workId, tags) : []),
      ...(lists ? listStatements(d, workId, lists) : []),
      ...(newList
        ? [
            d.insert(collections).values(newList),
            ...listStatements(d, workId, [newList.id], false),
          ]
        : []),
    ];
  });
  if (viewing) return receipt(true);
}
