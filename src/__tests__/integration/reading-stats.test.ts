import { requireDisposableDatabaseUrl, resetDisposableDatabase } from "./helpers/disposable-database";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { renderToStaticMarkup } from "react-dom/server";
import { sql } from "drizzle-orm";
import type { ReactNode } from "react";
import * as schema from "@/lib/db/schema";

// Explicit opt-in only: never load DATABASE_URL or any live environment files.
const url = process.env.DURTAL_READING_STATS_TEST_DATABASE_URL;
if (url) requireDisposableDatabaseUrl(url, "sln456_reading_stats");
if (url) {
  const parsed = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(parsed.hostname) || parsed.pathname !== "/sln456_reading_stats")
    throw new Error("Reading stats tests require a disposable local sln456_reading_stats database");
}
const client = url ? postgres(url, { prepare: false, max: 6, onnotice: () => {} }) : null;
const testDb = client ? drizzle(client, { schema }) : null;
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get: (_, prop) => {
        if (!testDb) throw new Error("Local test database required");
        return Reflect.get(testDb, prop);
      },
    },
  ),
}));
vi.mock("@/lib/cache", () => ({
  cached: (fn: unknown) => fn,
  invalidate: vi.fn(),
  CACHE_TAGS: new Proxy({}, { get: (_, prop) => String(prop) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/activity/record", () => ({ recordActivity: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), usePathname: () => "/reading/year" }));
// EB Garamond loads through next/font, which needs the Next compiler
vi.mock("@/components/shared/prose", () => ({ Prose: ({ children }: { children: ReactNode }) => children }));
import { addSession, finishReading, logProgress, startReading, startTimer } from "@/lib/actions/reading";
import { getWorkCount } from "@/lib/actions/works";
import { loadReading } from "@/lib/reading/service";
import { readingToday } from "@/lib/reading/day";
import { addDays } from "@/lib/reading/goals";
import { readingRatingOverAllSql, readingRatingSql, tasteRatingSql } from "@/lib/reading/summary";
import { resultRows } from "@/lib/harmonization/store";
import {
  abandoned,
  activeIn,
  authorStats,
  eras,
  finishedYears,
  insightInputs,
  languages,
  lengthAndPace,
  onThisDay,
  overTheYear,
  ratings,
  readingDays,
  recommenderStats,
  shelfTime,
  statsYears,
  unreadPile,
  whereAndHow,
  yearNumbers,
  yearReview,
} from "@/lib/reading/stats";
import ReadingYearsPage from "@/app/(catalogue)/reading/(tabs)/year/page";
import YearInReviewPage from "@/app/(catalogue)/reading/year/[year]/page";

/* Reading stats and the Year in review against PostgreSQL (SLN-456). */

const YEAR = 2025;
const ZONE = "Europe/Amsterdam";

describe.skipIf(!url)("reading stats with PostgreSQL", () => {
  const q = (text: string, params: unknown[] = []) => client!.unsafe(text, params as postgres.ParameterOrJSON<never>[]);
  const value = async <T = string>(text: string, params: unknown[] = []) => Object.values((await q(text, params))[0] ?? {})[0] as T;

  beforeAll(async () => {
    await resetDisposableDatabase(url!, "sln456_reading_stats");
  }, 60000);
  afterAll(async () => {
    await client?.end();
  });

  let amsterdam = "";
  let mexico = "";
  let kindle = "";
  beforeEach(async () => {
    await resetDisposableDatabase(url!, "sln456_reading_stats", { emptyLocations: true });
    await q(`delete from app_settings`);
    amsterdam = await value(`insert into locations(name, type) values ('Amsterdam', 'physical') returning id`);
    mexico = await value(`insert into locations(name, type) values ('Mexico City', 'physical') returning id`);
    kindle = await value(`insert into locations(name, type) values ('Kindle', 'digital') returning id`);
  }, 30000);

  let serial = 0;
  const book = async (title: string, o: { rating?: number | null; language?: string | null; year?: number | null; kind?: string } = {}) =>
    value(`insert into works(title, slug, rating, original_language, original_year, kind, catalogue_status) values ($1, $2, $3, $4, $5, $6, $7) returning id`, [
      title,
      `book-${++serial}`,
      o.rating ?? null,
      o.language === undefined ? "en" : o.language,
      o.year ?? null,
      o.kind ?? "book",
      // Owned is an accessioned book with a copy (SLN-886); other kinds stay tracked
      (o.kind ?? "book") === "book" ? "accessioned" : "tracked",
    ]);
  const edition = (workId: string, o: { pages?: number | null; language?: string } = {}) =>
    value(`insert into editions(work_id, title, language, page_count) values ($1, 'E', $2, $3) returning id`, [workId, o.language ?? "en", o.pages === undefined ? 300 : o.pages]);
  const copy = (editionId: string, o: { at?: string; status?: string; acquired?: string | null } = {}) =>
    value(`insert into instances(edition_id, location_id, status, acquisition_date) values ($1, $2, $3, $4::date) returning id`, [
      editionId,
      o.at ?? amsterdam,
      o.status ?? "available",
      o.acquired ?? null,
    ]);
  interface Past {
    on?: string | null;
    precision?: string;
    status?: string;
    format?: string;
    pages?: number | null;
    startPage?: number | null;
    startedOn?: string | null;
    startedPrecision?: string;
    rating?: number | null;
    editionId?: string | null;
    instanceId?: string | null;
    locationId?: string | null;
    percent?: number | null;
    reason?: string | null;
  }
  /** A reading inserted as it is, with no sessions */
  const past = (workId: string, o: Past = {}) => {
    const on = o.on === undefined ? `${YEAR}-03-14` : o.on;
    return value(
      `insert into readings(work_id, status, format, started_on, started_precision, finished_on, finished_precision, total_pages, start_page, rating,
         edition_id, instance_id, location_id, current_percent, abandon_reason)
       values ($1, $2, $3, $4::date, $5, $6::date, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
      [
        workId,
        o.status ?? "finished",
        o.format ?? "print",
        o.startedOn ?? null,
        o.startedOn ? (o.startedPrecision ?? "day") : "unknown",
        on,
        on ? (o.precision ?? "day") : "unknown",
        o.pages === undefined ? 300 : o.pages,
        o.startPage ?? null,
        o.rating ?? null,
        o.editionId ?? null,
        o.instanceId ?? null,
        o.locationId ?? null,
        o.percent ?? null,
        o.reason ?? null,
      ],
    );
  };
  const session = (
    readingId: string,
    o: { on: string; seconds?: number | null; from?: number; to?: number; total?: number | null; format?: string; zone?: string; startedAt?: string | null; editionId?: string | null },
  ) =>
    q(
      `insert into reading_sessions(reading_id, edition_id, format, source, read_on, time_zone, started_at, ended_at, duration_seconds, pages_total, start_percent, end_percent)
       values ($1, $2, $3, 'manual', $4::date, $5, $6::timestamptz, $6::timestamptz + make_interval(secs => coalesce($7::int, 0)), $7, $8, $9, $10)`,
      [readingId, o.editionId ?? null, o.format ?? "print", o.on, o.zone ?? ZONE, o.startedAt ?? null, o.seconds ?? null, o.total === undefined ? 300 : o.total, o.from ?? 0, o.to ?? 100],
    );
  const fp = async (id: string) => (await loadReading(id))!.fingerprint;
  const started = async (title: string, o: { pages?: number; startPage?: number; startedOn: string }) => {
    const workId = await book(title);
    const editionId = await edition(workId, { pages: o.pages ?? 480 });
    const reading = await startReading({ workId, editionId, startedOn: o.startedOn, startedPrecision: "day", startPage: o.startPage, timeZone: ZONE });
    return { workId, readingId: reading.id };
  };
  const log = async (readingId: string, page: number, readOn: string, extra: Record<string, unknown> = {}) =>
    logProgress({ readingId, fingerprint: await fp(readingId), page, readOn, timeZone: ZONE, ...extra } as never);

  describe("dates and precision", () => {
    it("counts unknown dates in the totals and in no chart, and dates only by year in a Month unknown bar", async () => {
      await past(await book("Day"), { on: `${YEAR}-03-14`, pages: 300 });
      await past(await book("Month"), { on: `${YEAR}-04-01`, precision: "month", pages: 200 });
      await past(await book("Year"), { on: `${YEAR}-01-01`, precision: "year", pages: 100 });
      await past(await book("Unknown"), { on: null, pages: 400 });
      await past(await book("Dropped"), { on: `${YEAR}-05-01`, status: "abandoned", pages: 250, percent: 40 });

      expect(await yearNumbers(YEAR)).toMatchObject({ books: 3, pages: 600, abandoned: 1, undated: 1 });
      const year = await overTheYear(YEAR);
      expect(year.bars.map((b) => b.books)).toEqual([0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(year.bars.map((b) => b.pages)).toEqual([0, 0, 300, 200, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(year.unknown).toEqual({ key: null, books: 1, pages: 100 });

      // All time: the undated book is in the totals, in no bar, and counted once, under the numbers (SLN-1173)
      expect(await yearNumbers(null)).toMatchObject({ books: 4, pages: 1000, undated: 1 });
      expect(await overTheYear(null)).toEqual({ bars: [{ key: YEAR, books: 3, pages: 600 }], unknown: null });
    });
  });

  describe("pages and hours", () => {
    it("counts each page once: from the start page, after going back, through the closing session; an audiobook without pages counts none", async () => {
      // Started at p. 150, logged to p. 212: 62
      const a = await started("From 150", { startPage: 150, startedOn: `${YEAR}-02-01` });
      await log(a.readingId, 212, `${YEAR}-02-02`);
      // 212, then "I went back" to 112, then 262: 262, never 362
      const b = await started("Back", { startedOn: `${YEAR}-03-01` });
      await log(b.readingId, 212, `${YEAR}-03-02`);
      await log(b.readingId, 112, `${YEAR}-03-03`, { goingBack: "went_back" });
      await log(b.readingId, 262, `${YEAR}-03-04`);
      // Logged to p. 400 of 480, then finished: 480
      const c = await started("Finish", { startedOn: `${YEAR}-04-01` });
      await log(c.readingId, 400, `${YEAR}-04-02`);
      await finishReading({ readingId: c.readingId, fingerprint: await fp(c.readingId), finishedOn: `${YEAR}-04-05`, finishedPrecision: "day", timeZone: ZONE });
      // An audiobook with minutes and no page count: 90 minutes, no pages
      const w = await book("Audio");
      const r = await value(
        `insert into readings(work_id, status, format, unit, total_minutes, started_on, started_precision, finished_precision)
         values ($1, 'reading', 'audio', 'minutes', 600, $2, 'day', 'unknown') returning id`,
        [w, `${YEAR}-02-01`],
      );
      await q(`insert into reading_sessions(reading_id, format, read_on, time_zone, duration_seconds, end_minutes, source) values ($1, 'audio', $2, $3, 5400, 90, 'manual')`, [
        r,
        `${YEAR}-02-02`,
        ZONE,
      ]);

      const numbers = await yearNumbers(YEAR);
      expect([numbers.pages, numbers.hours, numbers.audioWithoutPages]).toEqual([62 + 262 + 480, 1.5, 1]);
      const months = await overTheYear(YEAR);
      expect(months.bars.slice(1, 4).map((m) => m.pages)).toEqual([62, 262, 480]);
      expect((await whereAndHow(YEAR)).formats).toEqual(
        expect.arrayContaining([
          { format: "audio", minutes: 90, pages: 0, readings: 1 },
          { format: "print", minutes: 0, pages: 804, readings: 3 },
        ]),
      );
    });

    it("leaves the running timer out of the hours, the reading days and the calendar", async () => {
      const today = await readingToday();
      const year = Number(today.slice(0, 4));
      const a = await started("Sessions", { startedOn: addDays(today, -20) });
      await addSession({ readingId: a.readingId, fingerprint: await fp(a.readingId), readOn: addDays(today, -3), durationSeconds: 1800, to: { page: 40 }, timeZone: ZONE });
      const b = await started("Timed", { startedOn: addDays(today, -2) });
      await startTimer({ readingId: b.readingId, timeZone: ZONE });
      // An hour of running time is still running
      await q(`update reading_sessions set started_at = now() - interval '1 hour' where source = 'timer' and ended_at is null`);
      const days = (await readingDays(year)).calendar.map((d) => d.day);
      // The day three days back may be last year's in the first days of January
      if (addDays(today, -3).startsWith(String(year))) expect(days).toEqual([addDays(today, -3)]);
      expect(days).not.toContain(today);
      const numbers = await yearNumbers(year);
      expect(numbers.hours).toBe(addDays(today, -3).startsWith(String(year)) ? 0.5 : 0);
      expect(numbers.readingDays).toBe(days.length);
      expect((await readingDays(year)).weekdays.reduce((s, w) => s + w.sessions, 0)).toBe(days.length);
    });
  });

  describe("days and time zones", () => {
    it("puts a 21:30 session in Mexico City on its local day, in the evening of its local weekday", async () => {
      const a = await started("Night", { startedOn: `${YEAR}-12-01` });
      // 21:30 on Wednesday 31 December in Mexico City is 03:30 on 1 January in UTC and 04:30 in Amsterdam
      await addSession({
        readingId: a.readingId,
        fingerprint: await fp(a.readingId),
        readOn: `${YEAR}-12-31`,
        startedAt: new Date(`${YEAR + 1}-01-01T03:30:00Z`),
        durationSeconds: 1800,
        to: { page: 20 },
        timeZone: "America/Mexico_City",
      });
      // A session with no start time: its weekday by read_on, and no part of the day
      await session(a.readingId, { on: `${YEAR}-12-30`, seconds: 600, from: 4, to: 6, total: 480 });

      const days = await readingDays(YEAR);
      expect(days.calendar.map((d) => [d.day, d.minutes])).toEqual([
        [`${YEAR}-12-30`, 10],
        [`${YEAR}-12-31`, 30],
      ]);
      expect(days.weekdays.map((w) => w.minutes)).toEqual([0, 10, 30, 0, 0, 0, 0]);
      expect(days.partsOfDay).toEqual([
        { part: "night", minutes: 0, sessions: 0 },
        { part: "morning", minutes: 0, sessions: 0 },
        { part: "afternoon", minutes: 0, sessions: 0 },
        { part: "evening", minutes: 30, sessions: 1 },
      ]);
      expect([days.peak, days.withoutStart]).toEqual([{ weekday: 3, part: "evening" }, 1]);
      expect((await readingDays(YEAR + 1)).calendar).toEqual([]);
    });

    it("counts each session under its own format: an audiobook session of a print reading is audio", async () => {
      const w = await book("Two editions");
      const print = await edition(w, { pages: 300 });
      const audio = await edition(w, { pages: null });
      const r = await past(w, { on: `${YEAR}-06-10`, editionId: print, pages: 300 });
      await session(r, { on: `${YEAR}-06-01`, seconds: 3600, from: 0, to: 50, editionId: print });
      await session(r, { on: `${YEAR}-06-08`, seconds: 1800, from: 50, to: 100, format: "audio", editionId: audio });
      // A finished e-book with no sessions counts under its own format
      await past(await book("E-book"), { on: `${YEAR}-07-01`, format: "ebook", pages: 200 });
      const formats = (await whereAndHow(YEAR)).formats;
      expect(formats).toHaveLength(3);
      expect(formats).toEqual(
        expect.arrayContaining([
          { format: "print", minutes: 60, pages: 150, readings: 1 },
          { format: "audio", minutes: 30, pages: 150, readings: 1 },
          { format: "ebook", minutes: 0, pages: 200, readings: 1 },
        ]),
      );
    });

    it("counts a Goodreads reading with no copy as format not recorded, never print (SLN-1171)", async () => {
      const imported = await past(await book("Imported"), { on: `${YEAR}-05-01`, pages: 120 });
      await q(`update readings set source = 'import', source_key = 'goodreads:test#1' where id = $1`, [imported]);
      const w = await book("Imported with its copy");
      const e = await edition(w);
      const linked = await past(w, { on: `${YEAR}-05-02`, pages: 80, format: "ebook", editionId: e, instanceId: await copy(e, { at: kindle }) });
      await q(`update readings set source = 'import', source_key = 'goodreads:test#2' where id = $1`, [linked]);
      await past(await book("Read by hand"), { on: `${YEAR}-05-03`, pages: 50 });
      expect((await whereAndHow(YEAR)).formats).toEqual(
        expect.arrayContaining([
          { format: "unknown", minutes: 0, pages: 120, readings: 1 },
          { format: "ebook", minutes: 0, pages: 80, readings: 1 },
          { format: "print", minutes: 0, pages: 50, readings: 1 },
        ]),
      );
    });

    it("groups Where by the reading's home, so moving a copy later changes nothing", async () => {
      const a = await book("At home");
      // A reading names a copy of its own edition
      const editionA = await edition(a);
      const copyA = await copy(editionA, { at: amsterdam });
      await past(a, { locationId: amsterdam, instanceId: copyA, editionId: editionA });
      await past(await book("Away"), { locationId: mexico });
      await past(await book("Borrowed"), { locationId: null });
      const before = await whereAndHow(YEAR);
      // By name, "Home not recorded" (null) last
      const homes = (w: typeof before) => [...w.homes].sort((x, y) => Number(x.home === null) - Number(y.home === null) || (x.home ?? "").localeCompare(y.home ?? ""));
      expect(homes(before)).toEqual([
        { home: "Amsterdam", readings: 1 },
        { home: "Mexico City", readings: 1 },
        { home: null, readings: 1 },
      ]);
      expect([before.ownCopy, before.noCopy]).toEqual([1, 2]);
      await q(`update instances set location_id = $1 where id = $2`, [mexico, copyA]);
      const after = await whereAndHow(YEAR);
      expect(homes(after)).toEqual(homes(before));
      expect([after.ownCopy, after.noCopy]).toEqual([1, 2]);
    });
  });

  describe("ratings", () => {
    it("retains nulls and the complete chronological order of long re-read histories", async () => {
      const workId = await book("Long mixed rating history");
      await q(`insert into readings(work_id,status,format,unit,started_precision,finished_on,finished_precision,rating,source_key)
        select $1,'finished','print','pages','unknown',make_date($2,1,1)+(n-1),'day',
          case when n % 3=0 then null else 0.5+(n % 10)*0.5 end,'sln998-long:'||n
        from generate_series(1,278) n`, [workId, YEAR]);
      const expected = Array.from({ length: 278 }, (_, i) => (i + 1) % 3 === 0 ? null : 0.5 + ((i + 1) % 10) * 0.5);
      const history = (await ratings(YEAR)).reread.find((r) => r.workId === workId);
      expect(history?.reads).toEqual(expected);
    });

    it("uses the read's rating, the book's only for its only finished read, and never a book with no finished read", async () => {
      const recommender = await value(`insert into recommenders(name) values ('M.') returning id`);
      const pick = (workId: string) => q(`insert into work_recommenders(work_id, recommender_id) values ($1, $2)`, [workId, recommender]);
      // Rated 5 as a book, 3 as this year's read
      const a = await book("Five, read as three", { rating: 5 });
      await past(a, { rating: 3, on: `${YEAR}-02-01` });
      // Unrated read, the book's only finished one: the book's 4
      const b = await book("Only read", { rating: 4 });
      await past(b, { rating: null, on: `${YEAR}-03-01` });
      // Rated 4.5 as a book, never finished: nowhere
      const c = await book("Not finished", { rating: 4.5 });
      await past(c, { status: "reading", on: null, startedOn: `${YEAR}-04-01` });
      // Read twice: 3 in 2019, 4.5 this year
      const d = await book("Twice");
      await past(d, { rating: 3, on: "2019-05-01", startedOn: "2019-04-01" });
      await past(d, { rating: 4.5, on: `${YEAR}-05-01`, startedOn: `${YEAR}-04-15` });
      for (const w of [a, b, c, d]) await pick(w);

      const r = await ratings(YEAR);
      expect(r.distribution.filter((x) => x.count)).toEqual([
        { rating: 3, count: 1 },
        { rating: 4, count: 1 },
        { rating: 4.5, count: 1 },
      ]);
      expect(r.distribution).toHaveLength(10);
      expect(r.reread).toEqual([{ workId: d, title: "Twice", slug: expect.any(String), reads: [3, 4.5] }]);
      expect(r.higherOnReread).toBe(1);
      expect((await yearNumbers(YEAR)).avgRating).toBeCloseTo((3 + 4 + 4.5) / 3, 10);
      expect((await yearNumbers(YEAR)).rereads).toBe(1);
      // Recommenders: taste evidence of the picks with a finished read this year (not the unfinished one)
      const [stat] = await recommenderStats(YEAR);
      const [taste] = resultRows<{ avg: number; rated: number }>(
        await testDb!.execute(
          sql`select avg(t)::float8 as avg, count(t)::float8 as rated from (select ${tasteRatingSql(sql`x.id`)} as t from works x where x.id in (${sql.join(
            [a, b, d].map((id) => sql`${id}::uuid`),
            sql`, `,
          )})) x`,
        ),
      );
      expect(stat).toEqual({ recommenderId: recommender, name: "M.", read: 3, rated: taste.rated, avgRating: taste.avg, liked: 3 });
      expect(stat.avgRating).toBeCloseTo(4.5, 10);
      // All time matches too: the 2019 read adds no pick
      expect((await recommenderStats(null))[0]).toEqual(stat);
    });
  });

  // SLN-1309: the faster shapes give the same answer as the ones they replaced, on every reading
  describe("the same numbers, faster", () => {
    it("rates each read by a window as the per-row count did", async () => {
      const once = await book("Read once", { rating: 4 });
      await past(once, { rating: null });
      const twice = await book("Read twice", { rating: 5 });
      await past(twice, { rating: null, on: "2019-05-01" });
      await past(twice, { rating: null });
      const left = await book("Finished, then left", { rating: 3 });
      await past(left, { rating: null, on: "2020-01-02" });
      await past(left, { status: "abandoned", rating: null });
      const own = await book("Its own rating", { rating: 2 });
      await past(own, { rating: 4.5 });
      const open = await book("Still reading", { rating: 3.5 });
      await past(open, { status: "reading", on: null, startedOn: `${YEAR}-04-01` });
      const rows = resultRows<{ id: string; old: number | null; now: number | null }>(
        await testDb!.execute(sql`select r.id, ${readingRatingSql("r")} as old, ${readingRatingOverAllSql("r")} as now from readings r`),
      );
      expect(rows).toHaveLength(7);
      for (const row of rows) expect(row.now).toEqual(row.old);
      expect(rows.map((row) => row.now).sort()).toEqual([3, 4, 4.5, null, null, null, null]);
    });

    it("finds a reading active in a year from the sessions table as it did from the CTE", async () => {
      const timer = async (readingId: string, on: string) =>
        q(`insert into reading_sessions(reading_id, format, source, read_on, time_zone, started_at, ended_at) values ($1, 'audio', 'timer', $2::date, $3, now(), null)`, [
          readingId,
          on,
          ZONE,
        ]);
      // Finished this year, with no session
      await past(await book("Finished"), { format: "audio", pages: null });
      // Read this year and finished in 2020
      const across = await past(await book("Across years"), { format: "audio", pages: null, on: "2020-06-01" });
      await session(across, { on: `${YEAR}-01-10`, seconds: 600, format: "audio", total: null });
      // Only a running timer this year: not active
      const running = await past(await book("Timer running"), { status: "reading", format: "audio", pages: null, on: null });
      await timer(running, `${YEAR}-02-02`);
      // Undated finish, a session in 2019
      const undated = await past(await book("Undated"), { format: "audio", pages: null, on: null, precision: "unknown" });
      await session(undated, { on: "2019-08-08", seconds: 900, format: "audio", total: null });
      const old = (year: number) => sql`((rr.finished_precision <> 'unknown' and extract(year from rr.finished_on) = ${year})
        or exists (select 1 from ss where ss.reading_id = rr.id and extract(year from ss.read_on) = ${year}))`;
      for (const year of [2019, 2020, YEAR]) {
        const rows = resultRows<{ title: string; old: boolean; now: boolean }>(
          await testDb!.execute(sql`with ss as (select s.* from reading_sessions s where not (s.source = 'timer' and s.ended_at is null))
            select w.title, ${old(year)} as old, ${activeIn(year)} as now from readings rr join works w on w.id = rr.work_id`),
        );
        expect(rows).toHaveLength(4);
        for (const row of rows) expect(row.now, `${row.title} in ${year}`).toBe(row.old);
      }
      expect((await yearNumbers(YEAR)).audioWithoutPages).toBe(2);
      expect((await yearNumbers(2019)).audioWithoutPages).toBe(1);
      expect((await yearNumbers(null)).audioWithoutPages).toBe(4);
    });
  });

  describe("shelves", () => {
    it("measures shelf time from the earliest copy that is not deaccessioned, and counts the others apart", async () => {
      const s1 = await book("Five years");
      await copy(await edition(s1), { acquired: "2020-01-01" });
      await past(s1, { startedOn: `${YEAR}-01-01` });
      const s2 = await book("One year");
      const e2 = await edition(s2);
      await copy(e2, { acquired: "2024-06-01" });
      // Its deaccessioned copy's earlier date is ignored
      await copy(e2, { acquired: "2010-01-01", status: "deaccessioned" });
      await past(s2, { on: `${YEAR}-09-01`, startedOn: `${YEAR}-06-01`, startedPrecision: "month" });
      const s3 = await book("Before owned");
      await copy(await edition(s3), { acquired: `${YEAR}-08-01` });
      await past(s3, { startedOn: `${YEAR}-03-01` });
      const s4 = await book("No date");
      await copy(await edition(s4), { acquired: null });
      await past(s4, { startedOn: `${YEAR}-02-01` });
      const s5 = await book("Year only");
      await copy(await edition(s5), { acquired: "2020-01-01" });
      await past(s5, { startedOn: `${YEAR}-01-01`, startedPrecision: "year" });
      // A book first read in 2019 is not this year's
      const s6 = await book("Earlier");
      await copy(await edition(s6), { acquired: "2018-01-01" });
      await past(s6, { on: "2019-03-01", startedOn: "2019-02-01" });
      await past(s6, { startedOn: `${YEAR}-02-01` });

      const shelf = await shelfTime(YEAR);
      expect(shelf).toMatchObject({ counted: 2, avgDays: (1827 + 365) / 2, readBeforeOwned: 1, withoutAcquisitionDate: 1, withoutPreciseStart: 1 });
      expect(shelf.longest.map((b) => [b.title, b.value, b.acquired, b.started])).toEqual([
        ["Five years", 1827, "2020-01-01", `${YEAR}-01-01`],
        ["One year", 365, "2024-06-01", `${YEAR}-06-01`],
      ]);
      expect((await shelfTime(null)).counted).toBe(3);
    });

    it("counts the unread pile as the library's reading=unread and holding=owned, with its pages and copies at hand", async () => {
      const today = await readingToday();
      const u1 = await book("Unread here");
      await copy(await edition(u1, { pages: 300 }), { at: amsterdam });
      const u2 = await book("Unread there");
      await copy(await edition(u2, { pages: 200 }), { at: mexico });
      // Its only copy is deaccessioned: not owned
      const u3 = await book("Gone");
      await copy(await edition(u3, { pages: 999 }), { status: "deaccessioned" });
      // Owned and read
      const u4 = await book("Read");
      await copy(await edition(u4, { pages: 900 }));
      await past(u4, { on: addDays(today, -100), pages: 900 });
      // A digital copy with no page count: at hand in every home
      const u5 = await book("On the Kindle");
      await copy(await edition(u5, { pages: null }), { at: kindle });
      // In storage: owned, not at hand; the first copy's edition gives the pages, not the largest
      const u6 = await book("Stored");
      await copy(await edition(u6, { pages: 150 }), { status: "in_storage" });
      await edition(u6, { pages: 640 });
      // Started, never finished: not unread
      const u7 = await book("Started");
      await copy(await edition(u7));
      await past(u7, { status: "reading", on: null, startedOn: addDays(today, -5) });
      // A page count of 0 is no page count (SLN-802), even with a counted edition elsewhere
      const u8 = await book("Zero pages");
      await copy(await edition(u8, { pages: 0 }), { at: mexico });
      const u9 = await book("Zero, then counted");
      await copy(await edition(u9, { pages: 0 }), { at: mexico });
      await edition(u9, { pages: 80 });

      const pile = await unreadPile(today);
      expect(pile).toMatchObject({ books: 6, pages: 730, withoutPages: 2, pagesPerYear: 300 });
      expect(pile.years).toBeCloseTo(730 / 300, 10);
      expect(pile.books).toBe(await getWorkCount(undefined, { reading: ["unread"], holding: "owned" }));
      expect(pile.atHand.map((h) => [h.home, h.books])).toEqual([
        ["Amsterdam", 2],
        ["Mexico City", 4],
      ]);
    });
  });

  describe("books, authors and languages", () => {
    it("measures length and pace by language and the session's format", async () => {
      const long = await book("Long");
      await past(long, { on: `${YEAR}-02-10`, startedOn: `${YEAR}-01-01`, pages: 900 });
      const short = await book("Short");
      await past(short, { on: `${YEAR}-03-03`, startedOn: `${YEAR}-03-01`, pages: 120 });
      // A month-precision start has no day count
      await past(await book("Middle"), { on: `${YEAR}-04-20`, startedOn: `${YEAR}-04-01`, startedPrecision: "month", pages: 320 });
      const fr = await book("Français", { language: "fr" });
      const frEdition = await edition(fr, { pages: 200, language: "fr" });
      const r = await past(fr, { on: `${YEAR}-05-10`, startedOn: `${YEAR}-05-01`, editionId: frEdition, pages: 200 });
      await session(r, { on: `${YEAR}-05-02`, seconds: 3600, from: 0, to: 30, total: 200, editionId: frEdition });
      await session(r, { on: `${YEAR}-05-05`, seconds: 3600, from: 30, to: 60, total: 200, editionId: frEdition });
      // 20 minutes alone is too little to give a pace
      await session(r, { on: `${YEAR}-05-08`, seconds: 1200, from: 60, to: 100, total: 200, format: "ebook" });

      const stats = await lengthAndPace(YEAR);
      expect(stats.lengths.map((l) => l.count)).toEqual([1, 1, 1, 0, 1]);
      expect([stats.longest?.title, stats.longest?.value, stats.shortest?.title, stats.shortest?.value]).toEqual(["Long", 900, "Short", 120]);
      expect([stats.fastest?.title, stats.fastest?.value, stats.slowest?.title, stats.slowest?.value]).toEqual(["Short", 2, "Long", 40]);
      expect(stats.pace).toEqual([{ language: "fr", format: "print", pagesPerHour: 60, hours: 2 }]);
    });

    it("counts languages, translation, translators, authors, countries, gender and eras", async () => {
      // Countries may be reference data already: use France's row, or add it
      await q(`insert into countries(name, alpha_2, alpha_3) values ('France', 'FR', 'FRA') on conflict do nothing`);
      const france = await value(`select id from countries where alpha_2 = 'FR'`);
      const franceName = await value(`select name from countries where alpha_2 = 'FR'`);
      const author = (name: string, o: { country?: string | null; gender?: string | null } = {}) =>
        value(`insert into authors(name, slug, nationality_id, gender) values ($1, $2, $3, $4) returning id`, [name, name.toLowerCase().replace(/\W+/g, "-"), o.country ?? null, o.gender ?? null]);
      const wrote = (workId: string, authorId: string) => q(`insert into work_authors(work_id, author_id) values ($1, $2)`, [workId, authorId]);
      const proust = await author("Marcel Proust", { country: france, gender: "male" });
      const colette = await author("Colette", { country: france, gender: "female" });
      const anon = await author("Anonymous");
      const translator = await author("Lydia Davis");

      const swann = await book("Swann", { language: "fr", year: 1913 });
      const swannEn = await edition(swann, { language: "en", pages: 600 });
      await q(`insert into edition_contributors(edition_id, author_id, role) values ($1, $2, 'translator')`, [swannEn, translator]);
      await past(swann, { on: `${YEAR}-02-01`, editionId: swannEn, pages: 600 });
      await wrote(swann, proust);
      const cheri = await book("Chéri", { language: "fr", year: 1920 });
      await past(cheri, { on: `${YEAR}-03-01`, editionId: await edition(cheri, { language: "fr" }) });
      await wrote(cheri, colette);
      // Read before this year: Colette is not new; the anonymous author is
      const gigi = await book("Gigi", { language: "fr", year: 1944 });
      await past(gigi, { on: "2020-03-01" });
      await wrote(gigi, colette);
      const tale = await book("A tale", { language: "en", year: 1350 });
      await past(tale, { on: `${YEAR}-04-01`, editionId: await edition(tale, { language: "en" }) });
      await wrote(tale, anon);

      const langs = await languages(YEAR);
      expect(langs).toEqual({
        languages: [
          { language: "fr", count: 2 },
          { language: "en", count: 1 },
        ],
        known: 3,
        translated: 1,
        topSource: { language: "fr", count: 1 },
        translators: [{ authorId: translator, name: "Lydia Davis", slug: "lydia-davis", count: 1 }],
      });
      const authors = await authorStats(YEAR);
      expect(authors.byBooks.map((a) => [a.name, a.books])).toEqual([
        ["Anonymous", 1],
        ["Colette", 1],
        ["Marcel Proust", 1],
      ]);
      expect(authors.byPages[0]).toMatchObject({ name: "Marcel Proust", pages: 600 });
      expect(authors.newAuthors.map((a) => a.name)).toEqual(["Anonymous", "Marcel Proust"]);
      expect(authors.countries).toEqual([{ country: franceName, code: "FR", authors: 2 }]);
      expect([...authors.genders].sort((x, y) => String(x.gender).localeCompare(String(y.gender)))).toEqual([
        { gender: "female", authors: 1 },
        { gender: "male", authors: 1 },
        { gender: null, authors: 1 },
      ]);
      const written = await eras(YEAR);
      expect(written.centuries).toEqual([
        { century: 14, count: 1 },
        { century: 20, count: 2 },
      ]);
      expect(written.decades).toEqual([
        { decade: 1350, count: 1 },
        { decade: 1910, count: 1 },
        { decade: 1920, count: 1 },
      ]);
      expect([written.movements, written.workTypes, written.categories]).toEqual([[], [], []]);
    });

    it("counts co-authors as writers in every author number (PR #110 review)", async () => {
      await q(`insert into countries(name, alpha_2, alpha_3) values ('France', 'FR', 'FRA') on conflict do nothing`);
      const france = await value(`select id from countries where alpha_2 = 'FR'`);
      const writer = (name: string) =>
        value(`insert into authors(name, slug, nationality_id, gender) values ($1, $2, $3, 'male') returning id`, [name, name.toLowerCase(), france]);
      const deleuze = await writer("Deleuze");
      const guattari = await writer("Guattari");
      const plateaus = await book("A Thousand Plateaus", { language: "fr", year: 1980 });
      await q(`insert into work_authors(work_id, author_id, role) values ($1, $2, 'author'), ($1, $3, 'co_author')`, [plateaus, deleuze, guattari]);
      await past(plateaus, { on: `${YEAR}-02-01`, pages: 600 });
      const authors = await authorStats(YEAR);
      expect(authors.byBooks.map((a) => [a.name, a.books])).toEqual([
        ["Deleuze", 1],
        ["Guattari", 1],
      ]);
      expect(authors.byPages.map((a) => [a.name, a.pages])).toEqual([
        ["Deleuze", 600],
        ["Guattari", 600],
      ]);
      expect(authors.newAuthors.map((a) => a.name)).toEqual(["Deleuze", "Guattari"]);
      expect(authors.countries.map((c) => [c.code, c.authors])).toEqual([["FR", 2]]);
      expect(authors.genders).toEqual([{ gender: "male", authors: 2 }]);
    });

    it("counts abandoned books, their reasons and where he usually stops", async () => {
      await past(await book("A"), { status: "abandoned", on: `${YEAR}-02-01`, percent: 20, reason: "prose" });
      await past(await book("B"), { status: "abandoned", on: `${YEAR}-03-01`, percent: 40, reason: "prose" });
      await past(await book("C"), { status: "abandoned", on: `${YEAR}-04-01`, percent: 90 });
      await past(await book("D"), { status: "abandoned", on: "2020-04-01", percent: 5, reason: "content" });
      const stats = await abandoned(YEAR);
      expect(stats.count).toBe(3);
      expect(stats.reasons).toEqual([
        { reason: "prose", count: 2 },
        { reason: null, count: 1 },
      ]);
      expect(stats.medianPercent).toBe(40);
      expect((await abandoned(null)).count).toBe(4);
    });
  });

  describe("numbers, years and the Year in review", () => {
    const seedYear = async () => {
      const w1 = await book("First", { rating: null });
      const e1 = await edition(w1, { pages: 200 });
      const r1 = await past(w1, { on: `${YEAR}-01-05`, startedOn: `${YEAR}-01-01`, rating: 4, editionId: e1, pages: 200, instanceId: await copy(e1, { acquired: "2020-01-01" }) });
      await session(r1, { on: `${YEAR}-01-02`, seconds: 2400, from: 0, to: 100, total: 200, startedAt: `${YEAR}-01-02T19:00:00Z` });
      const w2 = await book("Longest");
      await past(w2, { on: `${YEAR}-03-14`, pages: 900, rating: 3.5 });
      const w3 = await book("Best");
      await past(w3, { on: "2019-03-01", rating: 4 });
      await past(w3, { on: `${YEAR}-03-20`, rating: 5, startedOn: `${YEAR}-03-01` });
      await past(await book("Last"), { on: `${YEAR}-11-01`, precision: "month", rating: 2.5 });
      await past(await book("Some time"), { on: `${YEAR}-01-01`, precision: "year" });
      await past(await book("Dropped"), { status: "abandoned", on: `${YEAR}-06-01`, percent: 33.5, reason: "content" });
      await q(`insert into reading_notes(work_id, kind, body, page, is_favourite) values ($1, 'quote', 'The best line.', 12, true)`, [w3]);
      return { w1, w2, w3 };
    };

    it("returns every rating, percent and average as a number", async () => {
      await seedYear();
      const n = (v: unknown) => expect(typeof v).toBe("number");
      const numbers = await yearNumbers(YEAR);
      for (const v of Object.values(numbers)) n(v);
      for (const d of (await ratings(YEAR)).distribution) [d.rating, d.count].forEach(n);
      for (const r of (await ratings(YEAR)).reread) r.reads.filter((x) => x !== null).forEach(n);
      const length = await lengthAndPace(YEAR);
      [length.longest!.value, length.fastest!.value].forEach(n);
      const inputs = await insightInputs(YEAR);
      for (const g of [inputs.short, inputs.long, inputs.rereads, inputs.firstReads]) [g.count, g.avg ?? 0].forEach(n);
      [inputs.finished, inputs.started].forEach(n);
      n(inputs.long.avg);
      n((await abandoned(YEAR)).medianPercent);
      n((await shelfTime(YEAR)).avgDays);
      for (const m of (await overTheYear(YEAR)).bars) [m.books, m.pages].forEach(n);
      for (const d of (await readingDays(YEAR)).calendar) [d.minutes, d.pages].forEach(n);
      const review = await yearReview(YEAR);
      for (const b of review.books) [b.rating ?? 0, b.pages ?? 0, b.reads].forEach(n);
      n(review.highestRated!.rating);
    });

    it("lists only years with finished books, and the Year in review of any other year is a 404", async () => {
      const { w1, w2, w3 } = await seedYear();
      await past(await book("Undated"), { on: null });
      await past(await book("Stopped"), { status: "abandoned", on: "2023-05-01" });
      expect(await finishedYears()).toEqual([
        { year: YEAR, books: 5 },
        { year: 2019, books: 1 },
      ]);
      expect(await statsYears()).toEqual([YEAR, 2023, 2019]);

      const html = renderToStaticMarkup(await ReadingYearsPage());
      expect([...html.matchAll(/href="(\/reading\/year\/\d+)"/g)].map((m) => m[1])).toEqual([`/reading/year/${YEAR}`, "/reading/year/2019"]);
      for (const year of ["2023", "2024", "abc", "02025"]) await expect(YearInReviewPage({ params: Promise.resolve({ year }) })).rejects.toMatchObject({ digest: expect.stringContaining("404") });

      const review = await yearReview(YEAR);
      expect(review.books.map((b) => [b.title, b.month])).toEqual([
        ["Some time", null],
        ["First", 1],
        ["Longest", 3],
        ["Best", 3],
        ["Last", 11],
      ]);
      expect([review.first?.workId, review.last?.title, review.longest?.workId, review.highestRated?.workId, review.mostReread?.workId]).toEqual([w1, "Last", w2, w3, w3]);
      expect(review.busiestMonth).toEqual({ month: 3, books: 2 });
      expect(review.favouritePassage).toMatchObject({ body: "The best line.", page: 12, workId: w3 });
      const page = renderToStaticMarkup(await YearInReviewPage({ params: Promise.resolve({ year: String(YEAR) }) }));
      expect(page).toContain(`${YEAR} in review`);
      expect(page).toContain(`href="/reading/journal?yearMin=${YEAR}&amp;yearMax=${YEAR}"`);
      expect(page).toContain("The best line.");
      // On paper every title is written out, month by month, where the screen shows covers and a "+N" tile (SLN-1174)
      const printed = [...page.matchAll(/<ol[^>]*data-review-print-list[^>]*>(.*?)<\/ol>/g)].flatMap((m) => [...m[1].matchAll(/<li[^>]*>([^<]*)/g)].map((x) => x[1]));
      expect(printed).toEqual(["First", "Longest", "Best", "Last", "Some time"]);
    });

    it("finds books finished or started on this calendar day in earlier years, at day precision only", async () => {
      const a = await book("Nadja");
      await past(a, { on: "2019-10-05", rating: 4.5 });
      await past(await book("Watt"), { status: "reading", on: null, startedOn: "2017-10-05" });
      // Month precision, this year and another day: none
      await past(await book("Month"), { on: "2018-10-01", precision: "month" });
      await past(await book("This year"), { on: "2026-10-05" });
      await past(await book("Next day"), { on: "2020-10-06", rating: 3 });
      expect((await onThisDay(["2026-10-05"])).map((h) => [h.day, h.year, h.kind, h.title, h.rating])).toEqual([
        ["2026-10-05", 2019, "finished", "Nadja", 4.5],
        ["2026-10-05", 2017, "started", "Watt", null],
      ]);
      expect((await onThisDay(["2026-10-04", "2026-10-05", "2026-10-06"])).map((h) => h.day)).toEqual(["2026-10-05", "2026-10-05", "2026-10-06"]);
      expect(await onThisDay([])).toEqual([]);
    });
  });

  describe("all-history aggregate facts and bounded year previews", () => {
    it("returns an empty year envelope without inventing highlights", async () => {
      const review = await yearReview(YEAR);
      expect(review).toMatchObject({ books: [], monthCounts: [], first: null, last: null, longest: null, highestRated: null, mostReread: null, busiestMonth: null, favouritePassage: null });
      expect(review.numbers.books).toBe(0);
    });

    it("keeps precision and stable finish-order ties when selecting year highlights", async () => {
      const year = await past(await book("Year"), { on: `${YEAR}-01-01`, precision: "year", pages: 100, rating: 4 });
      const month = await past(await book("Month"), { on: `${YEAR}-01-01`, precision: "month", pages: 100, rating: 4 });
      const day = await past(await book("Day"), { on: `${YEAR}-01-01`, pages: 100, rating: 4 });
      await q(`update readings set created_at = case id when $1::uuid then '2000-01-01'::timestamptz when $2::uuid then '2001-01-01'::timestamptz else '2002-01-01'::timestamptz end where id in ($1, $2, $3)`, [year, month, day]);
      const review = await yearReview(YEAR);
      expect(review.books.map((b) => b.title)).toEqual(["Day", "Year", "Month"]);
      expect(review.monthCounts).toEqual([{ month: 1, books: 2 }, { month: null, books: 1 }]);
      expect(review.first?.title).toBe("Day"); expect(review.last?.title).toBe("Month");
      expect(review.longest?.title).toBe("Day"); expect(review.highestRated?.title).toBe("Day");
    });

    it("keeps rating fallback and re-read evidence global when the selected year hides earlier finishes", async () => {
      const repeated = await book("Across years", { rating: 5 });
      await past(repeated, { on: "2023-01-01" });
      await past(repeated, { on: `${YEAR}-01-02`, rating: 4 });
      await past(repeated, { on: `${YEAR}-02-01`, precision: "month" });
      await past(repeated, { status: "reading", on: null });
      const single = await book("One finish", { rating: 4.5 });
      await past(single, { status: "abandoned", on: null });
      await past(single, { on: `${YEAR}-01-01`, precision: "year" });

      // The repeated book's two unrated finishes never inherit its 5 stars.
      // The other book's abandoned attempt does not prevent its sole fallback.
      expect(await yearNumbers(YEAR)).toMatchObject({ books: 3, avgRating: 4.25, rereads: 2, abandoned: 0 });
      expect(await yearNumbers(null)).toMatchObject({ books: 4, avgRating: 4.25, rereads: 2, abandoned: 1 });
      const result = await ratings(YEAR);
      expect(result.distribution.filter((r) => r.count)).toEqual([{ rating: 4, count: 1 }, { rating: 4.5, count: 1 }]);
      expect(result.reread.find((r) => r.workId === repeated)?.reads).toEqual([null, 4, null]);
    });

    it("counts every finish while selecting highlights outside twelve-per-month cover previews", async () => {
      const january: string[] = [];
      for (let day = 1; day <= 15; day++) {
        const id = await book(`January ${day}`); january.push(id);
        await past(id, { on: `${YEAR}-01-${String(day).padStart(2, "0")}`, pages: 200, rating: 3 });
      }
      const highlight = await book("Outside the cover preview");
      await past(highlight, { on: "2018-01-01", pages: 100 });
      await past(highlight, { on: "2019-01-01", pages: 100 });
      await past(highlight, { on: `${YEAR}-01-31`, pages: 999, rating: 5 });
      for (let i = 0; i < 14; i++) await past(await book(`Year only ${i}`), { on: `${YEAR}-01-01`, precision: "year", pages: 100 });
      await q(`insert into reading_notes(work_id, kind, body, is_favourite) values ($1, 'quote', 'A retained passage.', true)`, [highlight]);

      const review = await yearReview(YEAR);
      expect(review.numbers).toMatchObject({ books: 30, pages: 5399 });
      expect(review.monthCounts).toEqual([{ month: 1, books: 16 }, { month: null, books: 14 }]);
      expect(review.books).toHaveLength(24);
      expect(review.printBooks).toHaveLength(30);
      expect(review.printBooks).toContainEqual({ id: expect.any(String), month: 1, title: "Outside the cover preview", rating: 5 });
      expect(review.books.filter((b) => b.month === 1).map((b) => b.workId)).toEqual(january.slice(0, 12));
      expect(review.books.filter((b) => b.month === null)).toHaveLength(12);
      expect(review.books.some((b) => b.workId === highlight)).toBe(false);
      expect(review.first?.workId).toBe(january[0]);
      for (const key of ["last", "longest", "highestRated", "mostReread"] as const) expect(review[key]).toMatchObject({ workId: highlight, reads: 3 });
      expect(review.busiestMonth).toEqual({ month: 1, books: 16 });
      expect(review.favouritePassage?.body).toBe("A retained passage.");
      const html = renderToStaticMarkup(await YearInReviewPage({ params: Promise.resolve({ year: String(YEAR) }) }));
      const printed = [...html.matchAll(/<ol[^>]*data-review-print-list[^>]*>(.*?)<\/ol>/g)].flatMap((m) => [...m[1].matchAll(/<li[^>]*>([^<]*)/g)].map((x) => x[1]));
      expect(printed).toHaveLength(30);
      expect(printed).toContain("Outside the cover preview");
      expect(html).toContain('aria-label="4 more in the journal"');
      expect(html).toContain('aria-label="2 more in the journal"');
    });

    it("preserves page denominators, prior-year progress and positionless duration without counting a live timer", async () => {
      const work = await book("Across the calendar");
      const reading = await past(work, { on: `${YEAR}-01-02`, pages: 200, startPage: 40 });
      await q(`update readings set start_percent = 20 where id = $1`, [reading]);
      await session(reading, { on: "2024-12-31", from: 20, to: 50, total: 200, seconds: 600 });
      await session(reading, { on: `${YEAR}-01-01`, from: 50, to: 40, total: 200, seconds: 900 });
      await session(reading, { on: `${YEAR}-01-02`, from: 40, to: 90, total: 300, seconds: 1200 });
      await q(`insert into reading_sessions(reading_id, format, source, read_on, time_zone, duration_seconds)
        values ($1, 'audio', 'manual', $2, 'America/Mexico_City', 1800)`, [reading, `${YEAR}-01-03`]);
      const running = await past(await book("Still running"), { status: "reading", on: null });
      await q(`insert into reading_sessions(reading_id, format, source, read_on, time_zone, started_at)
        values ($1, 'print', 'timer', $2, 'Europe/Amsterdam', $3::timestamptz)`, [running, `${YEAR}-01-04`, `${YEAR}-01-04T10:00:00Z`]);
      await past(await book("Year precision"), { on: `${YEAR}-01-01`, precision: "year", pages: 100 });
      await past(await book("Unknown finish"), { on: null, pages: 70 });

      const selected = await yearNumbers(YEAR);
      expect(selected).toMatchObject({ books: 2, pages: 220, readingDays: 3, undated: 1 });
      expect(selected.hours).toBeCloseTo(3900 / 3600, 10);
      expect(await yearNumbers(null)).toMatchObject({ books: 3, pages: 350 });
      const months = await overTheYear(YEAR);
      expect(months.bars[0].pages).toBe(120);
      expect(months.unknown).toEqual({ key: null, books: 1, pages: 100 });
      expect((await readingDays(YEAR)).calendar.map((d) => [d.day, d.pages])).toEqual([
        [`${YEAR}-01-01`, 0], [`${YEAR}-01-02`, 120], [`${YEAR}-01-03`, 0],
      ]);
    });
  });

});
