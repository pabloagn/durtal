import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { uuidArraySql } from "@/lib/db/sql-arrays";
import { resultRows } from "@/lib/harmonization/store";
import { defaultSortName } from "@/lib/utils/author-names";
import { generateAuthorSlug } from "@/lib/utils/slugify";
import { imagePath, showImage } from "./image";
import type { ShowCredit, ShowEpisode } from "./types";

// Work credits power shared filters and cards. Exact jobs, characters and
// episode IDs stay in the snapshot so a refresh never flattens them away.
export function showRole(job: string) {
  const role = job.trim().toLowerCase();
  if (role === "creator") return "show.creator";
  if (["actor", "cast", "guest star", "voice", "self"].includes(role))
    return "show.cast";
  if (
    [
      "writer",
      "screenplay",
      "teleplay",
      "story",
      "story editor",
      "staff writer",
      "co-writer",
      "written by",
    ].includes(role)
  )
    return "show.writer";
  if (["director", "co-director", "series director"].includes(role))
    return "show.director";
  if (/\bproducer$/.test(role)) return "show.producer";
  return "show.crew";
}

/**
 * Build inside the same atomic() call as show_details. A TMDB person has a
 * single canonical identity across shows and after a deliberate People merge.
 * The lock serialises competing first imports before either looks up the IDs.
 * Names, even perfect matches, are never used as proof of identity.
 */
export function creditStatements(
  workId: string,
  credits: readonly ShowCredit[],
  d: typeof db = db,
) {
  const people = new Map<
    number,
    {
      id: number;
      fresh: string;
      name: string;
      slug: string;
      sort: string;
      photo: string | null;
    }
  >();
  const roles = new Map<
    string,
    { id: number; role: string; position: number }
  >();
  for (const { id, name, job, photo } of credits) {
    if (!Number.isSafeInteger(id) || id <= 0 || !name.trim()) continue;
    const person = people.get(id);
    if (!person) {
      people.set(id, {
        id,
        fresh: randomUUID(),
        name: name.trim(),
        sort: defaultSortName(name),
        slug: `${generateAuthorSlug(name)}-tmdb-${id}`,
        photo: imagePath(photo),
      });
    } else person.photo ??= imagePath(photo);
    const role = showRole(job);
    const key = `${id}:${role}`;
    if (!roles.has(key)) roles.set(key, { id, role, position: roles.size });
  }
  const incoming = sql`select * from jsonb_to_recordset(${JSON.stringify([...people.values()])}::jsonb)
    as x(id int, fresh uuid, name text, slug text, sort text, photo text)`;
  const desired = sql`select sp.person_id, r.role as role_id, r.position from
    jsonb_to_recordset(${JSON.stringify([...roles.values()])}::jsonb) as r(id int, role text, position int)
    join show_people sp on sp.tmdb_id = r.id`;
  return [
    d.execute(
      sql`select pg_advisory_xact_lock(hashtext('durtal.show_people'))`,
    ),
    d.execute(sql`
      with incoming as (${incoming}), resolved as (
        select i.*, coalesce(sp.person_id, ci.person_id, prior.person_id, i.fresh) as person_id
        from incoming i
        left join show_people sp on sp.tmdb_id = i.id
        left join catalogue_identifiers ci on ci.entity_kind='person'
          and ci.provider='tmdb' and ci.external_id=i.id::text
        left join (
          select metadata_source_id, (array_agg(id))[1] as person_id
          from authors where metadata_source='tmdb'
          group by metadata_source_id having count(*)=1
        ) prior on prior.metadata_source_id=i.id::text
        where exists (select 1 from show_details where work_id=${workId}::uuid)
      ), inserted as (
        insert into authors(id, name, sort_name, slug, metadata_source, metadata_source_id)
        select r.fresh, r.name, r.sort,
          case when exists (select 1 from authors a where a.slug=r.slug)
            then r.slug||'-'||r.fresh::text else r.slug end, 'tmdb', r.id::text
        from resolved r where r.person_id=r.fresh
        returning id
      )
      insert into show_people(tmdb_id, person_id, profile_path)
      select r.id, r.person_id, r.photo from resolved r
        left join inserted a on a.id=r.person_id where r.person_id<>r.fresh or a.id is not null
      on conflict (tmdb_id) do update set profile_path=coalesce(excluded.profile_path, show_people.profile_path)
        where excluded.profile_path is not null and excluded.profile_path is distinct from show_people.profile_path
    `),
    // Legacy author inserts add a book membership by default. Only the random
    // IDs just minted for this import can have that default removed.
    d.execute(sql`delete from person_domains where kind='book' and person_id in
      (select fresh from (${incoming}) i)`),
    d.execute(sql`with desired as (${desired})
      delete from work_credits c where c.work_id=${workId}::uuid and c.role_id like 'show.%'
        and exists (select 1 from show_people sp where sp.person_id=c.person_id)
        and not exists (select 1 from desired r where r.person_id=c.person_id and r.role_id=c.role_id)`),
    d.execute(sql`with desired as (${desired}), reordered as (
        update work_credits c set sort_order=r.position from desired r
        where c.work_id=${workId}::uuid and c.person_id=r.person_id and c.role_id=r.role_id
          and c.sort_order<>r.position
      )
      insert into work_credits(work_id, person_id, role_id, sort_order)
      select ${workId}::uuid, r.person_id, r.role_id, r.position from desired r
      where not exists (select 1 from work_credits c where c.work_id=${workId}::uuid
        and c.person_id=r.person_id and c.role_id=r.role_id)`),
  ];
}

export async function getPersonHref(
  tmdbId: number,
): Promise<string | undefined> {
  const [person] = resultRows<{ slug: string }>(
    await db.execute(sql`
    select coalesce(a.slug, a.id::text) as slug from show_people sp join authors a on a.id=sp.person_id where sp.tmdb_id=${tmdbId}`),
  );
  return person?.slug ? `/people/${person.slug}` : undefined;
}

export async function showPortraits(ids: readonly string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = resultRows<{ id: string; photo: string }>(
    await db.execute(sql`
    select person_id as id, profile_path as photo from show_people
    where profile_path is not null and person_id = any(${uuidArraySql(ids)})`),
  );
  return new Map(rows.map(({ id, photo }) => [id, showImage(photo, "small")]));
}

interface Viewing {
  episodes: Pick<ShowEpisode, "id" | "runtime">[];
  credits: Pick<ShowCredit, "episodes" | "character" | "job">[];
  events: { episodeId: string }[];
}

/** Count each credited viewing once, even if a performer wrote and directed it.
 * Series-level credits cannot establish that an actor appeared in an episode. */
export function viewedCredits({ episodes, credits, events }: Viewing) {
  const runtime = new Map(
    episodes.map((episode) => [episode.id, episode.runtime]),
  );
  const watched = new Set(events.map((event) => event.episodeId));
  const characters = new Set<string>();
  const seen = new Set<string>();
  for (const credit of credits) {
    const ids =
      credit.episodes ??
      (showRole(credit.job) === "show.creator" ? [...runtime.keys()] : []);
    for (const id of ids) {
      if (!watched.has(id) || !runtime.has(id)) continue;
      seen.add(id);
      if (credit.character) characters.add(credit.character);
    }
  }
  let minutes = 0;
  let views = 0;
  for (const { episodeId } of events) {
    if (!seen.has(episodeId)) continue;
    views++;
    minutes += runtime.get(episodeId) ?? 0;
  }
  return { episodes: seen.size, views, minutes, characters: [...characters] };
}

export async function personTelevision(personId: string) {
  const [person] = resultRows<{ id: number; photo: string | null }>(
    await db.execute(sql`
    select tmdb_id as id, profile_path as photo from show_people where person_id=${personId}::uuid`),
  );
  if (!person) return null;
  // No plot, title, future role or still goes to the client via People.
  const rows = resultRows<Viewing & { id: string }>(
    await db.execute(sql`
    select s.work_id as id,
      coalesce((select jsonb_agg(jsonb_build_object('id',e->>'id','runtime',e->'runtime'))
        from jsonb_array_elements(s.data->'episodes') e), '[]') as episodes,
      coalesce((select jsonb_agg(c) from jsonb_array_elements(s.data->'credits') c
        where c->>'id'=${String(person.id)}), '[]') as credits,
      coalesce(s.personal#>'{log,events}','[]') as events
    from show_details s where not s.archived and exists (select 1 from work_credits wc
      where wc.work_id=s.work_id and wc.person_id=${personId}::uuid)`),
  );
  return {
    href: `/shows?person=${person.id}`,
    photo: showImage(person.photo, "small") || null,
    byShow: new Map(rows.map((row) => [row.id, viewedCredits(row)])),
  };
}
