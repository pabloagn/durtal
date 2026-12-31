import { describe, expect, it } from "vitest";
import {
  progress,
  seenRoles,
  undoWatch,
  watch,
  watchLogSchema,
  type Schedule,
} from "@/lib/shows/progress";

const start = watchLogSchema.parse({
  version: 1,
  showId: "show",
  shelf: "planned",
  events: [],
  showRating: 4.5,
  seasonRatings: { premiere: 3 },
  episodeRatings: { a: 5 },
});
const a = { id: "first", episodeId: "a", watchedOn: null };
const b = { id: "other", episodeId: "b", watchedOn: "2026-01-03" };
const schedule: Schedule = {
  showId: "show",
  ended: false,
  complete: true,
  episodes: [
    { id: "b", season: 1, number: 2, airDate: "2026-01-02" },
    { id: "special", season: 0, number: 1, airDate: "2025-12-31" },
    { id: "a", season: 1, number: 1, airDate: "2026-01-01" },
    { id: "c", season: 2, number: 1, airDate: "2026-02-01" },
  ],
};
const today = "2026-01-03";
const both = watch(watch(start, a), b);

describe("personal show history", () => {
  it("finds gaps, skips specials, and separates new releases from next up", () => {
    expect(progress(schedule, watch(start, b), today)).toMatchObject({
      next: { id: "a" },
      count: 1,
      aired: 2,
      upcoming: { id: "c" },
      queue: true,
    });
    expect(progress(schedule, both, today)).toMatchObject({
      status: "caught-up",
      next: null,
      queue: false,
    });
    expect(progress(schedule, both, "2026-02-01")).toMatchObject({
      status: "watching",
      next: { id: "c" },
    });
  });
  it("does not finish a partial schedule or count unseen undated episodes", () => {
    const ended = {
      ...schedule,
      ended: true,
      episodes: schedule.episodes.slice(0, 3),
    };
    expect(progress(ended, both, today).status).toBe("finished");
    expect(progress({ ...ended, complete: false }, both, today).status).toBe(
      "watching",
    );
    const unknown = { id: "new", season: 2, number: 1, airDate: null };
    expect(
      progress(
        { ...ended, episodes: [...ended.episodes, unknown] },
        both,
        today,
      ),
    ).toMatchObject({ status: "watching", next: null, aired: 2 });
  });
  it("preserves intentional pauses and drops as episodes air", () => {
    for (const shelf of ["paused", "dropped"] as const)
      expect(
        progress(schedule, { ...both, shelf }, "2026-02-01"),
      ).toMatchObject({ status: shelf, queue: false });
  });
  it("keeps repeat watches distinct from a retry, and undoes only the selected watch", () => {
    const again = watch(both, { ...a, id: "rewatch", watchedOn: today });
    expect(watch(again, a)).toBe(again);
    expect(progress(schedule, again, today).count).toBe(2);
    expect(undoWatch(again, "rewatch")).toEqual(both);
    expect(() => watch(again, { ...a, episodeId: "b" })).toThrow(/Conflicting/);
  });
  it("round trips unknown dates and independent ratings and rejects bad backup values", () => {
    expect(watchLogSchema.parse(JSON.parse(JSON.stringify(both)))).toEqual(
      both,
    );
    expect(watchLogSchema.safeParse({ ...both, showRating: 5.5 }).success).toBe(
      false,
    );
    expect(watchLogSchema.safeParse({ ...both, events: [a, a] }).success).toBe(
      false,
    );
    expect(() => watch(start, { ...a, watchedOn: "2026-02-30" })).toThrow();
    expect(() =>
      progress(schedule, { ...both, showId: "wrong" }, today),
    ).toThrow();
  });
  it("refuses ambiguous IDs and malformed schedules rather than combining views", () => {
    expect(() => watch(start, { ...a, episodeId: "a " })).toThrow();
    const regular = schedule.episodes[0];
    const invalid = [
      { ...regular, season: 0 },
      { ...regular, id: "new", airDate: "2026-02-29" },
    ];
    for (const entry of invalid)
      expect(() =>
        progress(
          { ...schedule, episodes: [...schedule.episodes, entry] },
          both,
          today,
        ),
      ).toThrow();
  });
  it("hides roles in unseen episodes and excludes a different actor", () => {
    const role = {
      personId: "actor",
      episodeId: "a",
      character: "The visitor",
    };
    expect(
      seenRoles(
        "actor",
        [role, { ...role, personId: "other" }, { ...role, episodeId: "c" }],
        both,
      ),
    ).toEqual([role]);
  });
});
