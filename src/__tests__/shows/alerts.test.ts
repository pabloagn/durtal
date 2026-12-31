import { afterEach, expect, it, vi } from "vitest";
import {
  alertCheck,
  changedSchedules,
  dailyBatch,
  scheduleBatch,
  emptyAlerts,
  showAlerts,
} from "@/lib/shows/alerts";
import type { ShowSettings } from "@/lib/shows/types";
import type { Episode } from "@/lib/shows/progress";

vi.mock("server-only", () => ({}));
import { checkActor, checkSchedule } from "@/lib/shows/provider";

const settings: ShowSettings = {
  spoilers: true,
  region: "MX",
  episodes: true,
  premieres: true,
  announcements: true,
  changes: true,
  watchlist: true,
  actors: true,
};
const episode = (
  id: string,
  number: number,
  airDate: string | null,
  season = 1,
): Episode => ({ id, season, number, airDate });
const base = {
  id: 1,
  title: "A programme",
  archived: false,
  status: "Returning Series",
  seasons: [{ number: 1 }],
  log: { shelf: "watching" as const, events: [] },
  episodes: [
    episode("10", 1, "2027-07-20"),
    episode("11", 2, "2027-07-23"),
    episode("12", 3, "2027-07-23"),
  ],
};
const begin = () =>
  showAlerts([base], settings, "2027-07-01", emptyAlerts()).state;

it("silently records back seasons, dates without spoilers and upcoming releases on the first visit", () => {
  const { state, notices } = showAlerts(
    [base],
    settings,
    "2027-07-23",
    emptyAlerts(),
  );
  expect(notices).toEqual([]);
  expect(showAlerts([base], settings, "2027-07-24", state).notices).toEqual([]);
});

it("announces a premiere once in the week before it airs, again on the date, and groups a drop", () => {
  const next = (date: string, state = begin()) =>
    showAlerts([base], settings, date, state);
  expect(next("2027-07-12").notices).toEqual([]);
  const reminder = next("2027-07-13");
  expect(reminder.notices).toEqual([
    {
      id: "shows-1-soon-10",
      title: base.title,
      showId: 1,
      description: "Season 1 premieres on 20 July 2027.",
    },
  ]);
  expect(next("2027-07-19", reminder.state).notices).toEqual([]);
  const premiere = next("2027-07-20", reminder.state);
  expect(premiere.notices[0].description).toBe("Season 1 has premiered.");
  const drop = next("2027-07-23", premiere.state);
  expect(drop.notices.map((n) => n.description)).toEqual([
    "2 new episodes have aired.",
  ]);
  // Removing the inbox item does not change the independent observation state.
  expect(
    next("2027-07-24", JSON.parse(JSON.stringify(drop.state))).notices,
  ).toEqual([]);
});

it("ignores old schedule corrections, specials, undated broadcasts and logged episodes", () => {
  const show = {
    ...base,
    episodes: [
      episode("1", 1, "2026-07-12"),
      episode("2", 1, "2027-07-13", 0),
      episode("3", 1, null),
      episode("4", 1, "2027-07-10"),
    ],
    log: {
      ...base.log,
      events: [{ id: "event", episodeId: "4", watchedOn: null }],
    },
  };
  expect(showAlerts([show], settings, "2027-07-13", begin()).notices).toEqual(
    [],
  );
});

it("respects each group's opt-out, keeps the baseline current, and skips checks for paused and archived shows", () => {
  const muted = {
    ...settings,
    actors: false,
    episodes: false,
    premieres: false,
    changes: false,
    announcements: false,
  };
  expect(alertCheck([base], muted)).toBe("series=1&watchlist=1");
  const { state, notices } = showAlerts(
    [{ ...base, status: "Canceled", seasons: [{ number: 2 }] }],
    muted,
    "2027-07-23",
    begin(),
  );
  expect(notices).toEqual([]);
  expect(
    showAlerts(
      [{ ...base, status: "Canceled", seasons: [{ number: 2 }] }],
      settings,
      "2027-07-23",
      state,
    ).notices,
  ).toEqual([]);
  const planned = { ...base, log: { shelf: "planned" as const, events: [] } };
  expect(
    showAlerts([planned], settings, "2027-07-20", begin()).notices,
  ).toHaveLength(1);
  expect(
    showAlerts(
      [planned],
      { ...settings, watchlist: false },
      "2027-07-20",
      begin(),
    ).notices,
  ).toEqual([]);
  const started = {
    ...planned,
    log: {
      ...planned.log,
      events: [{ id: "seen", episodeId: "10", watchedOn: null }],
    },
  };
  expect(
    alertCheck([started], { ...settings, watchlist: false, actors: false }),
  ).toBe("series=1");
  for (const show of [
    { ...base, archived: true },
    ...(["paused", "dropped"] as const).map((shelf) => ({
      ...base,
      log: { shelf, events: [] },
    })),
  ]) {
    expect(alertCheck([show], { ...settings, actors: false })).toBe("");
    expect(showAlerts([show], settings, "2027-07-23", begin()).notices).toEqual(
      [],
    );
  }
});

it("reconciles a daily check with an older saved copy and later explicit refresh without repeating dismissed notices", () => {
  const live = {
    ...base,
    season: 2,
    status: "Canceled",
    episodes: [episode("21", 1, "2027-07-03", 2)],
  };
  const delta = showAlerts([base], settings, "2027-07-03", begin(), {
    series: [live],
    people: [],
  });
  expect(delta.notices.map((n) => n.description)).toEqual([
    "The series was cancelled.",
    "Season 2 has been listed on TMDB.",
    "Season 2 has premiered.",
  ]);
  const old = showAlerts([base], settings, "2027-07-04", delta.state);
  expect(old.notices).toEqual([]);
  const refreshed = showAlerts(
    [{ ...live, seasons: [{ number: 2 }] }],
    settings,
    "2027-07-04",
    old.state,
  );
  expect(refreshed.notices).toEqual([]);
  expect(
    showAlerts(
      [{ ...base, seasons: [{ number: 2 }] }],
      settings,
      "2027-07-05",
      refreshed.state,
    ).notices.map((n) => n.description),
  ).toEqual(["The series is returning."]);
});

it("alerts only on new productions for favourite actors, with a quiet first check and no retroactive credit flood", () => {
  const actor = { id: 500, name: "A performer" };
  const work = { id: 12, title: "The first show", firstAir: null };
  const prior = showAlerts([], settings, "2027-07-01", emptyAlerts(), {
    series: [],
    people: [{ ...actor, shows: [work] }],
  });
  expect(prior.notices).toEqual([]);
  const updates = {
    series: [],
    people: [
      {
        ...actor,
        shows: [
          work,
          { id: 13, title: "Backfill", firstAir: "1990-01-01" },
          { id: 14, title: "New show", firstAir: "2028-01-01" },
        ],
      },
    ],
  };
  const next = showAlerts([], settings, "2027-07-02", prior.state, updates);
  expect(next.notices).toEqual([
    {
      id: "shows-actor-500-14",
      title: "New show",
      description: "A performer has a new cast credit.",
      showId: 14,
    },
  ]);
  expect(
    showAlerts([], settings, "2027-07-03", next.state, updates).notices,
  ).toEqual([]);
  expect(
    showAlerts(
      [],
      { ...settings, actors: false },
      "2027-07-03",
      prior.state,
      updates,
    ).notices,
  ).toEqual([]);
});

it("bounds and rotates checks across the entire catalogue", () => {
  const series = Array.from({ length: 18 }, (_, i) => i);
  const batch = (day: string) => dailyBatch(series, 8, day);
  expect(batch("2027-01-01")).toHaveLength(8);
  expect(
    new Set([
      ...batch("2027-01-01"),
      ...batch("2027-01-02"),
      ...batch("2027-01-03"),
    ]).size,
  ).toBe(18);
  expect(dailyBatch(series.slice(0, 3), 8, "2027-01-01")).toEqual([0, 1, 2]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("uses only single-resource schedule and cast calls, coalesces requests and omits private and spoiler metadata", async () => {
  vi.stubEnv("TMDB_READ_ACCESS_TOKEN", "test-token");
  const fetch = vi.fn(async (url: URL) => {
    if (url.pathname === "/3/tv/100")
      return Response.json({
        id: 100,
        name: "Any",
        status: "Returning Series",
        seasons: [{ id: 700, name: "one", season_number: 1 }],
        last_episode_to_air: null,
        next_episode_to_air: {
          id: 19,
          show_id: 100,
          name: "Secret title",
          overview: "Plot twist",
          air_date: "2027-07-10",
          episode_number: 3,
          season_number: 1,
        },
      });
    if (url.pathname === "/3/person/42/tv_credits")
      return Response.json({
        id: 42,
        cast: [
          {
            id: 700,
            name: "New show",
            first_air_date: "",
            character: "Secret role",
          },
          { id: 700, name: "New show", first_air_date: "" },
        ],
        crew: [{ id: 701, name: "Ignored" }],
      });
    throw Error("Unexpected API request");
  });
  vi.stubGlobal("fetch", fetch);
  const actor = { id: 42, name: "Person" };
  const [series, person] = await Promise.all([
    checkSchedule(100),
    checkActor(actor),
    checkSchedule(100),
    checkActor(actor),
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(series).toEqual({
    id: 100,
    status: "Returning Series",
    season: 1,
    counts: [],
    episodes: [episode("19", 3, "2027-07-10")],
  });
  expect(person).toEqual({
    ...actor,
    shows: [{ id: 700, title: "New show", firstAir: null }],
  });
});

it("refreshes only tracked shows whose episode list or air dates changed, even when alerts are muted", () => {
  const live = {
    id: base.id,
    status: base.status,
    season: 1,
    episodes: [base.episodes[1]],
  };
  const check = (
    change: Partial<
      import("@/lib/shows/alerts").AlertUpdates["series"][number]
    >,
  ) =>
    changedSchedules(
      [base],
      {
        ...settings,
        episodes: false,
        premieres: false,
        changes: false,
        announcements: false,
      },
      { series: [{ ...live, ...change }], people: [] },
    );
  expect(check({})).toEqual([]);
  expect(check({ episodes: [] })).toEqual([]);
  expect(check({ episodes: [{ ...live.episodes[0], airDate: null }] })).toEqual(
    [],
  );
  expect(check({ counts: [{ season: 1, count: 2 }] })).toEqual([]);
  expect(check({ counts: [{ season: 1, count: 4 }] })).toEqual([1]);
  expect(check({ episodes: [episode("12", 3, "2027-07-21")] })).toEqual([1]);
  expect(check({ episodes: [episode("13", 4, "2027-07-28")] })).toEqual([1]);
  expect(check({ season: 2 })).toEqual([1]);
  expect(check({ status: "Ended" })).toEqual([1]);
  expect(check({ id: 99 })).toEqual([]);
  expect(
    changedSchedules([{ ...base, archived: true }], settings, {
      series: [{ ...live, season: 3 }],
      people: [],
    }),
  ).toEqual([]);
});

it("prioritises all currently airing shows over older completed series and checks for revivals", () => {
  const past = Array.from({ length: 50 }, (_, id) => ({ id, ended: true }));
  const current = Array.from({ length: 7 }, (_, id) => ({
    id: id + 100,
    ended: false,
  }));
  const selected = scheduleBatch([...past, ...current], "2027-07-01");
  expect(selected).toHaveLength(8);
  expect(selected.filter((s) => !s.ended)).toEqual(current);
  expect(scheduleBatch(current, "2027-07-01")).toEqual(current);
});
