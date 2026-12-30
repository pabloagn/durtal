import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/shows/people", () => ({
  getPersonHref: vi.fn(async () => "/people/a-person"),
}));
import { GET as discover } from "@/app/api/shows/search/route";
import { GET as preview } from "@/app/api/shows/preview/[id]/route";
import { GET as creditList } from "@/app/api/shows/person/[id]/route";
import { fetchShow } from "@/lib/shows/provider";
import { showImage } from "@/lib/shows/image";
import type { ShowData } from "@/lib/shows/types";

const person = { id: 575, name: "A Person", profile_path: "/person.jpg" };
const actor = { ...person, character: "Lead" };
const writer = { ...person, job: "Writer" };
const guest = { id: 722, name: "A Guest", character: "Visitor" };
const show = {
  id: 121,
  name: "A Series",
  first_air_date: "2023-11-10",
  created_by: [person],
  poster_path: "/default.jpg",
  backdrop_path: "/default-wide.jpg",
  status: "Ended",
  seasons: [{ id: 842, season_number: 1, name: "One" }],
  aggregate_credits: {
    cast: [{ ...person, roles: [{ character: "Lead", episode_count: 2 }] }],
    crew: [
      {
        ...person,
        jobs: [
          { job: "Writer", episode_count: 1 },
          { job: "Producer", episode_count: 2 },
        ],
      },
    ],
  },
  images: {
    posters: [
      { file_path: "/other.jpg" },
      { file_path: "/default.jpg" },
      { file_path: "https://bad.example/evil" },
    ],
    backdrops: [],
  },
  "watch/providers": {
    results: {
      NL: {
        link: "https://www.themoviedb.org/tv/121/watch?locale=NL",
        flatrate: [{ provider_name: "Stream" }],
        ads: [{ provider_name: "Stream" }],
        rent: [{ provider_name: "Rent" }],
      },
      MX: {
        link: "https://untrusted.example",
        buy: [{ provider_name: "Buy" }],
      },
    },
  },
  homepage: "javascript:alert(1)",
  external_ids: { imdb_id: "tt12345" },
  videos: {
    results: [
      { site: "YouTube", type: "Trailer", key: "abcdefghijk", official: true },
    ],
  },
  recommendations: { results: [{ id: 222, name: "Recommendation" }] },
  similar: {
    results: [
      { id: 222, name: "Recommendation" },
      { id: 121, name: "A Series" },
    ],
  },
  translations: { note: "not for preview" },
};
const season = {
  ...show.seasons[0],
  credits: { cast: [actor], crew: [writer] },
  aggregate_credits: show.aggregate_credits,
  episodes: [
    {
      id: 339,
      season_number: 1,
      episode_number: 2,
      name: "Next",
      air_date: "2023-11-17",
      guest_stars: [guest],
    },
    {
      id: 338,
      season_number: 1,
      episode_number: 1,
      name: "First",
      air_date: "2023-11-10",
      crew: [writer],
    },
  ],
};
function get(path = "") {
  return new Request("http://localhost:3110/api/shows/" + path);
}
function params(id: string | number) {
  return { params: Promise.resolve({ id: String(id) }) };
}
const json = (v: unknown) => Response.json(v);
beforeEach(() => vi.stubEnv("TMDB_READ_ACCESS_TOKEN", "test-token"));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("searches titles and people together, pages results and coalesces simultaneous searches", async () => {
  const fetch = vi.fn(async (url: URL) => {
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("query")).toBe("A + B");
    return json(
      url.pathname.endsWith("tv")
        ? { results: [show], total_pages: 4 }
        : { results: [person], total_pages: 9 },
    );
  });
  vi.stubGlobal("fetch", fetch);
  const [a, b] = await Promise.all([
    discover(get("search?q=A%20%2B%20B&page=2")),
    discover(get("search?q=A%20%2B%20B&page=2")),
  ]);
  const data = await a.json();
  expect(data).toEqual(await b.json());
  expect(data).toMatchObject({
    shows: [{ title: "A Series", year: 2023 }],
    people: [{ title: "A Person", poster: "/person.jpg" }],
    page: 2,
    pages: 9,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("discovers weekly trending shows with no search and rejects unsafe or unbounded input before a call", async () => {
  const fetch = vi.fn(async (url: URL) => {
    expect(url.pathname).toBe("/3/trending/tv/week");
    return json({ results: [show] });
  });
  vi.stubGlobal("fetch", fetch);
  expect(await (await discover(get())).json()).toMatchObject({
    shows: [{ id: 121 }],
    people: [],
  });
  for (const bad of [
    "?q=" + "x".repeat(201),
    "?page=501",
    "?page=-1",
    "?page=1.5",
    "?q=x%00y",
  ])
    expect((await discover(get(bad))).status).toBe(400);
  for (const bad of [
    "1/2",
    "123?",
    "0",
    "-1",
    "3.2",
    "1e2",
    "123456789123456789",
  ]) {
    expect((await creditList(get(), params(bad))).status).toBe(400);
    expect((await preview(get(), params(bad))).status).toBe(400);
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("indexes exact cast, crew and guest episodes, limits the response to public metadata, and reuses preview on save", async () => {
  const fetch = vi.fn(async (url: URL) => {
    expect(url.searchParams.has("language")).toBe(false);
    return json(url.pathname.endsWith("/season/1") ? season : show);
  });
  vi.stubGlobal("fetch", fetch);
  const res = await preview(get(), params(121));
  expect(res.status).toBe(200);
  const data: ShowData = await res.json();
  expect(data.extra).toBeUndefined();
  expect(JSON.stringify(data)).not.toContain("test-token");
  expect(JSON.stringify(data)).not.toContain("not for preview");
  expect(data.providers).toEqual({
    NL: {
      link: "https://www.themoviedb.org/tv/121/watch?locale=NL",
      stream: ["Stream"],
      rent: ["Rent"],
      buy: [],
    },
  });
  expect(data.posters).toEqual(["/default.jpg", "/other.jpg"]);
  expect(data.backdrops).toEqual(["/default-wide.jpg"]);
  expect(data.related.map((r) => r.id)).toEqual([222]);
  expect(data.homepage).toBeNull();
  expect(data.trailer).toBe("https://www.youtube.com/watch?v=abcdefghijk");
  expect(data.episodes.map((e) => e.id)).toEqual(["338", "339"]);
  expect(data.credits).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ job: "Creator", id: 575 }),
      expect.objectContaining({ job: "Actor", character: "Lead", count: 2 }),
      expect.objectContaining({ job: "Writer", episodes: ["338"] }),
      expect.objectContaining({ job: "Guest Star", episodes: ["339"] }),
      expect.objectContaining({ job: "Producer", count: 2 }),
    ]),
  );
  expect(
    data.credits.find((c) => c.job === "Producer")?.episodes,
  ).toBeUndefined();
  expect((await fetchShow(121)).extra?.details).toMatchObject({
    translations: { note: "not for preview" },
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  await fetchShow(121, { refresh: true });
  expect(fetch).toHaveBeenCalledTimes(4);
});
it("checks ambiguous season memberships against individual episode credits", async () => {
  const one = {
    ...season,
    aggregate_credits: {
      cast: [{ ...person, roles: [{ character: "Lead", episode_count: 1 }] }],
      crew: [],
    },
  };
  const fetch = vi.fn(async (url: URL) => {
    const path = url.pathname;
    if (path.endsWith("/season/1")) return json(one);
    if (path.endsWith("/episode/1/credits"))
      return json({ id: 338, cast: [actor], guest_stars: [], crew: [writer] });
    if (path.endsWith("/episode/2/credits"))
      return json({ id: 339, cast: [], guest_stars: [guest], crew: [] });
    return json({ ...show, id: 122, aggregate_credits: one.aggregate_credits });
  });
  vi.stubGlobal("fetch", fetch);
  const s = await fetchShow(122);
  expect(s.credits.filter((c) => c.job === "Actor")).toEqual([
    expect.objectContaining({ id: 575, episodes: ["338"], count: 1 }),
  ]);
  expect(fetch).toHaveBeenCalledTimes(4);
});
it("fails closed on a mismatched or duplicate episode instead of replacing a good snapshot", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(json({ ...show, id: 123 }))
    .mockResolvedValueOnce(
      json({ ...season, episodes: [season.episodes[0], season.episodes[0]] }),
    );
  vi.stubGlobal("fetch", fetch);
  expect((await preview(get(), params(123))).status).toBe(502);
  fetch
    .mockResolvedValueOnce(json({ ...show, id: 123 }))
    .mockResolvedValueOnce(json({ ...season, id: 999 }));
  expect((await preview(get(), params(123))).status).toBe(502);
  fetch
    .mockResolvedValueOnce(json({ ...show, id: 123 }))
    .mockResolvedValueOnce(json(season));
  expect((await preview(get(), params(123))).status).toBe(200);
});
it("links a credited person to their shared identity and retains distinct roles and media with overlapping IDs", async () => {
  const fetch = vi.fn(async () =>
    json({
      ...person,
      combined_credits: {
        cast: [
          { id: 30, media_type: "tv", name: "Series", character: "The Guest" },
        ],
        crew: [
          { id: 30, media_type: "movie", title: "A Film", job: "Director" },
          { id: 30, media_type: "tv", name: "Series", job: "Writer" },
        ],
      },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const details = await (await creditList(get(), params(575))).json();
  expect(details.href).toBe("/people/a-person");
  expect(details.credits).toEqual([
    expect.objectContaining({ media: "movie", job: "Director" }),
    expect.objectContaining({ media: "tv", job: "The Guest · Writer" }),
  ]);
});
it("never exposes upstream diagnostics or secrets and allows recovery after a rate limit", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response("test-token", { status: 429 }))
    .mockResolvedValueOnce(new Response("test-token", { status: 401 }))
    .mockResolvedValueOnce(new Response("test-token", { status: 404 }))
    .mockRejectedValueOnce(new Error("test-token"));
  vi.stubGlobal("fetch", fetch);
  for (const status of [429, 503, 404, 502]) {
    const res = await preview(get(), params(999));
    expect(res.status).toBe(status);
    expect(await res.text()).not.toContain("test-token");
  }
  vi.stubEnv("TMDB_READ_ACCESS_TOKEN", "");
  expect((await discover(get())).status).toBe(503);
  expect(fetch).toHaveBeenCalledTimes(4);
});
it("constructs only TMDB image URLs with supported relative paths", () => {
  for (const bad of [
    "javascript:void(0)",
    "//other.example/x.jpg",
    "/../x.jpg",
    "https://other.example/x.png",
    "/x.svg",
    "/x.png?v=2",
    null,
    undefined,
  ])
    expect(showImage(bad)).toBe("");
  expect(showImage("/authorized.png", "wide")).toBe(
    "https://image.tmdb.org/t/p/w1280/authorized.png",
  );
});
