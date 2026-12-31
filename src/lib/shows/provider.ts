import "server-only";
import { serverEnv } from "@/lib/env";
import { ExternalFetchError } from "@/lib/api/external-fetch";
import { LookupSessionCache } from "@/lib/reader/lookup/session-cache";
import { imagePath } from "./image";
import { cleanText } from "@/lib/utils/clean-text";
import { tvMetadata, type TmdbClient, type TmdbRecord } from "./tmdb";
import type {
  ShowCredit,
  ShowData,
  PersonData,
  Hit,
  ShowSearch,
} from "./types";

type Details = TmdbRecord<"show">;
type Season = TmdbRecord<"season">;
type Person = Details["created_by"][number];
type Work = TmdbRecord<"filmography">["cast"][number];
type SearchPage = { hits: Hit[]; pages: number };

class Unconfigured extends Error {}
function client() {
  const token = serverEnv().TMDB_READ_ACCESS_TOKEN;
  if (!token?.trim())
    throw new Unconfigured("Add a TMDB read token to search for shows.");
  return tvMetadata(token);
}

/** Coalesce simultaneous requests. Expired entries and failed lookups are never served. */
function cache<T>(validFor: number) {
  const saved = new LookupSessionCache<{ until: number; data: T }>();
  const running = new Map<string, Promise<T>>();
  return (key: string, load: () => Promise<T>, refresh = false): Promise<T> => {
    const hit = saved.get(key);
    if (!refresh && hit && hit.until > Date.now())
      return Promise.resolve(hit.data);
    const pending = running.get(key);
    if (pending) return pending;
    const request = load()
      .then((data) => {
        saved.put(key, { until: Date.now() + validFor, data });
        return data;
      })
      .finally(() => running.delete(key));
    running.set(key, request);
    return request;
  };
}
const showCache = cache<ShowData>(15 * 60_000);
// A preview can warm the series lookup, never the saved episode timeline.
const seriesCache = cache<Details>(2 * 60_000);
const searchCache = cache<SearchPage>(90_000);
const personCache = cache<PersonData>(30 * 60_000);

function year(date: string | null | undefined) {
  return date ? Number(date.slice(0, 4)) : null;
}
function tvHit(t: TmdbRecord<"search">[number]): Hit {
  return {
    id: t.id,
    title: t.name,
    year: year(t.first_air_date),
    poster: imagePath(t.poster_path),
    backdrop: imagePath(t.backdrop_path),
    overview: t.overview ?? "",
    score: t.vote_count === 0 ? null : t.vote_average || null,
    votes: t.vote_count ?? undefined,
    popularity: t.popularity ?? undefined,
    firstAir: t.first_air_date ?? undefined,
    originalLanguage: t.original_language || undefined,
    media: "tv",
  };
}
function creditHit(work: Work): Hit {
  return {
    id: work.id,
    title: work.media_type === "movie" ? work.title : work.name,
    year: year(
      work.media_type === "movie" ? work.release_date : work.first_air_date,
    ),
    poster: imagePath(work.poster_path),
    backdrop: imagePath(work.backdrop_path),
    score: work.vote_average || null,
    media: work.media_type,
  };
}
export async function searchShows(
  text: string,
  page = 1,
  feed: "trending" | "top_rated" | "popular" = "trending",
): Promise<ShowSearch> {
  const source = client();
  const query = text.trim().replace(/\s+/g, " ");
  // Cache successful categories separately. Retrying a partial search only
  // requests the missing category, never replacing a result with an error.
  const key = JSON.stringify([query.toLowerCase(), page, query ? null : feed]);
  const titles = searchCache("shows:" + key, async () => {
    const result = query
      ? await source.searchShows(query, page)
      : feed === "trending"
        ? await source.trending(page)
        : await source.ranked(feed, page);
    return { hits: result.results.map(tvHit), pages: result.total_pages ?? 1 };
  });
  const names = query
    ? searchCache("people:" + key, async () => {
        const result = await source.searchPeople(query, page);
        return {
          hits: result.results.map((p) => ({
            id: p.id,
            title: p.name,
            poster: imagePath(p.profile_path),
            year: null,
            job: p.known_for_department ?? undefined,
            knownFor: p.known_for?.map((work) => (work.name || work.title)?.trim()).find(Boolean),
            media: "person" as const,
          })),
          pages: result.total_pages ?? 1,
        };
      })
    : null;
  const [series, persons] = await Promise.allSettled([titles, names]);
  if (series.status === "rejected" && (!names || persons.status === "rejected"))
    throw series.reason;
  const shows = series.status === "fulfilled" ? series.value : null;
  const people = persons.status === "fulfilled" ? persons.value : null;
  return {
    shows: shows?.hits ?? [],
    people: people?.hits ?? [],
    page,
    pages: Math.min(500, Math.max(page, shows?.pages ?? 1, people?.pages ?? 1)),
    unavailable: !shows ? "shows" : names && !people ? "people" : undefined,
  };
}

export async function fetchPerson(id: number): Promise<PersonData> {
  const source = client();
  return personCache(String(id), async () => {
    const p = await source.person(id);
    // A director can also write and act. Collapse productions by medium and ID
    // without discarding any role. Film and TV identifiers can overlap.
    const credits = new Map<string, { hit: Hit; roles: Set<string> }>();
    for (const work of [
      ...p.combined_credits.cast,
      ...p.combined_credits.crew,
    ]) {
      const key = work.media_type + "-" + work.id;
      const credit = credits.get(key) ?? {
        hit: creditHit(work),
        roles: new Set<string>(),
      };
      credit.roles.add(work.job || work.character || "Actor");
      credits.set(key, credit);
    }
    const portraits = new Map<string, NonNullable<PersonData["portraits"]>[number]>();
    for (const image of p.images?.profiles ?? []) {
      const path = imagePath(image.file_path);
      if (path && !portraits.has(path)) {
        portraits.set(path, {
          path,
          width: image.width ?? undefined,
          height: image.height ?? undefined,
        });
      }
    }
    const photo = imagePath(p.profile_path);
    if (photo && !portraits.has(photo)) portraits.set(photo, { path: photo });
    const imdb = p.external_ids?.imdb_id;
    return {
      id,
      name: p.name,
      photo,
      portraits: [...portraits.values()].sort((a, b) => (b.width ?? 0) - (a.width ?? 0)),
      aliases: [...new Set((p.also_known_as ?? [])
        .map((name) => cleanText(name).trim())
        .filter((name) => name && name !== p.name && name.length <= 300))].slice(0, 50),
      department: p.known_for_department?.trim() || undefined,
      birthplace: p.place_of_birth?.trim() || undefined,
      deathday: p.deathday ?? null,
      imdb: imdb && /^nm\d+$/.test(imdb) ? "https://www.imdb.com/name/" + imdb + "/" : undefined,
      biography: p.biography ?? "",
      birthday: p.birthday ?? null,
      credits: Array.from(credits.values(), ({ hit, roles }) => ({
        ...hit,
        job: [...roles].join(" · "),
      })).sort(
        (a, b) =>
          (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title),
      ),
    };
  });
}

function safeWebLink(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}
function offers(show: Details) {
  const providers: ShowData["providers"] = {};
  for (const [region, offer] of Object.entries(
    show["watch/providers"]?.results ?? {},
  )) {
    const url = safeWebLink(offer.link);
    if (!/^[A-Z]{2}$/.test(region) || !url || url.host !== "www.themoviedb.org")
      continue;
    const names = (
      ...keys: ("flatrate" | "free" | "ads" | "rent" | "buy")[]
    ) => [
      ...new Set(
        keys.flatMap((k) => offer[k]?.map((s) => s.provider_name) ?? []),
      ),
    ];
    const stream = names("flatrate", "free", "ads"),
      rent = names("rent"),
      buy = names("buy");
    if (stream.length || rent.length || buy.length)
      providers[region] = { link: url.href, stream, rent, buy };
  }
  return providers;
}

async function parallel<T, U>(
  entries: T[],
  limit: number,
  fn: (item: T) => Promise<U>,
): Promise<U[]> {
  let cursor = 0;
  const results: U[] = [];
  await Promise.all(
    Array.from({ length: Math.min(limit, entries.length) }, async () => {
      while (cursor < entries.length) {
        const i = cursor++;
        results[i] = await fn(entries[i]);
      }
    }),
  );
  return results;
}

/**
 * A season already supplies episode-specific guests and crew. When an
 * aggregated regular role covers only part of the season, look up exactly
 * those episodes before claiming appearances. Never spread series-level
 * credits over every episode.
 */
async function resolveCast(
  source: TmdbClient,
  id: number,
  season: Season,
  signal: AbortSignal,
) {
  const regular = season.credits?.cast ?? [];
  const aggregate = season.aggregate_credits?.cast ?? [];
  const ambiguous =
    !season.credits ||
    regular.some((actor) => {
      const role = aggregate
        .find((p) => p.id === actor.id)
        ?.roles.find((r) => r.character === actor.character);
      return role?.episode_count !== season.episodes.length;
    });
  if (!ambiguous) return [];
  return parallel(season.episodes, 3, async (episode) => {
    const credit = await source.episodeCast(
      id,
      season.season_number,
      episode.episode_number,
      signal,
    );
    if (credit.id !== episode.id)
      throw new Error("Episode credits did not match the requested episode");
    return credit;
  });
}

type SeasonCredits = Awaited<ReturnType<typeof resolveCast>>;
function showCredits(
  show: Details,
  seasons: Season[],
  episodeCredits: SeasonCredits[],
): ShowCredit[] {
  const rows = new Map<string, ShowCredit>();
  const add = (
    person: Person,
    job: string,
    character?: string | null,
    episodeId?: number,
    count?: number,
  ) => {
    const key = JSON.stringify([person.id, job, character || null]);
    const row: ShowCredit = rows.get(key) ?? {
      id: person.id,
      name: person.name,
      job,
      photo: imagePath(person.profile_path),
      character: character || null,
    };
    if (episodeId) {
      row.episodes ??= [];
      if (!row.episodes.includes(String(episodeId)))
        row.episodes.push(String(episodeId));
    }
    row.count = Math.max(row.count ?? 0, count ?? 0, row.episodes?.length ?? 0);
    rows.set(key, row);
  };
  for (const person of show.created_by) add(person, "Creator");
  const roleIds = new Set<string>();
  const knownCast = new Set<string>();
  seasons.forEach((season, index) => {
    season.episodes.forEach((episode, i) => {
      const override = episodeCredits[index][i];
      for (const [job, cast] of [
        ["Actor", override?.cast ?? season.credits?.cast ?? []],
        ["Guest Star", override?.guest_stars ?? episode.guest_stars],
      ] as const)
        for (const actor of cast) {
          add(actor, job, actor.character, episode.id);
          if (actor.credit_id) roleIds.add(actor.credit_id);
          knownCast.add(JSON.stringify([actor.id, actor.character || null]));
        }
      for (const person of override?.crew ?? episode.crew)
        add(person, person.job, undefined, episode.id);
    });
  });
  // Some credits (e.g. production) belong only to the series. Keep them
  // discoverable without pretending to know which episodes featured them.
  for (const actor of show.aggregate_credits.cast)
    for (const role of actor.roles) {
      if (role.credit_id && roleIds.has(role.credit_id)) continue;
      if (knownCast.has(JSON.stringify([actor.id, role.character || null])))
        continue;
      add(actor, "Actor", role.character, undefined, role.episode_count);
    }
  for (const person of show.aggregate_credits.crew)
    for (const job of person.jobs)
      add(person, job.job, undefined, undefined, job.episode_count);
  const priority = (r: ShowCredit) =>
    r.job === "Creator"
      ? 0
      : r.job === "Actor"
        ? 1
        : r.job === "Director"
          ? 2
          : r.job === "Writer"
            ? 3
            : r.job === "Guest Star"
              ? 5
              : 4;
  return [...rows.values()].sort(
    (a, b) => priority(a) - priority(b) || (b.count ?? 0) - (a.count ?? 0),
  );
}

const art = (
  selected: string | null | undefined,
  images: { file_path: string }[] = [],
) => [
  ...new Set(
    [selected, ...images.map((i) => i.file_path)]
      .map(imagePath)
      .filter((p): p is string => p !== null),
  ),
];

async function collect(
  source: TmdbClient,
  id: number,
  mode: "summary" | "full" | "refresh",
): Promise<ShowData> {
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(90_000),
  ]);
  try {
    const info = await seriesCache(
      String(id),
      () => source.show(id, signal, true),
      mode === "refresh",
    );
    const numbers = [...info.seasons].sort(
      (a, b) => a.season_number - b.season_number,
    );
    const summary = mode === "summary";
    const seasons = await parallel(
      summary ? [] : numbers,
      4,
      async (descriptor) => {
        const result = await source.season(
          id,
          descriptor.season_number,
          signal,
        );
        if (result.id !== descriptor.id)
          throw new Error("Unexpected TMDB season");
        return result;
      },
    );
    const episodeCredits = await parallel(seasons, 2, (s) =>
      resolveCast(source, id, s, signal),
    );
    const episodes = seasons
      .flatMap((s) =>
        s.episodes.map((e) => ({
          id: String(e.id),
          title: e.name || "Episode " + e.episode_number,
          season: e.season_number,
          number: e.episode_number,
          airDate: e.air_date,
          overview: e.overview ?? "",
          still: imagePath(e.still_path),
          runtime: e.runtime ?? null,
          score: e.vote_average || null,
          votes: e.vote_count ?? 0,
        })),
      )
      .sort((a, b) => a.season - b.season || a.number - b.number);
    if (
      new Set(episodes.map((e) => e.id)).size !== episodes.length ||
      new Set(numbers.map((s) => s.season_number)).size !== numbers.length
    )
      throw new Error("Duplicate TMDB season or episode");
    const related = new Map<number, Hit>();
    for (const hit of [
      ...(info.recommendations?.results ?? []),
      ...(info.similar?.results ?? []),
    ]) {
      if (hit.id !== id && !related.has(hit.id))
        related.set(hit.id, tvHit(hit));
    }
    const trailers =
      info.videos?.results.filter(
        (video) =>
          video.site === "YouTube" &&
          video.type === "Trailer" &&
          /^[\w-]{11}$/.test(video.key),
      ) ?? [];
    const trailer = trailers.find((video) => video.official) ?? trailers[0];
    const imdb = info.external_ids?.imdb_id;
    return {
      ...tvHit(info),
      seriesType: info.type || undefined,
      tagline: info.tagline?.trim() || undefined,
      productionCompanies: [...new Set(info.production_companies.map((c) => c.name.trim()).filter(Boolean))],
      originalTitle: info.original_name || info.name,
      overview: info.overview ?? "",
      backdrop: imagePath(info.backdrop_path),
      genres: info.genres.map((g) => g.name),
      networks: info.networks.map((n) => n.name),
      countries: info.production_countries.length
        ? info.production_countries.map((c) => c.name)
        : info.origin_country,
      languages: info.spoken_languages.length
        ? info.spoken_languages.map((l) => l.english_name)
        : info.languages,
      status: info.status,
      ended:
        info.status === "Ended" ||
        info.status === "Canceled" ||
        info.status === "Cancelled",
      seasons: (summary ? numbers : seasons).map((s) => ({
        id: String(s.id),
        number: s.season_number,
        title: s.name,
        overview: s.overview ?? "",
        poster: imagePath(s.poster_path),
      })),
      episodes,
      credits: showCredits(info, seasons, episodeCredits),
      posters: art(info.poster_path, info.images?.posters),
      backdrops: art(info.backdrop_path, info.images?.backdrops),
      related: [...related.values()],
      providers: offers(info),
      trailer: trailer
        ? "https://www.youtube.com/watch?v=" + trailer.key
        : null,
      homepage: safeWebLink(info.homepage)?.href ?? null,
      imdb:
        imdb && /^tt\d+$/.test(imdb)
          ? "https://www.imdb.com/title/" + imdb + "/"
          : null,
      extra: summary ? undefined : { details: info, seasons, episodeCredits },
    };
  } finally {
    controller.abort();
  }
}

/** Unsaved previews have series credits and season descriptions only. */
export function fetchShowSummary(id: number) {
  return collect(client(), id, "summary");
}

export async function fetchShow(
  id: number,
  options: { refresh?: boolean } = {},
): Promise<ShowData> {
  const source = client();
  return showCache(
    String(id),
    () => collect(source, id, options.refresh ? "refresh" : "full"),
    options.refresh,
  );
}

/** The public endpoints never echo provider errors, request details or credentials. */
export async function providerResponse(
  get: () => Promise<unknown>,
): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    return Response.json(await get(), { headers });
  } catch (error) {
    let status = 502,
      message = "TMDB is unavailable. Try again shortly.";
    if (error instanceof Unconfigured) {
      status = 503;
      message = error.message;
    }
    if (error instanceof ExternalFetchError) {
      if (error.status === 404) {
        status = 404;
        message = "No matching title or person on TMDB.";
      }
      if (error.status === 429) {
        status = 429;
        message = "TMDB is busy. Try again in a moment.";
      }
      if (error.status === 401 || error.status === 403) {
        status = 503;
        message = "Check the TMDB read token.";
      }
      if (error.timedOut) status = 504;
    }
    return Response.json({ error: message }, { status, headers });
  }
}

export function tmdbId(value: string) {
  const id = Number(value);
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(id) ? id : null;
}

const scheduleCache = cache<TmdbRecord<"schedule">>(6 * 3600_000);
const actorCache = cache<TmdbRecord<"appearances">>(6 * 3600_000);

// Alert checks use one small request per title or actor, never a full refresh.
// A missing or malformed result must not erase a previous observation.
export async function checkSchedule(id: number) {
  const result = await scheduleCache(String(id), () => client().schedule(id));
  return {
    id,
    status: result.status,
    season: Math.max(0, ...result.seasons.map((s) => s.season_number)),
    counts: result.seasons.flatMap((s) =>
      s.season_number > 0 && s.episode_count !== undefined
        ? [{ season: s.season_number, count: s.episode_count }]
        : [],
    ),
    episodes: [result.last_episode_to_air, result.next_episode_to_air].flatMap(
      (e) =>
        e
          ? [
              {
                id: String(e.id),
                season: e.season_number,
                number: e.episode_number,
                airDate: e.air_date,
              },
            ]
          : [],
    ),
  };
}
export async function checkActor({ id, name }: { id: number; name: string }) {
  const result = await actorCache(String(id), () => client().appearances(id));
  const works = new Map(
    result.cast.map((s) => [
      s.id,
      { id: s.id, title: s.name, firstAir: s.first_air_date ?? null },
    ]),
  );
  return { id, name, shows: [...works.values()] };
}
