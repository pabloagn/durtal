import { describe, expect, it } from "vitest";
import {
  filterShows,
  readFilters,
  showGroups,
  showOrder,
  writeFilters,
} from "@/lib/shows/library-filters";
import { tracked } from "./fixture";
import type { Show } from "@/lib/shows/types";

const shows: Show[] = [
  {
    ...tracked(),
    id: 1,
    title: "Zulu",
    genres: ["Crime", "Drama"],
    statusLabel: "watching",
    favourite: true,
    tags: ["Rain, snow"],
    collectionIds: ["list:1"],
    networks: ["HBO"],
    rating: 8,
  },
  {
    ...tracked(),
    id: 2,
    title: "Alpha",
    genres: ["Comedy"],
    statusLabel: "finished",
    anathema: true,
    tags: ["Rain, snow", "Other"],
    collectionIds: ["list:2"],
    networks: ["BBC"],
    year: 2020,
  },
  {
    ...tracked(),
    id: 3,
    title: "Beta",
    genres: ["Drama"],
    statusLabel: "planned",
    year: null,
    rating: 6,
  },
  {
    ...tracked(),
    id: 4,
    title: "Removed",
    archived: true,
    statusLabel: "finished",
    genres: ["History"],
  },
];
const ids = (filters: Record<string, string[]>, query = "", sort = "title") =>
  filterShows(shows, filters, query, sort).map((s) => s.id);

describe("Shows library controls", () => {
  it("combines options within a group and intersects groups without duplicates", () => {
    expect(
      ids({
        genre: ["Crime", "Comedy", "Drama"],
        status: ["watching", "finished"],
      }),
    ).toEqual([2, 1]);
    expect(
      ids({
        mark: ["anathema", "favourite"],
        genre: ["Comedy", "Drama"],
        network: ["HBO"],
      }),
    ).toEqual([1]);
    expect(
      ids({ tag: ["Rain, snow", "Other"], collection: ["list:1", "list:2"] }),
    ).toEqual([2, 1]);
    expect(ids({ genre: ["Crime"], tag: ["Crime"] })).toEqual([]);
  });
  it("keeps removed items opt-in, including when combined with active statuses", () => {
    expect(ids({})).toEqual([2, 3, 1]);
    expect(ids({ status: ["finished"] })).toEqual([2]);
    expect(ids({ status: ["archived", "watching"] })).toEqual([4, 1]);
    expect(
      ids(readFilters(new URLSearchParams("filter=archived"), true)),
    ).toEqual([2, 3, 1]);
  });
  it("keeps search independent of filters and sorts unknown years last", () => {
    expect(
      ids({ genre: ["Comedy", "Drama"] }, "echantillon example bbc"),
    ).toEqual([2]);
    expect(ids({}, "", "oldest")).toEqual([1, 2, 3]);
    expect(ids({}, "", "year")).toEqual([2, 1, 3]);
    expect(ids({}, "", "rating")).toEqual([1, 3, 2]);
    expect(ids({}, "", "reverse")).toEqual([1, 3, 2]);
    expect(shows.map((s) => s.id)).toEqual([1, 2, 3, 4]);
  });
  it("does not assemble an actor name from unrelated cast members", () => {
    const show = tracked();
    const credit = show.credits[0];
    show.credits = [
      { ...credit, name: "Scott Price" },
      { ...credit, name: "Mary Ryan" },
    ];
    expect(filterShows([show], {}, "Scott Ryan", "title")).toEqual([]);
    expect(filterShows([show], {}, "Ryan Mary drama", "title")).toEqual([show]);
  });
  it("round-trips detail links and repeated values with punctuation and clears legacy keys", () => {
    const params = new URLSearchParams(
      "view=library&filter=archived&list=collection:list%3A1&list=tag:Rain%2C+snow&genre=Drama&genre=Crime&genre=Drama",
    );
    const filters = readFilters(params, false);
    expect(filters).toMatchObject({
      collection: ["list:1"],
      tag: ["Rain, snow"],
      genre: ["Drama", "Crime"],
      status: ["archived"],
    });
    writeFilters(params, filters);
    expect(readFilters(params, false)).toEqual(filters);
    writeFilters(params, {});
    expect(params.toString()).toBe("view=library");
  });
  it("counts only active options by default and keeps stale filters removable", () => {
    const groups = showGroups(shows, [], false, { tag: ["Gone"] });
    const options = (key: string) => groups.find((g) => g.key === key)?.options;
    expect(options("genre")).toContainEqual({
      value: "Drama",
      label: "Drama",
      count: 2,
    });
    expect(options("genre")?.some((o) => o.value === "History")).toBe(false);
    expect(options("tag")).toContainEqual({
      value: "Gone",
      label: "Gone",
      count: 0,
    });
    expect(
      showGroups([shows[2]], [], true, {}).some((g) => g.key === "status"),
    ).toBe(false);
  });
});

describe("TMDB library order and facets", () => {
  it("honours explicit direction, old saved links and safe defaults", () => {
    expect(showOrder("score")).toEqual({ sort: "score", order: "desc" });
    expect(showOrder("score", "asc")).toEqual({ sort: "score", order: "asc" });
    expect(showOrder("reverse")).toEqual({ sort: "title", order: "desc" });
    expect(showOrder("oldest")).toEqual({ sort: "year", order: "asc" });
    expect(showOrder("next", "invalid")).toEqual({
      sort: "next",
      order: "asc",
    });
    expect(showOrder("unknown", "invalid")).toEqual({
      sort: "recent",
      order: "desc",
    });
  });
  const ranked: Show[] = [
    {
      ...shows[0],
      score: 8.212,
      votes: 750,
      popularity: 10.5,
      firstAir: "2005-10-12",
      originalLanguage: "fr",
      seriesType: "Miniseries",
    },
    {
      ...shows[1],
      score: 8.212,
      votes: 1400,
      popularity: 8.999,
      firstAir: "2005-10-13",
      year: 2005,
      originalLanguage: "en",
      seriesType: "Scripted",
    },
    {
      ...shows[2],
      score: 8.214,
      votes: 42,
      popularity: 0,
      firstAir: "2005-05-13",
      year: 2005,
      aired: 7,
      originalLanguage: "en",
      seasons: [{ ...shows[2].seasons[0], number: 0 }],
      upcoming: { ...shows[0].episodes[0], airDate: "2027-01-01" },
    },
    {
      ...tracked(),
      id: 9,
      title: "Unrated",
      score: 0,
      votes: 0,
      year: null,
      rating: null,
      seasons: [...tracked().seasons, { ...tracked().seasons[0], number: 2 }],
    },
  ];
  const order = (by: string, direction?: "asc" | "desc") =>
    filterShows(ranked, {}, "", by, direction).map((s) => s.id);
  it("uses full precision, votes for ties, and puts unrated shows last either way", () => {
    expect(order("score")).toEqual([3, 2, 1, 9]);
    expect(order("score", "asc")).toEqual([2, 1, 3, 9]);
    expect(order("rating", "asc")).toEqual([3, 1, 2, 9]);
    expect(order("votes")).toEqual([2, 1, 3, 9]);
    expect(order("popularity")).toEqual([1, 2, 3, 9]);
    expect(order("popularity", "asc")).toEqual([3, 2, 1, 9]);
    expect(order("year")).toEqual([2, 1, 3, 9]);
    expect(order("oldest")).toEqual([3, 1, 2, 9]);
    expect(order("next")[0]).toBe(3);
    expect(order("next", "desc")[0]).toBe(3);
    expect(order("seasons")).toEqual([9, 2, 1, 3]);
    expect(order("aired")[0]).toBe(3);
    expect(ranked.map((s) => s.id)).toEqual([1, 2, 3, 9]);
  });
  it("uses the displayed score for bands, combining the user's chosen ranges", () => {
    const data = [
      ...ranked,
      { ...ranked[0], id: 10, score: 7.987, votes: 100 },
    ];
    const filters = {
      score: ["8–8.9"],
      votes: ["100–499", "500–999"],
      language: ["fr"],
      broadcast: ["Ended"],
      decade: ["2000s"],
      seriesType: ["Miniseries"],
      country: ["FR"],
    };
    expect(
      filterShows(data, filters, "french", "votes").map((s) => s.id),
    ).toEqual([1, 10]);
    const params = new URLSearchParams("view=watchlist&sort=score&order=asc");
    writeFilters(params, filters);
    expect(readFilters(params, true)).toMatchObject(filters);
    expect(params.get("order")).toBe("asc");
    const labels = showGroups(data, [], false, {}).find(
      (g) => g.key === "score",
    )!.options;
    expect(labels.map((o) => [o.label, o.count])).toEqual([
      ["8–8.9", 4],
      ["Unrated", 1],
    ]);
  });
  it("sorts beyond the first page and retains missing scores without assigning a zero", () => {
    const data = Array.from({ length: 125 }, (_, i) => ({
      ...ranked[0],
      id: i + 1,
      score: i / 20 || null,
    }));
    expect(filterShows(data, {}, "", "score").map((s) => s.id)).toEqual(
      data.map((s) => s.id).reverse(),
    );
    expect(filterShows(data, {}, "", "score", "asc").at(-1)?.id).toBe(1);
    expect(
      filterShows(
        [{ ...ranked[0], votes: 0 }],
        { score: ["Unrated"] },
        "",
        "score",
      ),
    ).toHaveLength(1);
  });
});
