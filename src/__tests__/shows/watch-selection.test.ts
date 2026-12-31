import { describe, expect, it } from "vitest";
import { watchRanges, watchSelection, type Range } from "@/components/shows/watch-selection";
import type { ShowEpisode } from "@/lib/shows/types";

const today = "2026-12-30";
const episode = (
  id: string,
  season: number,
  number: number,
  airDate: string | null = today,
): ShowEpisode => ({
  id,
  season,
  number,
  airDate,
  title: id,
  overview: "",
  runtime: null,
  still: null,
});
const episodes = [
  episode("b", 1, 2),
  episode("special", 0, 1),
  episode("a", 1, 1),
  episode("next", 2, 1),
  episode("late", 2, 2),
  episode("future", 2, 3, "2027-01-01"),
  episode("unknown", 3, 1, null),
];
function select(
  range: Range,
  season = 1,
  boundary = "next",
  picked: string[] = [],
) {
  return watchSelection(
    episodes,
    today,
    new Set(["b"]),
    range,
    season,
    boundary,
    new Set(picked),
  ).map((e) => e.id);
}

describe("Mark episodes watched", () => {
  it("never offers an empty episode boundary or entire show when only specials remain", () => {
    expect(watchRanges([]).map((r) => r.value)).toEqual(["season", "pick"]);
    expect(watchRanges([episode("a", 1, 1)]).map((r) => r.value)).toEqual(["season", "through", "all", "pick"]);
  });
  it("skips repeats, unknown dates, future episodes and specials by default", () => {
    expect(select("all")).toEqual(["a", "next", "late"]);
  });
  it("uses season and episode numbers instead of provider order", () => {
    expect(select("through")).toEqual(["a", "next"]);
    expect(select("through", 1, "a")).toEqual(["a"]);
    expect(select("through", 1, "removed")).toEqual([]);
  });
  it("marks only missing episodes from the selected season, including explicit specials", () => {
    expect(select("season", 0)).toEqual(["special"]);
    expect(select("season", 1)).toEqual(["a"]);
    expect(select("season", 2)).toEqual(["next", "late"]);
    expect(select("season", 3)).toEqual([]);
  });
  it("accepts only eligible explicit picks", () => {
    expect(
      select("pick", 1, "", [
        "b",
        "special",
        "next",
        "future",
        "unknown",
        "gone",
      ]),
    ).toEqual(["special", "next"]);
    expect(select("pick")).toEqual([]);
  });
});
