import { describe, expect, it } from "vitest";
import {
  filterShows,
  readFilters,
  showGroups,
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
