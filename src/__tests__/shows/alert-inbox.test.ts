// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ShowAlerts } from "@/components/shows/alerts";
import { getEntries, remove, resetForTests } from "@/lib/notifications/history";
import { tracked, today } from "./fixture";

vi.mock("@/components/shows/common", () => ({
  showHref: ({ id }: { id: number }) => "/shows/tmdb-" + id,
}));
vi.mock("@/components/shows/provider", () => ({ useShows: () => context }));
const context = {
  shows: [tracked()],
  today,
  loading: false,
  busy: false,
  settings: {
    episodes: true,
    premieres: true,
    changes: true,
    announcements: true,
    actors: false,
    watchlist: true,
  },
  refreshSchedules: vi.fn(),
};
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  localStorage.clear();
  resetForTests();
  context.shows = [tracked()];
  context.refreshSchedules
    .mockReset()
    .mockImplementation(async (ids: number[]) => ids);
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetForTests();
});
async function visit() {
  act(() =>
    root.render(createElement(StrictMode, null, createElement(ShowAlerts))),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(550);
  });
}

it("checks on return from a hidden first visit even when the library was unchanged", async () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ series: [], people: [] }));
  vi.stubGlobal("fetch", fetch);
  try {
    await visit();
    expect(fetch).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(550);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    hidden.mockRestore();
  }
});

it("coalesces strict-mode visits, links to the show, patches one change and never resurrects a dismissed alert on reload", async () => {
  const newEpisode = { id: "3", season: 1, number: 3, airDate: today };
  const fetch = vi.fn(async () =>
    Response.json({
      series: [{ id: 88, status: "Ended", season: 1, episodes: [newEpisode] }],
      people: [],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  await visit();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(context.refreshSchedules).toHaveBeenCalledWith([88]);
  expect(getEntries()).toMatchObject([
    {
      link: { href: "/shows/tmdb-88" },
      description: "Season 1, episode 3 has aired.",
      count: 1,
    },
  ]);
  remove(getEntries()[0].id);
  resetForTests();
  act(() => root.render(null));
  const show = tracked();
  show.episodes.push({ ...show.episodes[0], ...newEpisode });
  context.shows = [show];
  await visit();
  expect(getEntries()).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(context.refreshSchedules).toHaveBeenCalledTimes(1);
});

it("still compares saved dates offline and never requests a refresh after a failed check", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error("Offline")));
  await visit();
  const show = tracked();
  show.episodes[1].airDate = today;
  context.shows = [show];
  await visit();
  expect(getEntries()[0].description).toBe("Season 1, episode 2 has aired.");
  expect(context.refreshSchedules).not.toHaveBeenCalled();
});

it("retries interrupted syncs on a later visible visit and skips the IDs that succeeded", async () => {
  const other = { ...tracked(), id: 99 };
  context.shows = [tracked(), other];
  const fetch = vi.fn(async () =>
    Response.json({
      series: [88, 99].map((id) => ({
        id,
        status: "Ended",
        season: 2,
        episodes: [],
      })),
      people: [],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  context.refreshSchedules.mockResolvedValueOnce([88]);
  await visit();
  expect(context.refreshSchedules).toHaveBeenNthCalledWith(1, [88, 99]);
  act(() => root.render(null));
  await visit();
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  act(() => root.render(null));
  await visit();
  expect(context.refreshSchedules).toHaveBeenNthCalledWith(2, [99]);
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  act(() => root.render(null));
  await visit();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(getEntries()).toHaveLength(2);
});

it("limits failed and partial checks to two retries and keeps the result of a partial check", async () => {
  const fetch = vi
    .fn(async () =>
      Response.json({
        series: [{ id: 88, status: "Ended", season: 2, episodes: [] }],
        people: [],
        partial: true,
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 502 }));
  vi.stubGlobal("fetch", fetch);
  await visit();
  for (const minutes of [1, 5, 30, 60, 60]) {
    await vi.advanceTimersByTimeAsync(minutes * 60_000);
    act(() => root.render(null));
    await visit();
  }
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(context.refreshSchedules).toHaveBeenCalledTimes(1);
  expect(getEntries()).toHaveLength(1);
});
