import { describe, expect, it } from "vitest";
import {
  readBingers,
  planSeries,
  type BingersTables,
} from "@/lib/shows/bingers";
import { change, checkHistory } from "@/lib/shows/tracking";
import { filmRecord, missingMovies } from "../../../scripts/shows/films";
import { series, today, tracked } from "./fixture";

const instant = "2025-10-30T18:10:30.000Z";
const options = { watching: false, bulkDates: false };
const csv: BingersTables = {
  library:
    "\uFEFFtype,title,original_title,year,tvdb_id,tmdb_id,favorite,list_status,added_at,for_later_at,stopped_watching_at,hidden_at\r\n" +
    'show,"Example (2005)",Example,2005,123,88,yes,watching,' +
    instant +
    ",,,\r\n",
  watches:
    "type,title,tvdb_id,tmdb_id,season_number,episode_number,first_watched_at,last_watched_at,plays\r\n" +
    [1, 2]
      .map((n) =>
        ["episode", "Example", 123, 88, 1, n, instant, instant, 1].join(","),
      )
      .join("\r\n"),
  ratings: "type,title,rating\n",
  lists: "list_name,title\n",
};
const [entry] = readBingers(csv);
describe("Bingers API import", () => {
  it("makes one complete series request, with bulk progress undated by default", () => {
    const { request, events } = planSeries(
      entry,
      series,
      undefined,
      today,
      options,
    );
    expect(request?.action.type).toBe("import");
    if (request?.action.type !== "import") throw Error("Expected import");
    const { backup } = request.action;
    expect(backup.favourite).toBe(true);
    expect(backup.personal.log.events).toEqual(events);
    expect(events.map((e) => e.watchedOn)).toEqual([null, null]);
    checkHistory(series, backup.personal, today);
    expect(
      planSeries(entry, series, undefined, today, {
        ...options,
        bulkDates: true,
      }).events[0].watchedOn,
    ).toBe("2025-10-30");
  });
  it("keeps real individual dates and supports both unwatched shelf choices", () => {
    const single = { ...entry, watches: entry.watches.slice(0, 1) };
    expect(
      planSeries(single, series, undefined, today, options).events[0].watchedOn,
    ).toBe("2025-10-30");
    for (const watching of [true, false]) {
      const plan = planSeries(
        { ...entry, watches: [] },
        series,
        undefined,
        today,
        { ...options, watching },
      );
      expect(plan.request?.action).toMatchObject({
        type: "import",
        backup: {
          personal: {
            log: { shelf: watching ? "watching" : "planned", events: [] },
          },
        },
      });
    }
  });
  it("preserves existing viewings with different dates and does nothing on replay", () => {
    const here = tracked();
    const prior = { id: "prior", episodeId: "1", watchedOn: "2006-02-08" };
    here.log.events.push(prior);
    const step = planSeries(entry, here, here, today, options);
    expect(step.existing).toBe(1);
    expect(step.request?.revision).toBe(here.revision);
    if (step.request?.action.type !== "history")
      throw Error("Expected history");
    const saved = {
      ...here,
      ...change(
        here,
        here,
        step.request.action,
        step.request.requestId,
        today,
        instant,
      ),
    };
    expect(saved.log.events).toEqual([prior, ...step.events]);
    expect(planSeries(entry, saved, saved, today, options).request).toBeNull();
  });
  it("recognises a two-part premiere only with explicit evidence and no renumbering", () => {
    const schedule = {
      ...series,
      episodes: [
        { ...series.episodes[0], title: "Test (1) / Test (2)" },
        { ...series.episodes[1], number: 3 },
      ],
    };
    const plan = planSeries(entry, schedule, undefined, today, options);
    expect(plan.combined).toBe(1);
    expect(plan.events.map((e) => e.episodeId)).toEqual(["1"]);
    schedule.episodes[0].title = "Test";
    expect(() =>
      planSeries(entry, schedule, undefined, today, options),
    ).toThrow(/Unmatched/);
  });
  it("does not guess, restore an archived title or log a future episode", () => {
    expect(() =>
      planSeries(entry, { ...series, id: 89 }, undefined, today, options),
    ).toThrow(/title and year/);
    expect(() =>
      planSeries(entry, { ...series, year: 2015 }, undefined, today, options),
    ).toThrow(/title and year/);
    expect(() =>
      planSeries(
        entry,
        series,
        { ...tracked(), archived: true },
        today,
        options,
      ),
    ).toThrow(/archived/);
    expect(() =>
      planSeries(entry, series, undefined, "2004-01-01", options),
    ).toThrow(/Future/);
    expect(() =>
      planSeries(
        entry,
        { ...series, episodes: [...series.episodes, series.episodes[0]] },
        undefined,
        today,
        options,
      ),
    ).toThrow(/Conflicting/);
  });
  it("refuses orphaned, conflicting, duplicate and unsupported rows", () => {
    for (const changes of [
      { watches: csv.watches.replace("123,88", "123,99") },
      { watches: csv.watches.replace("123,88", "124,88") },
      { watches: csv.watches.replace(",1,2,", ",1,1,") },
      { watches: csv.watches.replace(/,1$/, ",2") },
      { ratings: csv.ratings + "show,Example,3" },
      { lists: csv.lists + "Favourites,Example" },
      { library: csv.library.replace("watching", "hidden") },
    ])
      expect(() => readBingers({ ...csv, ...changes })).toThrow();
  });
  it("keeps movies separate even when a series has the same TMDB number", () => {
    const items = readBingers({
      ...csv,
      library:
        csv.library +
        "movie,Film,Film,2005,,88,no,following," +
        instant +
        ",,,\r\n",
    });
    const movie = items.find((x) => x.type === "movie")!;
    expect(movie.watches).toHaveLength(0);
    const record = filmRecord(movie, {
      id: 88,
      title: "Film",
      original_title: "Film",
      release_date: "2005-01-01",
      runtime: 90,
    });
    expect(record.domain).toBe("film");
    expect(record.sections.realizations?.film_versions[0].runtime_seconds).toBe(
      5400,
    );
    expect(missingMovies([movie], [record])).toEqual([]);
    expect(() => missingMovies([movie], [{ ...record, sections: {} }])).toThrow(
      /existing film/,
    );
  });
});
