import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { atomic } from "@/lib/db/atomic";
import { authors, media, showPeople } from "@/lib/db/schema";
import { uuidArraySql } from "@/lib/db/sql-arrays";
import { resultRows } from "@/lib/harmonization/store";
import { mediaUrl } from "@/lib/s3/media-url";
import { mediaCrop } from "@/lib/utils/media-style";
import { defaultSortName } from "@/lib/utils/author-names";
import { computeZodiacSign } from "@/lib/utils/zodiac";
import { cleanBioForStorage } from "@/lib/utils/sanitize";
import { createPersonSchema } from "@/lib/validations/people";
import { generateAuthorSlug } from "@/lib/utils/slugify";
import { imagePath, showImage } from "./image";
import type { ShowCredit, ShowEpisode, SavedPerson, PersonData } from "./types";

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

type Identity = Pick<ShowCredit, "id" | "name" | "photo">;

/**
 * Used by both an explicit save from Discover and a show import. A TMDB person has a
 * single canonical identity across shows and after a deliberate People merge.
 * The lock serialises competing first imports before either looks up the IDs.
 * Names, even perfect matches, are never used as proof of identity.
 */
function identityStatements(
  d: typeof db,
  credits: readonly Identity[],
  source: { workId: string } | { freshPersonId: string },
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
  for (const { id, name, photo } of credits) {
    if (!Number.isSafeInteger(id) || id <= 0 || !name.trim()) continue;
    const person = people.get(id);
    if (!person) {
      people.set(id, {
        id,
        fresh: "workId" in source ? randomUUID() : source.freshPersonId,
        name: name.trim(),
        sort: defaultSortName(name),
        slug: `${generateAuthorSlug(name)}-tmdb-${id}`,
        photo: imagePath(photo),
      });
    } else person.photo ??= imagePath(photo);
  }
  const incoming = sql`select * from jsonb_to_recordset(${JSON.stringify([...people.values()])}::jsonb)
    as x(id int, fresh uuid, name text, slug text, sort text, photo text)`;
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
        ${"workId" in source ? sql`where exists (select 1 from show_details where work_id=${source.workId}::uuid)` : sql``}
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
  ];
}

/** A deliberate save belongs in the directory even without a show in the library.
 * Record the identifier, never a synthetic work or credit. */
export async function saveShowPerson(
  person: Identity &
    Partial<
      Pick<PersonData, "birthday" | "deathday" | "biography" | "aliases">
    >,
): Promise<SavedPerson> {
  const freshPersonId = randomUUID();
  const [birthYear, birthMonth, birthDay] =
    person.birthday?.split("-").map(Number) ?? [];
  const [deathYear, deathMonth, deathDay] =
    person.deathday?.split("-").map(Number) ?? [];
  const bio = cleanBioForStorage(person.biography);
  const {
    name,
    aliases,
    domains: _domains,
    ...fields
  } = createPersonSchema.parse({
    name: person.name,
    domains: ["show"],
    aliases: person.aliases,
    birthYear,
    birthMonth,
    birthDay,
    deathYear,
    deathMonth,
    deathDay,
    bio: bio && bio.length <= 10000 ? bio : null,
  });
  await atomic((d) => [
    ...identityStatements(d, [{ ...person, name }], { freshPersonId }),
    // Reusing a canonical identity must never change curated fields or aliases.
    // Only a genuinely new person can have this transaction's generated UUID.
    d
      .update(authors)
      .set({
        ...fields,
        zodiacSign: computeZodiacSign(birthMonth ?? 0, birthDay ?? 0),
      })
      .where(eq(authors.id, freshPersonId)),
    d.execute(sql`insert into person_aliases(person_id, name)
      select a.id, x.alias from authors a
      cross join jsonb_array_elements_text(${JSON.stringify(aliases)}::jsonb) x(alias)
      where a.id=${freshPersonId}::uuid on conflict do nothing`),
    d.execute(sql`insert into activity_events(entity_type, entity_id, event_key, metadata)
      select 'author', id, 'author.created', jsonb_build_object('newValue',name)
      from authors where id=${freshPersonId}::uuid`),
    d.execute(sql`insert into person_domains(person_id,kind)
      select person_id,'show' from show_people where tmdb_id=${person.id}
      on conflict do nothing`),
    d.execute(sql`insert into catalogue_identifiers(entity_kind,provider,external_id,person_id)
      select 'person','tmdb',tmdb_id::text,person_id from show_people where tmdb_id=${person.id}
      on conflict do nothing`),
  ]);
  const saved = await getShowPerson(person.id);
  if (!saved) throw new Error("Person could not be saved.");
  return saved;
}

/** Build inside the same atomic() call as show_details. */
export function creditStatements(
  workId: string,
  credits: readonly ShowCredit[],
  d: typeof db = db,
) {
  const roles = new Map<
    string,
    { id: number; role: string; position: number }
  >();
  for (const { id, name, job } of credits) {
    if (!Number.isSafeInteger(id) || id <= 0 || !name.trim()) continue;
    const role = showRole(job);
    const key = `${id}:${role}`;
    if (!roles.has(key)) roles.set(key, { id, role, position: roles.size });
  }
  const desired = sql`select sp.person_id, r.role as role_id, r.position from
    jsonb_to_recordset(${JSON.stringify([...roles.values()])}::jsonb) as r(id int, role text, position int)
    join show_people sp on sp.tmdb_id = r.id`;
  return [
    ...identityStatements(d, credits, { workId }),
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

/** One read for an entire cast. Prefer the canonical People editor's active
 * artwork, then its legacy fallbacks. Never modify the provider snapshot. */
function peopleQuery(filter: SQL, includeBackground = false) {
  return db
    .selectDistinctOn([showPeople.tmdbId, media.type], {
      tmdbId: showPeople.tmdbId,
      id: authors.id,
      name: authors.name,
      slug: authors.slug,
      photo: showPeople.profilePath,
      legacy: authors.photoS3Key,
      type: media.type,
      key: media.s3Key,
      cropX: media.cropX,
      cropY: media.cropY,
      cropZoom: media.cropZoom,
      brightness: media.brightness,
      contrast: media.contrast,
    })
    .from(showPeople)
    .innerJoin(authors, eq(authors.id, showPeople.personId))
    .leftJoin(
      media,
      and(
        eq(media.authorId, authors.id),
        includeBackground
          ? inArray(media.type, ["poster", "background"])
          : eq(media.type, "poster"),
      ),
    )
    .where(filter)
    .orderBy(
      showPeople.tmdbId,
      media.type,
      desc(media.isActive),
      media.sortOrder,
      desc(media.createdAt),
      media.id,
    );
}

// Look up the cast in the same trip as the detail, including guest credits.
// Membership comes from the saved snapshot just as it does for withPeople.
export function showPeopleQuery(id: number) {
  return peopleQuery(sql`${showPeople.tmdbId} in (
    select credit.id from show_details s
    cross join lateral jsonb_to_recordset(s.data->'credits') credit(id integer)
    where s.tmdb_id = ${id}
  )`);
}

type PeopleRows = Awaited<ReturnType<typeof peopleQuery>>;

async function savedPeople(ids: number[], includeBackground = false) {
  if (!ids.length) return new Map<number, SavedPerson>();
  return peopleFromRows(await peopleQuery(inArray(showPeople.tmdbId, [...new Set(ids)]), includeBackground));
}

function peopleFromRows(rows: PeopleRows) {
  const people = new Map<number, SavedPerson>();
  for (const row of rows) {
    const person: SavedPerson = people.get(row.tmdbId) ?? {
      id: row.id,
      href: "/people/" + encodeURIComponent(row.slug ?? row.id),
      name: row.name,
      photo: imagePath(row.photo),
      portrait: row.legacy ? mediaUrl(row.legacy, { width: 400 }) : null,
      portraitCrop: null,
      background: null,
      backgroundCrop: null,
    };
    if (row.type === "poster" && row.key) {
      person.portrait = mediaUrl(row.key, { width: 400 });
      person.portraitCrop = mediaCrop(row);
    } else if (row.type === "background" && row.key) {
      person.background = mediaUrl(row.key);
      person.backgroundCrop = mediaCrop(row);
    }
    people.set(row.tmdbId, person);
  }
  return people;
}

export async function getShowPerson(tmdbId: number) {
  return (await savedPeople([tmdbId], true)).get(tmdbId);
}

export async function getPersonHref(tmdbId: number) {
  return (await getShowPerson(tmdbId))?.href;
}

export async function withPeople<T extends { id: number }>(items: T[], rows?: PeopleRows) {
  const people = rows ? peopleFromRows(rows) : await savedPeople(items.map((item) => item.id));
  return items.map((item) => {
    const person = people.get(item.id);
    if (!person) return item;
    const { href, portrait, portraitCrop } = person;
    return portrait
      ? { ...item, href, portrait, portraitCrop }
      : { ...item, href };
  });
}

export async function showPortraits(ids: readonly string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = resultRows<{ id: string; photo: string }>(
    await db.execute(sql`
    select person_id as id, profile_path as photo from show_people
    where profile_path is not null and person_id = any(${uuidArraySql(ids)})`),
  );
  return new Map(
    rows.map(({ id, photo }) => [id, showImage(photo, "portrait")]),
  );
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
  // One read. A left join retains a saved TV identity even when all its
  // shows are archived. A person credited twice still has one row per show.
  // No plot, title, future role or still goes to the client via People.
  const rows = resultRows<Viewing & { id: string | null; tmdbId: number; photo: string | null }>(
    await db.execute(sql`
    select sp.tmdb_id as "tmdbId", sp.profile_path as photo, s.work_id as id,
      coalesce((select jsonb_agg(jsonb_build_object('id',e->>'id','runtime',e->'runtime'))
        from jsonb_array_elements(s.data->'episodes') e), '[]') as episodes,
      coalesce((select jsonb_agg(jsonb_build_object('job',c->'job','character',c->'character','episodes',c->'episodes'))
        from jsonb_array_elements(s.data->'credits') c where c->>'id'=sp.tmdb_id::text), '[]') as credits,
      coalesce((select jsonb_agg(jsonb_build_object('episodeId',e->'episodeId'))
        from jsonb_array_elements(s.personal#>'{log,events}') e), '[]') as events
    from show_people sp
    left join show_details s on not s.archived and s.work_id in
       (select wc.work_id from work_credits wc where wc.person_id=${personId}::uuid)
    where sp.person_id=${personId}::uuid`),
  );
  const person = rows[0];
  if (!person) return null;
  const byShow = new Map<string, ReturnType<typeof viewedCredits>>();
  for (const row of rows) if (row.id) byShow.set(row.id, viewedCredits(row));
  return {
    href: `/shows?person=${person.tmdbId}`,
    tmdbId: person.tmdbId,
    photo: showImage(person.photo, "portrait") || null,
    originalPhoto: showImage(person.photo, "original") || null,
    byShow,
  };
}
