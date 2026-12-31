import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/shows/people", () => ({
  getShowPerson: vi.fn(async () => ({
    id: "saved-person", name: "My person", href: "/people/a-person",
    photo: "/saved.jpg", portrait: "/api/s3/read?key=mine.webp",
  })),
  withPeople: vi.fn(async (items: unknown[]) => items),
  saveShowPerson: vi.fn(async () => ({ id: "saved-person", href: "/people/a-person" })),
}));
import { GET as discover } from "@/app/api/shows/search/route";
import { GET as preview } from "@/app/api/shows/preview/[id]/route";
import { GET as creditList, POST as savePerson } from "@/app/api/shows/person/[id]/route";
import { saveShowPerson } from "@/lib/shows/people";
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
  vote_average: 8.861,
  vote_count: 2000,
  popularity: 51.6,
  original_language: "nl",
  type: "Miniseries",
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
        : { results: [{ ...person, known_for: [{ name: "An example", overview: "Not for the card" }] }], total_pages: 9 },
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
    people: [{ title: "A Person", poster: "/person.jpg", knownFor: "An example" }],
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
  expect(data).toMatchObject({
    score: 8.861,
    votes: 2000,
    popularity: 51.6,
    firstAir: "2023-11-10",
    originalLanguage: "nl",
    seriesType: "Miniseries",
  });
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
  const responses = [
    { ...season, episodes: [season.episodes[0], season.episodes[0]] },
    { ...season, id: 999 },
    season,
  ];
  const fetch = vi.fn(async (url: URL) =>
    json(
      url.pathname.endsWith("/season/1")
        ? responses.shift()
        : { ...show, id: 123 },
    ),
  );
  vi.stubGlobal("fetch", fetch);
  expect((await preview(get(), params(123))).status).toBe(502);
  expect((await preview(get(), params(123))).status).toBe(502);
  expect((await preview(get(), params(123))).status).toBe(200);
});

it("previews a series in one request and fetches all episodes on save without repeating the series lookup", async () => {
  const fetch = vi.fn(async (url: URL) =>
    json(url.pathname.endsWith("/season/1") ? season : { ...show, id: 124 }),
  );
  vi.stubGlobal("fetch", fetch);
  const response = await preview(get("preview/124?summary=1"), params(124));
  expect(response.status).toBe(200);
  const summary: ShowData = await response.json();
  expect(fetch).toHaveBeenCalledOnce();
  expect(summary.extra).toBeUndefined();
  expect(summary).toMatchObject({
    id: 124,
    seasons: [{ id: "842", number: 1, title: "One" }],
    episodes: [],
    providers: { NL: { stream: ["Stream"] } },
    posters: ["/default.jpg", "/other.jpg"],
    credits: expect.arrayContaining([
      expect.objectContaining({ job: "Actor", name: actor.name, count: 2 }),
      expect.objectContaining({ job: "Writer", name: writer.name }),
    ]),
  });
  expect(summary.credits.some((c) => c.episodes)).toBe(false);
  const saved = await fetchShow(124);
  expect(saved.episodes.map((e) => e.id)).toEqual(["338", "339"]);
  expect(saved.extra?.details).toMatchObject({ id: 124 });
  expect(
    saved.credits.some(
      (c) => c.job === "Guest Star" && c.episodes?.includes("339"),
    ),
  ).toBe(true);
  const full = await preview(get("preview/124"), params(124));
  expect((await full.json()).episodes).toHaveLength(2);
  expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual([
    "/3/tv/124",
    "/3/tv/124/season/1",
  ]);
  await fetchShow(124, { refresh: true });
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("links a credited person to their shared identity and retains distinct roles and media with overlapping IDs", async () => {
  const fetch = vi.fn(async () =>
    json({
      ...person,
      place_of_birth: "Amsterdam",
      also_known_as: ["A Person", " A. P. ", "A. P.", " "],
      known_for_department: "Acting",
      external_ids: { imdb_id: "nm111", secret: "hidden" },
      images: { profiles: [
        { file_path: "/person.jpg", width: 460, height: 690 },
        { file_path: "/large.jpg", width: 1024, height: 1536 },
        { file_path: "/large.jpg" },
        { file_path: "https://untrusted.example/portrait.jpg" },
      ] },
      combined_credits: {
        cast: [
          { id: 30, media_type: "tv", name: "Series", character: "The Guest", backdrop_path: "/series.jpg" },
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
  expect(details).toMatchObject({
    durtal: { name: "My person", portrait: "/api/s3/read?key=mine.webp" },
    portraits: [
      { path: "/large.jpg", width: 1024, height: 1536 },
      { path: "/person.jpg", width: 460, height: 690 },
    ],
    birthplace: "Amsterdam",
    aliases: ["A. P."],
    imdb: "https://www.imdb.com/name/nm111/",
    department: "Acting",
  });
  expect(JSON.stringify(details)).not.toMatch(/untrusted|hidden/);
  expect(details.credits).toEqual([
    expect.objectContaining({ media: "movie", job: "Director" }),
    expect.objectContaining({ media: "tv", job: "The Guest · Writer", backdrop: "/series.jpg" }),
  ]);
});
it("keeps saved artwork available during provider outages and refreshes edits with no provider request", async () => {
  const fetch = vi.fn(async () => new Response("", { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  const details = await (await creditList(get(), params(576))).json();
  expect(details).toMatchObject({
    unavailable: true, credits: [], name: "My person", photo: "/saved.jpg",
    durtal: { portrait: "/api/s3/read?key=mine.webp" },
  });
  const art = await creditList(get("person/576?art=1"), params(576));
  expect(art.headers.get("cache-control")).toContain("no-store");
  expect(await art.json()).toEqual({ durtal: details.durtal });
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("only saves an explicit same-origin request using the verified identity", async () => {
  const fetch = vi.fn(async () => json({ ...person, id: 577, combined_credits: { cast: [] } }));
  vi.stubGlobal("fetch", fetch);
  const submit = (action: object, site = "same-origin") =>
    savePerson(new Request(get("person/577"), {
      method: "POST",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site },
      body: JSON.stringify(action),
    }), params(577));
  expect((await submit({ action: "save" }, "cross-site")).status).toBe(403);
  expect((await submit({ action: "save", name: "Spoof" })).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
  await creditList(get(), params(577));
  expect(saveShowPerson).not.toHaveBeenCalled();
  expect((await submit({ action: "save" })).status).toBe(200);
  expect(saveShowPerson).toHaveBeenCalledWith(expect.objectContaining({
    id: 577, name: person.name, photo: person.profile_path,
  }));
  expect(fetch).toHaveBeenCalledTimes(1);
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

it.each(["people", "shows"] as const)(
  "retains successful results and retries only the missing %s search",
  async (unavailable) => {
    const fetch = vi.fn(async (url: URL) => {
      const category = url.pathname.endsWith("/tv") ? "shows" : "people";
      if (category === unavailable && failing)
        return new Response("test-token", { status: 429 });
      return json({
        results: [category === "shows" ? show : person],
        total_pages: 3,
      });
    });
    let failing = true;
    vi.stubGlobal("fetch", fetch);
    const url = "search?q=partial-" + unavailable;
    const first = await discover(get(url));
    expect(first.status).toBe(200);
    const result = await first.json();
    expect(result.unavailable).toBe(unavailable);
    expect(result[unavailable]).toEqual([]);
    expect(result[unavailable === "shows" ? "people" : "shows"]).toHaveLength(
      1,
    );
    expect(JSON.stringify(result)).not.toContain("test-token");
    failing = false;
    const retried = await (await discover(get(url))).json();
    expect(retried.unavailable).toBeUndefined();
    expect(retried).toMatchObject({
      shows: [{ id: 121 }],
      people: [{ id: 575 }],
      pages: 3,
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  },
);

it("keeps a failed search or trending request distinct from a valid empty result", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("test-token", { status: 429 })),
  );
  for (const path of ["search?q=both-failed", "search?page=7"]) {
    const result = await discover(get(path));
    expect(result.status).toBe(429);
    expect(await result.text()).not.toContain("test-token");
  }
});

it("keeps an episode with missing metadata, without making up air dates or accepting invalid dates", async () => {
  const sparse = {
    ...season,
    episodes: season.episodes.map((e, i) => ({
      ...e,
      name: i ? undefined : null,
      air_date: i ? undefined : null,
    })),
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(json({ ...show, id: 711 }))
    .mockResolvedValueOnce(json(sparse))
    .mockResolvedValueOnce(json({ ...show, id: 712 }))
    .mockResolvedValueOnce(
      json({
        ...sparse,
        episodes: [{ ...sparse.episodes[0], air_date: "2027-02-30" }],
      }),
    );
  vi.stubGlobal("fetch", fetch);
  expect((await fetchShow(711)).episodes).toMatchObject([
    { id: "338", title: "Episode 1", airDate: null },
    { id: "339", title: "Episode 2", airDate: null },
  ]);
  await expect(fetchShow(712)).rejects.toThrow("Unexpected TMDB response");
});

it("pages separate ranked feeds and never substitutes a feed for a title search", async () => {
  const fetch = vi.fn(async (url: URL) => {
    expect(url.searchParams.get("page")).toBe("3");
    return json({
      results: [url.pathname.endsWith("/person") ? person : show],
      total_pages: 42,
    });
  });
  vi.stubGlobal("fetch", fetch);
  for (const feed of ["popular", "top_rated", "popular"]) {
    const r = await discover(get("search?page=3&feed=" + feed));
    expect(await r.json()).toMatchObject({
      pages: 42,
      page: 3,
      shows: [{ score: 8.861, votes: 2000, popularity: 51.6 }],
      people: [],
    });
  }
  expect((await discover(get("search?page=3&feed=invalid"))).status).toBe(400);
  await discover(get("search?page=3&feed=popular&q=search"));
  expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual([
    "/3/tv/popular",
    "/3/tv/top_rated",
    "/3/search/tv",
    "/3/search/person",
  ]);
});
