import { z } from "zod";
import { fetchOk } from "@/lib/api/external-fetch";
import { LookupSemaphore } from "@/lib/reader/lookup/resources";

// Validate identities before joining credits. Rich records retain unprojected
// fields in the private source snapshot, never in the browser response.
const id = z.number().int().positive();
const ordinal = z.number().int().nonnegative();
const title = z.string().trim().min(1);
const text = z.string().nullish();
const date = z
  .union([z.iso.date(), z.literal(""), z.null()])
  .transform((value) => value || null);
const rating = z.number().min(0).max(10).nullish();
const series = z.looseObject({
  id,
  name: title,
  first_air_date: date.optional(),
  original_name: text,
  poster_path: text,
  backdrop_path: text,
  overview: text,
  vote_average: rating,
  vote_count: ordinal.nullish(),
  popularity: z.number().nonnegative().nullish(),
  original_language: text,
});
const season = z.looseObject({
  id,
  season_number: ordinal,
  episode_count: ordinal.optional(),
  name: title,
  poster_path: text,
  overview: text,
});
const person = z.looseObject({
  id,
  name: title,
  profile_path: text,
  known_for_department: text,
});
const role = person.extend({ character: text, credit_id: text });
const crew = person.extend({ job: title, department: text, credit_id: text });
const aggregate = z.looseObject({
  cast: z.array(
    person.extend({
      roles: z.array(
        z.looseObject({
          character: text,
          episode_count: ordinal,
          credit_id: text,
        }),
      ),
    }),
  ),
  crew: z
    .array(
      person.extend({
        jobs: z.array(
          z.looseObject({
            job: title,
            episode_count: ordinal,
            credit_id: text,
          }),
        ),
      }),
    )
    .default([]),
});
const artwork = z.looseObject({ file_path: title });
const company = z.looseObject({ name: z.string() });
const network = z.looseObject({ provider_name: title });
const region = z.looseObject({
  link: text,
  flatrate: z.array(network).optional(),
  free: z.array(network).optional(),
  ads: z.array(network).optional(),
  rent: z.array(network).optional(),
  buy: z.array(network).optional(),
});
const pagination = { total_pages: ordinal.optional() };
const tvResults = z.looseObject({ results: z.array(series), ...pagination });
const details = series.extend({
  status: z.string(),
  type: text,
  seasons: z.array(season),
  aggregate_credits: aggregate,
  created_by: z.array(person).default([]),
  languages: z.array(z.string()).default([]),
  origin_country: z.array(z.string()).default([]),
  spoken_languages: z
    .array(z.looseObject({ english_name: z.string() }))
    .default([]),
  production_countries: z.array(company).default([]),
  production_companies: z.array(company).default([]),
  tagline: text,
  genres: z.array(company).default([]),
  networks: z.array(company).default([]),
  homepage: text,
  external_ids: z.looseObject({ imdb_id: text }).nullish(),
  images: z
    .looseObject({ posters: z.array(artwork), backdrops: z.array(artwork) })
    .optional(),
  videos: z
    .looseObject({
      results: z.array(
        z.looseObject({
          key: title,
          site: title,
          type: title,
          official: z.boolean().optional(),
        }),
      ),
    })
    .optional(),
  recommendations: tvResults.optional(),
  similar: tvResults.optional(),
  "watch/providers": z
    .looseObject({ results: z.record(z.string(), region) })
    .optional(),
});
const episode = z.looseObject({
  id,
  name: z.string().trim().nullish(),
  episode_number: ordinal,
  season_number: ordinal,
  air_date: date.default(null),
  show_id: id.optional(),
  runtime: ordinal.nullish(),
  still_path: text,
  overview: text,
  vote_average: rating,
  vote_count: ordinal.nullish(),
  crew: z.array(crew).default([]),
  guest_stars: z.array(role).default([]),
});
const broadcast = episode.pick({
  id: true,
  episode_number: true,
  season_number: true,
  air_date: true,
  show_id: true,
});
const schedule = details
  .pick({ id: true, status: true, seasons: true })
  .extend({
    last_episode_to_air: broadcast.nullish(),
    next_episode_to_air: broadcast.nullish(),
  });
const appearances = z.object({
  id,
  cast: z.array(series.pick({ id: true, name: true, first_air_date: true })),
});
const seasonDetails = season.extend({
  episodes: z.array(episode),
  aggregate_credits: aggregate.optional(),
  credits: z
    .looseObject({ cast: z.array(role), crew: z.array(crew) })
    .optional(),
});
const cast = z.looseObject({
  id,
  cast: z.array(role),
  guest_stars: z.array(role),
  crew: z.array(crew).default([]),
});
const film = z.looseObject({
  id,
  title,
  release_date: date.optional(),
  poster_path: text,
  backdrop_path: text,
  overview: text,
  vote_average: rating,
});
const work = z.discriminatedUnion("media_type", [
  series.extend({ media_type: z.literal("tv"), character: text, job: text }),
  film.extend({ media_type: z.literal("movie"), character: text, job: text }),
]);
const credits = z.looseObject({
  id,
  cast: z.array(work),
  crew: z.array(work).default([]),
});
const biography = person.extend({
  birthday: date.nullish(),
  also_known_as: z.array(z.string()).nullish(),
  deathday: date.nullish(),
  place_of_birth: text,
  biography: text,
  external_ids: z.object({ imdb_id: text }).nullish(),
  images: z.object({
    profiles: z.array(artwork.extend({
      width: ordinal.nullish(),
      height: ordinal.nullish(),
    })).default([]),
  }).nullish(),
  combined_credits: credits.omit({ id: true }),
});
const matches = z.looseObject({
  results: z.array(person.extend({
    known_for: z.array(z.object({ name: text, title: text })).nullish(),
  })),
  ...pagination,
});

const concurrent = new LookupSemaphore(6);
const fullShow = [
  "aggregate_credits",
  "external_ids",
  "keywords",
  "alternative_titles",
  "content_ratings",
  "translations",
  "images",
  "videos",
  "recommendations",
  "similar",
  "watch/providers",
  "episode_groups",
  "screened_theatrically",
  "reviews",
].join(",");

/** Server-side, read-only TMDB client. No account writes or background sync. */
export function tvMetadata(token: string, language = "en-US") {
  if (!token.trim()) throw new Error("TMDB read token required");
  async function read<T>(
    path: string,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
    query: Record<string, string> = {},
    localized = true,
  ) {
    const url = new URL("https://api.themoviedb.org/3/" + path);
    url.search = new URLSearchParams(
      localized ? { language, ...query } : query,
    ).toString();
    const release = await concurrent.acquire(
      signal ?? AbortSignal.timeout(15000),
    );
    try {
      // No persistent fetch cache. The provider keeps only a bounded in-memory
      // cache; the Authorization header is never part of a cache key or error.
      const response = await fetchOk(url, {
        signal,
        redirect: "error",
        cache: "no-store",
        headers: {
          Authorization: "Bearer " + token.trim(),
          Accept: "application/json",
        },
      });
      const parsed = schema.safeParse(await response.json());
      if (!parsed.success) throw new Error("Unexpected TMDB response");
      return parsed.data;
    } finally {
      release();
    }
  }
  const paged = (page: number) => ({
    page: String(id.max(500).parse(page)),
    include_adult: "false",
  });
  const searchShows = (text: string, page = 1, signal?: AbortSignal) =>
    read("search/tv", tvResults, signal, {
      query: title.max(200).parse(text),
      ...paged(page),
    });
  return {
    async search(text: string, signal?: AbortSignal) {
      if (!text.trim()) return [];
      return (await searchShows(text, 1, signal)).results;
    },
    searchShows,
    searchPeople(text: string, page = 1, signal?: AbortSignal) {
      return read("search/person", matches, signal, {
        query: title.max(200).parse(text),
        ...paged(page),
      });
    },
    trending(page = 1, signal?: AbortSignal) {
      return read("trending/tv/week", tvResults, signal, paged(page));
    },
    ranked(list: "top_rated" | "popular", page = 1, signal?: AbortSignal) {
      return read("tv/" + list, tvResults, signal, {
        page: String(id.max(500).parse(page)),
      });
    },
    show(showId: number, signal?: AbortSignal, full = false) {
      // TMDB filters artwork by language if language is specified. An
      // unfiltered call includes original, translated and text-free artwork.
      return read(
        "tv/" + id.parse(showId),
        details.refine((s) => s.id === showId),
        signal,
        { append_to_response: full ? fullShow : "aggregate_credits" },
        !full,
      );
    },
    schedule(showId: number, signal?: AbortSignal) {
      return read(
        "tv/" + id.parse(showId),
        schedule.refine(
          (s) =>
            s.id === showId &&
            [s.last_episode_to_air, s.next_episode_to_air].every(
              (e) => !e?.show_id || e.show_id === showId,
            ),
        ),
        signal,
      );
    },
    appearances(personId: number, signal?: AbortSignal) {
      return read(
        "person/" + id.parse(personId) + "/tv_credits",
        appearances.refine((p) => p.id === personId),
        signal,
      );
    },
    season(showId: number, seasonNumber: number, signal?: AbortSignal) {
      return read(
        "tv/" + id.parse(showId) + "/season/" + ordinal.parse(seasonNumber),
        seasonDetails.refine(
          (s) =>
            s.season_number === seasonNumber &&
            s.episodes.every(
              (e) =>
                e.season_number === seasonNumber &&
                (e.show_id === undefined || e.show_id === showId),
            ),
        ),
        signal,
        {
          append_to_response:
            "credits,aggregate_credits,images,videos,external_ids,translations,watch/providers",
        },
        false,
      );
    },
    episodeCast(
      showId: number,
      seasonNumber: number,
      episodeNumber: number,
      signal?: AbortSignal,
    ) {
      return read(
        "tv/" +
          id.parse(showId) +
          "/season/" +
          ordinal.parse(seasonNumber) +
          "/episode/" +
          ordinal.parse(episodeNumber) +
          "/credits",
        cast,
        signal,
      );
    },
    filmography(personId: number, signal?: AbortSignal) {
      return read(
        "person/" + id.parse(personId) + "/combined_credits",
        credits.refine((p) => p.id === personId),
        signal,
      );
    },
    person(personId: number, signal?: AbortSignal) {
      return read(
        "person/" + id.parse(personId),
        biography.refine((p) => p.id === personId),
        signal,
        {
          append_to_response:
            "combined_credits,external_ids,images,translations",
        },
        false,
      );
    },
  };
}

export type TmdbClient = ReturnType<typeof tvMetadata>;
export type TmdbRecord<K extends keyof TmdbClient> = Awaited<
  ReturnType<TmdbClient[K]>
>;
