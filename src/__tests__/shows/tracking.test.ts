import { describe, it, expect } from "vitest";
import {
  change,
  checkHistory,
  commandSchema,
  initial,
  measure,
  requestSchema,
} from "@/lib/shows/tracking";
import { diary, insights } from "@/lib/shows/diary";
import { planImport, exportShows, exportViewings } from "@/lib/shows/transfer";
import type { ShowAction, Personal } from "@/lib/shows/types";
import { series, today, tracked } from "./fixture";
const start = initial("test");
const view: ShowAction = {
  type: "watch",
  id: 88,
  episodeIds: ["1", "2", "1"],
  date: null,
};
const apply = (p: Personal, action: ShowAction, req = "request") =>
  change(series, p, action, req, today, "2026-01-02T00:00:00.000Z");

describe("Tracking a series", () => {
  it("finishes without guessing dates, does not double count retries, and undoes the exact event", () => {
    const p = apply(start, view);
    expect(start.log.events).toHaveLength(0);
    expect(p.log.events.map((e) => e.watchedOn)).toEqual([null, null]);
    expect(apply(p, view, "other")).toEqual(p);
    expect(measure(series, p, today).statusLabel).toBe("finished");
    const undone = apply(p, { type: "undo", id: 88, eventIds: ["request-1"] });
    expect(measure(series, undone, today)).toMatchObject({
      statusLabel: "watching",
      next: { id: "1" },
    });
  });
  it("protects earlier viewings through rewatch, pause, resume, completion and further rewatch", () => {
    const again: ShowAction = { type: "shelf", shelf: "rewatching", id: 88 };
    const p = apply(apply(start, view), again);
    expect(measure(series, p, today)).toMatchObject({
      statusLabel: "rewatching",
      count: 0,
    });
    const next = apply(p, { ...view, episodeIds: ["1"] }, "new");
    const paused = apply(next, { type: "shelf", id: 88, shelf: "paused" });
    expect(measure(series, paused, today).statusLabel).toBe("paused");
    const resumed = apply(paused, again);
    expect(measure(series, resumed, today).next?.id).toBe("2");
    const done = apply(resumed, view, "second");
    expect(done.log.events).toHaveLength(4);
    expect(measure(series, apply(done, again), today).count).toBe(0);
  });
  it("refuses a whole batch if one episode is wrong or the viewing is in the future", () => {
    expect(() => apply(start, { ...view, episodeIds: ["1", "19"] })).toThrow();
    expect(() => apply(start, { ...view, date: "2099-01-01" })).toThrow();
    expect(start.log.events).toHaveLength(0);
  });
  it("separates show, season and episode ratings and keeps only real changes in history", () => {
    const a: ShowAction = {
      type: "review",
      id: 88,
      key: "show",
      rating: 4.5,
      review: "Great",
    };
    const p = apply(apply(apply(start, a), { ...a, review: "Better" }), {
      ...a,
      key: "season:91",
      rating: 3,
    });
    const q = apply(p, { ...a, key: "episode:1", rating: 1.5 });
    expect(q.ratings).toHaveLength(3);
    expect(q.log).toMatchObject({
      showRating: 4.5,
      seasonRatings: { "91": 3 },
      episodeRatings: { "1": 1.5 },
    });
    expect(() => apply(q, { ...a, key: "episode:100" })).toThrow();
    expect(commandSchema.safeParse({ ...a, rating: 4.1 }).success).toBe(false);
  });
  it("refuses unrelated images, malformed requests and refreshes that would unlink history", () => {
    expect(() =>
      apply(start, { type: "edit", id: 88, poster: "/other.jpg" }),
    ).toThrow();
    expect(requestSchema.safeParse({ action: view }).success).toBe(false);
    expect(() =>
      checkHistory({ ...series, episodes: [] }, apply(start, view), today),
    ).toThrow();
  });
  it("includes rewatches once per viewing, with precise director credits and honest missing times", () => {
    const show = {
      ...tracked(),
      ...apply(
        apply(start, view),
        { ...view, episodeIds: ["1"], date: today, repeat: true },
        "again",
      ),
    };
    show.episodes = [show.episodes[0], { ...show.episodes[1], runtime: null }];
    const rows = diary([show]);
    expect(rows[0]).toMatchObject({ date: today, repeat: true });
    expect(insights(rows)).toMatchObject({
      repeats: 1,
      count: 1,
      runtime: 90,
      unknown: 1,
      directors: [{ value: 3 }],
    });
  });
});
describe("Moving between trackers", () => {
  it("matches accents and original names, refuses ambiguous shows and invalid dates, preserves unknown dates", () => {
    const s = tracked();
    const plan = planImport(
      "show,season,episode,watched_on\nEchantillon,1,2,\nExample,1,1,2025-01-01\nEchantillon,1,1,2025-13-01",
      [s, { ...s, id: 14, originalTitle: "Other" }],
      today,
    );
    expect(plan).toMatchObject({ unmatched: 2, viewings: 1 });
    expect(plan.steps[0].action).toMatchObject({
      id: 88,
      events: [{ episodeId: "2", watchedOn: null }],
    });
  });
  it("round-trips same-day repeats and never duplicates the same CSV event", () => {
    const s = {
      ...tracked(),
      ...apply(apply(start, view), { ...view, repeat: true }, "again"),
    };
    const csv = exportViewings([s]);
    expect(planImport(csv, [tracked()], today)).toMatchObject({
      viewings: 4,
      skipped: 0,
    });
    expect(planImport(csv, [s], today)).toMatchObject({
      viewings: 0,
      skipped: 4,
    });
  });
  it("exports only personal data, including lists and artwork overrides, skips existing shows", () => {
    const show = {
      ...tracked(),
      ...apply(start, view),
      collectionIds: ["c"],
      customPoster: "/alternate.jpg",
      notes: "hello",
    };
    const backup = exportShows({
      shows: [show],
      collections: [{ id: "c", name: "Best" }],
    });
    expect(backup).not.toContain("only on server");
    expect(planImport(backup, [], today).steps[0].action).toMatchObject({
      backup: {
        lists: ["Best"],
        notes: "hello",
        personal: { poster: "/alternate.jpg" },
      },
    });
    expect(planImport(backup, [show], today).steps).toEqual([]);
  });
});
