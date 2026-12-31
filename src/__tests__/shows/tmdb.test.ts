import { afterEach, expect, it, vi } from "vitest";
import { tvMetadata } from "@/lib/shows/tmdb";

const client = tvMetadata("fixture-token", "es-MX");
const series = {
  id: 12,
  name: "A fictional show",
  first_air_date: "2026-01-01",
};
const season = { id: 42, name: "Extras", season_number: 0 };
const person = { id: 55, name: "A performer", character: "Guest" };
afterEach(() => vi.unstubAllGlobals());

it("keeps credentials in the header and sends only the requested search", async () => {
  const get = vi.fn().mockResolvedValue(Response.json({ results: [series] }));
  vi.stubGlobal("fetch", get);
  expect(await client.search(" ")).toEqual([]);
  expect(await client.search(" A & B ")).toEqual([series]);
  expect(get).toHaveBeenCalledOnce();
  const [url, init] = get.mock.calls[0];
  expect(url.origin + url.pathname).toBe(
    "https://api.themoviedb.org/3/search/tv",
  );
  expect(url.searchParams.get("query")).toBe("A & B");
  expect(url.searchParams.get("language")).toBe("es-MX");
  expect(url.href).not.toContain("fixture-token");
  expect(init.headers.Authorization).toBe("Bearer fixture-token");
  expect(init.redirect).toBe("error");
});
it("fetches show cast with the show, not once per episode", async () => {
  const get = vi
    .fn()
    .mockResolvedValue(
      Response.json({
        ...series,
        status: "Ended",
        seasons: [season],
        aggregate_credits: {
          cast: [
            { ...person, roles: [{ character: "Guest", episode_count: 3 }] },
          ],
        },
      }),
    );
  vi.stubGlobal("fetch", get);
  expect(
    (await client.show(12)).aggregate_credits.cast[0].roles[0].episode_count,
  ).toBe(3);
  expect(get.mock.calls[0][0].searchParams.get("append_to_response")).toBe(
    "aggregate_credits",
  );
  expect(get).toHaveBeenCalledOnce();
});
it("preserves specials, unknown dates and guest roles, and distinguishes films from shows", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        ...season,
        episodes: [
          {
            id: 10,
            season_number: 0,
            episode_number: 1,
            name: "Behind the scenes",
            air_date: "",
            runtime: null,
          },
        ],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ id: 10, cast: [], guest_stars: [person] }),
    )
    .mockResolvedValueOnce(
      Response.json({
        id: 55,
        cast: [
          { media_type: "tv", ...series },
          { media_type: "movie", id: 12, title: "A film" },
        ],
      }),
    );
  vi.stubGlobal("fetch", get);
  expect((await client.season(12, 0)).episodes[0].air_date).toBeNull();
  expect((await client.episodeCast(12, 0, 1)).guest_stars).toEqual([person]);
  expect((await client.filmography(55)).cast.map((c) => c.media_type)).toEqual([
    "tv",
    "movie",
  ]);
  expect(get.mock.calls.map(([url]) => url.pathname)).toEqual([
    "/3/tv/12/season/0",
    "/3/tv/12/season/0/episode/1/credits",
    "/3/person/55/combined_credits",
  ]);
});
it("refuses mismatched seasons and invalid input without exposing the token", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...season, episodes: [] }))
    .mockResolvedValueOnce(new Response("", { status: 429 }));
  vi.stubGlobal("fetch", get);
  expect(() => tvMetadata(" ")).toThrow();
  expect(() => client.show(-1)).toThrow();
  await expect(client.season(12, 1)).rejects.toThrow(
    "Unexpected TMDB response",
  );
  await expect(client.show(12)).rejects.toThrow(
    "api.themoviedb.org answered 429",
  );
  expect(get).toHaveBeenCalledTimes(2);
});
