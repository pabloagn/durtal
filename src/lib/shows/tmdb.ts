import { z } from "zod";
import { fetchOk } from "@/lib/api/external-fetch";

// Keep third-party identifiers and audience votes separate from Durtal IDs
// and ratings. These are metadata for review, never personal history.
const id = z.number().int().positive();
const title = z.string().trim().min(1);
const date = z
  .union([z.iso.date(), z.literal(""), z.null()])
  .transform((value) => value || null);
const series = z.object({
  id,
  name: title,
  first_air_date: date.optional(),
  original_name: z.string().optional(),
  poster_path: z.string().nullish(),
  overview: z.string().nullish(),
});
const season = z.object({
  id,
  season_number: z.number().int().nonnegative(),
  name: title,
});
const person = z.object({
  id,
  name: title,
  profile_path: z.string().nullish(),
});
const role = person.extend({ character: z.string().nullish() });
const details = series.extend({
  status: z.string(),
  seasons: z.array(season),
  aggregate_credits: z.object({
    cast: z.array(
      person.extend({
        roles: z.array(
          z.object({
            character: z.string().nullish(),
            episode_count: z.number().int().nonnegative(),
          }),
        ),
      }),
    ),
  }),
});
const episode = z.object({
  id,
  name: title,
  episode_number: z.number().int().nonnegative(),
  season_number: z.number().int().nonnegative(),
  air_date: date,
  runtime: z.number().int().nonnegative().nullish(),
  still_path: z.string().nullish(),
  overview: z.string().nullish(),
  vote_average: z.number().min(0).max(10).optional(),
  vote_count: z.number().int().nonnegative().optional(),
});
const seasonDetails = season.extend({ episodes: z.array(episode) });
const cast = z.object({ id, cast: z.array(role), guest_stars: z.array(role) });
const credits = z.object({
  id,
  cast: z.array(
    z.discriminatedUnion("media_type", [
      z.object({
        media_type: z.literal("tv"),
        id,
        name: title,
        character: z.string().nullish(),
      }),
      z.object({
        media_type: z.literal("movie"),
        id,
        title,
        character: z.string().nullish(),
      }),
    ]),
  ),
});

/** Server-side, read-only TMDB client. No account writes or background sync. */
export function tvMetadata(token: string, language = "en-US") {
  if (!token.trim()) throw new Error("TMDB read token required");
  async function read<T>(
    path: string,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
    query: Record<string, string> = {},
  ) {
    const url = new URL("https://api.themoviedb.org/3/" + path);
    url.search = new URLSearchParams({ language, ...query }).toString();
    const response = await fetchOk(url, {
      signal,
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token.trim(),
        Accept: "application/json",
      },
    });
    const parsed = schema.safeParse(await response.json());
    if (!parsed.success) throw new Error("Unexpected TMDB response");
    return parsed.data;
  }
  const number = z.number().int().nonnegative();
  return {
    async search(text: string, signal?: AbortSignal) {
      if (!text.trim()) return [];
      const result = await read(
        "search/tv",
        z.object({ results: z.array(series) }),
        signal,
        { query: text.trim(), include_adult: "false" },
      );
      return result.results;
    },
    show(showId: number, signal?: AbortSignal) {
      return read(
        "tv/" + id.parse(showId),
        details.refine((s) => s.id === showId),
        signal,
        { append_to_response: "aggregate_credits" },
      );
    },
    season(showId: number, seasonNumber: number, signal?: AbortSignal) {
      return read(
        "tv/" + id.parse(showId) + "/season/" + number.parse(seasonNumber),
        seasonDetails.refine(
          (s) =>
            s.season_number === seasonNumber &&
            s.episodes.every((e) => e.season_number === seasonNumber),
        ),
        signal,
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
          number.parse(seasonNumber) +
          "/episode/" +
          number.parse(episodeNumber) +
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
  };
}
