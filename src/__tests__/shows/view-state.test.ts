// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { ShowCard, ShowShelf } from "@/components/shows/cards";
import { EpisodeSummary } from "@/components/shows/episode-summary";
import { ShowFilterBar } from "@/components/shows/common";
import {
  changeEpisodeFilters,
  episodeFilters,
  filterQuery,
  releaseMonth,
  replaceShowParams,
  searchShows,
  selectedEpisodes,
} from "@/components/shows/view-state";
import { tracked } from "./fixture";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("next/font/google", () => ({ EB_Garamond: () => ({ className: "" }) }));
vi.mock("@/components/shows/provider", () => ({
  useShows: () => ({
    shows: [{ ...tracked(), posterFrame: { x: 20, y: 38, zoom: 1.25 } }],
    settings: { spoilers: true },
    busy: false,
  }),
}));

afterEach(() => {
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
});

it("keeps multi-select and ordering when searching, without rebuilding facets or retaining a stale page", () => {
  history.replaceState(
    null,
    "",
    "/shows?view=library&genre=Drama&genre=Comedy&sort=score&order=asc&page=3&perPage=24#list-start",
  );
  const original = filterQuery(new URLSearchParams(location.search));
  searchShows("library", "L’été & TV");
  const params = new URLSearchParams(location.search);
  expect(params.get("q")).toBe("L’été & TV");
  expect(params.getAll("genre")).toEqual(["Drama", "Comedy"]);
  expect(params.has("page")).toBe(false);
  expect(params.get("perPage")).toBe("24");
  expect(params.get("sort")).toBe("score");
  expect(params.get("order")).toBe("asc");
  expect(location.hash).toBe("");
  expect(filterQuery(params)).toEqual(original);
  replaceShowParams((next) => next.set("layout", "mosaic"), 2);
  expect(filterQuery(new URLSearchParams(location.search))).toEqual(original);
  expect(new URLSearchParams(location.search).get("page")).toEqual("2");
});

it("clearing a command-palette search stays in Discover and clears the autofocus flag", () => {
  history.replaceState(null, "", "/shows?q=the&focus=1&page=2&feed=popular");
  searchShows("discover", "");
  expect(location.pathname).toBe("/shows");
  expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({
    view: "discover",
    feed: "popular",
  });
});

it("counts viewings, tells remakes apart, keeps undated last and removes stale criteria", () => {
  const old = tracked();
  const remake = { ...old, id: 90, year: 2026, archived: true };
  const groups = episodeFilters(
    [
      { show: old, year: "unknown" },
      { show: old, year: "2021" },
      { show: remake, year: "2026" },
      { show: old, year: "2021" },
    ],
    "year",
    (row) => row.year,
  );
  expect(groups[0].options).toEqual([
    { value: "2026", label: "2026", count: 1 },
    { value: "2021", label: "2021", count: 2 },
    { value: "unknown", label: "Undated", count: 1 },
  ]);
  expect(groups[1].options).toEqual([
    { value: "88", label: "Example (2005)", count: 3 },
    { value: "90", label: "Example (2026) (removed)", count: 1 },
  ]);
  history.replaceState(null, "", "/shows?view=diary&page=4");
  changeEpisodeFilters({ year: ["2021", "2026"], show: ["90", "88", "12345"] });
  const params = new URLSearchParams(location.search);
  expect(params.get("view")).toBe("diary");
  expect(params.has("page")).toBe(false);
  expect(selectedEpisodes(params, groups)).toEqual({
    year: ["2026", "2021"],
    show: ["88", "90"],
  });
  changeEpisodeFilters({});
  expect(location.search).toBe("?view=diary");
});

it("uses the same calendar dates regardless of timezone and never puts hidden episode titles in the document", () => {
  expect(releaseMonth("2026-01")).toBe("January 2026");
  const show = tracked();
  const episode = {
    ...show.episodes[0],
    title: "A secret",
    airDate: "2026-12-31",
  };
  const row = { show, episode, date: episode.airDate, today: "2026-12-31" };
  const hidden = renderToStaticMarkup(
    createElement(EpisodeSummary, { ...row, hideTitle: true }),
  );
  expect(hidden).not.toContain("A secret");
  expect(hidden).toContain("Today");
  expect(hidden).toContain("?episode=1#episodes");
  expect(renderToStaticMarkup(createElement(EpisodeSummary, row))).toContain(
    "A secret",
  );
});

it("does not enumerate people to draw unrelated chips", () => {
  const markup = renderToStaticMarkup(
    createElement(ShowFilterBar, {
      label: "Shows",
      groups: [
        {
          key: "credit",
          label: "People",
          get options(): never {
            throw new Error("Loaded all people");
          },
        },
        {
          key: "genre",
          label: "Genre",
          options: [{ value: "Drama", label: "Drama" }],
        },
      ],
      filters: { genre: ["Drama"] },
      onChange: () => undefined,
      children: null,
    }),
  );
  expect(markup).toContain("Remove filter: Genre Drama");
});

it("uses the catalogue's compact personal rating, keeps the TMDB score separate, and preserves poster framing in Mosaic", () => {
  const show = {
    ...tracked(),
    score: 8.73,
    votes: 4238,
    rating: 4.5,
    count: 1,
  };
  const markup = renderToStaticMarkup(
    createElement(ShowCard, { hit: show, saved: show }),
  );
  expect(markup).toContain("Rated 4.5 out of 5");
  expect(markup).toContain("8.7");
  expect(markup).toContain("4,238 votes");
  expect(markup).toContain("1 of 2 aired episodes watched");
  const mosaic = renderToStaticMarkup(
    createElement(ShowShelf, { hits: [show], layout: "mosaic" }),
  );
  expect(mosaic).toContain("mosaic-tile");
  expect(mosaic).toContain("/shows/tmdb-88");
  expect(mosaic).toContain("original.jpg");
  expect(mosaic).toContain("object-position:20% 38%");
  expect(mosaic).toContain("transform:scale(1.25)");
  expect(mosaic).not.toContain("data-show-score");
});
