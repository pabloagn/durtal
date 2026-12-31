import { describe, expect, it } from "vitest";
import { showRole, viewedCredits } from "@/lib/shows/people";
import {
  collectionCountLine,
  collectionCounts,
  collectionMembersNoun,
} from "@/lib/collections/counts";
import { catalogueArtwork } from "@/lib/catalogue/artwork";
import { readRecord } from "@/lib/interchange/format";

describe("Shows in the shared catalogue", () => {
  it.each([
    ["Creator", "creator"],
    ["Actor", "cast"],
    ["Guest Star", "cast"],
    ["Executive Producer", "producer"],
    ["Teleplay", "writer"],
    ["Director", "director"],
    ["Director of Photography", "crew"],
  ])("maps %s to a shared role", (job, role) =>
    expect(showRole(job)).toBe("show." + role),
  );

  it("counts roles once per episode and rewatches once per event without revealing future roles", () => {
    const input = {
      episodes: [
        { id: "one", runtime: 42 },
        { id: "two", runtime: 70 },
      ],
      credits: [
        { job: "Actor", character: "Ray", episodes: ["one"] },
        { job: "Guest Star", character: "Spoiler", episodes: ["two"] },
        { job: "Actor", character: "Unknown episode" },
        { job: "Writer", episodes: ["one"] },
      ],
      events: [{ episodeId: "one" }, { episodeId: "one" }],
    };
    expect(viewedCredits(input)).toEqual({
      episodes: 1,
      views: 2,
      minutes: 84,
      characters: ["Ray"],
    });
    expect(viewedCredits({ ...input, events: [] }).characters).toEqual([]);
  });

  it("keeps show counts and nouns in single and mixed lists", () => {
    const show = { workId: "tv", work: { kind: "show" as const } };
    const book = { workId: "book", work: { kind: "book" as const } };
    expect(collectionMembersNoun({ collectionWorks: [show] })).toBe("shows");
    const mixed = { collectionWorks: [show, book] };
    expect(collectionCounts(mixed)).toEqual({ editionCount: 0, workCount: 2 });
    expect(collectionCountLine(mixed)).toBe("1 book · 1 show");
    expect(collectionMembersNoun(mixed)).toBe("items");
  });

  it("keeps local artwork local and allows only validated TMDB references", () => {
    expect(catalogueArtwork("poster/key")).toContain("/api/s3/read?");
    expect(catalogueArtwork("tmdb:/ray.jpg")).toBe(
      "https://image.tmdb.org/t/p/w185/ray.jpg",
    );
    expect(catalogueArtwork("tmdb:https://other.invalid/ray.jpg")).toBe("");
  });

  it("refuses a series without its viewing diary in legacy interchange", () => {
    expect(readRecord({ domain: "show" }, 0)).toMatchObject({
      ok: false,
      problems: [expect.stringContaining("Shows backup")],
    });
  });
});
