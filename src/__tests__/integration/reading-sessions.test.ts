import { requireDisposableDatabaseUrl, resetDisposableDatabase } from "./helpers/disposable-database";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { PgDialect } from "drizzle-orm/pg-core";
import * as schema from "@/lib/db/schema";

// Explicit opt-in only: never load DATABASE_URL or any live environment files.
const url = process.env.DURTAL_READING_SESSIONS_TEST_DATABASE_URL;
if (url) requireDisposableDatabaseUrl(url, "sln451_reading_sessions");
if (url) {
  const parsed = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(parsed.hostname) || parsed.pathname !== "/sln451_reading_sessions")
    throw new Error("Reading session tests require a disposable local sln451_reading_sessions database");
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
import {
  abandonReading,
  addSession,
  deleteReading,
  deleteSession,
  discardTimer,
  finishReading,
  getPaceContext,
  getRunningTimer,
  logProgress,
  pauseReading,
  pauseTimer,
  restoreSession,
  resumeTimer,
  startReading,
  startTimer,
  stopTimer,
  undoStopTimer,
  updateSession,
} from "@/lib/actions/reading";
import { updateAppSettings } from "@/lib/actions/settings";
import { yearNumbers } from "@/lib/reading/stats";
import { readingApiStats } from "@/lib/reading/api-stats";
import { pagesPerHour } from "@/lib/reading/pace";
import { FUTURE_SESSION, loadReading, pagesOnDay } from "@/lib/reading/service";
import { readingDay } from "@/lib/reading/dates";
import { countedPagesSql } from "@/lib/reading/summary";

/* The reading timer and sessions by hand against PostgreSQL (SLN-451). */

describe.skipIf(!url)("reading sessions and the timer with PostgreSQL", () => {
  const dialect = new PgDialect();
  const q = (text: string, params: unknown[] = []) => client!.unsafe(text, params as postgres.ParameterOrJSON<never>[]);
  const value = async <T = string>(text: string, params: unknown[] = []) => Object.values((await q(text, params))[0] ?? {})[0] as T;

  beforeAll(async () => {
    await resetDisposableDatabase(url!, "sln451_reading_sessions");
  }, 60000);
  afterAll(async () => {
    await client?.end();
  });
  beforeEach(async () => {
    await resetDisposableDatabase(url!, "sln451_reading_sessions", { emptyLocations: true });
    await q(`delete from app_settings`);
  }, 30000);

  let serial = 0;
  async function started(title = "Nadja", pages: number | null = 480) {
    const workId = await value(`insert into works(title, slug) values ($1, $2) returning id`, [title, `${title.toLowerCase()}-${++serial}`]);
    const editionId = await value(`insert into editions(work_id, title, language, page_count) values ($1, $2, 'fr', $3) returning id`, [workId, title, pages]);
    const reading = await startReading({ workId, editionId, startedOn: "2026-09-01", startedPrecision: "day", startPage: 100, timeZone: "Europe/Amsterdam" });
    return { workId, editionId, reading };
  }
  const fp = async (id: string) => (await loadReading(id))!.fingerprint;
  const log = async (readingId: string, input: Record<string, unknown>) =>
    logProgress({ readingId, fingerprint: await fp(readingId), timeZone: "Europe/Amsterdam", ...input } as never);
  /** Moves the running timer's start back, as if it had run that long */
  // On the app's clock, the one the timer reads (SLN-519)
  const backdate = (sessionId: string, minutes: number) =>
    q(`update reading_sessions set started_at = $2::timestamptz where id = $1`, [sessionId, new Date(Date.now() - minutes * 60_000).toISOString()]);
  const sessionsOf = (readingId: string) =>
    q(`select id, source, start_page, end_page, duration_seconds, ended_at, paused_seconds, read_on::text as read_on, time_zone from reading_sessions where reading_id = $1 order by read_on, coalesce(ended_at, started_at, created_at), created_at`, [readingId]);
  const counted = async (readingId: string) =>
    Number(await value(`select coalesce(round(sum(c.pages)), 0)::int from ${dialect.sqlToQuery(countedPagesSql()).sql} c where c.reading_id = $1`, [readingId]));

  describe("the timer", () => {
    it("runs one at a time across the app: start, pause, resume, stop", async () => {
      const a = await started("Nadja");
      const b = await started("La Curée");
      const { sessionId } = await startTimer({ readingId: a.reading.id, timeZone: "Europe/Amsterdam" });
      await expect(startTimer({ readingId: b.reading.id })).rejects.toThrow("A timer is running for Nadja. Stop it first");
      // A pause of exactly 5 minutes on the app's clock is 300 seconds,
      // whatever the database's clock says (SLN-519)
      const pausedAtMs = Date.now();
      vi.useFakeTimers({ toFake: ["Date"], now: pausedAtMs });
      let resumed: Awaited<ReturnType<typeof resumeTimer>>;
      try {
        const paused = await pauseTimer({ sessionId });
        expect(new Date(paused!.pausedAt!).getTime()).toBe(pausedAtMs);
        expect((await pauseTimer({ sessionId }))?.pausedAt).toBe(paused?.pausedAt);
        vi.setSystemTime(pausedAtMs + 5 * 60_000 + 400);
        resumed = await resumeTimer({ sessionId });
      } finally {
        vi.useRealTimers();
      }
      expect(resumed?.pausedAt).toBeNull();
      expect(resumed!.pausedSeconds).toBe(300);
      await backdate(sessionId, 30);
      const stop = await stopTimer({ sessionId, page: 140 });
      expect(stop.session).toMatchObject({ id: sessionId, source: "timer", startPage: 100, endPage: 140 });
      expect(stop.session.durationSeconds!).toBeGreaterThanOrEqual(24 * 60);
      expect(stop.session.durationSeconds!).toBeLessThanOrEqual(26 * 60);
      expect(stop.reading.currentPage).toBe(140);
      expect(await getRunningTimer()).toBeNull();
      await expect(startTimer({ readingId: b.reading.id })).resolves.toMatchObject({ sessionId: expect.any(String) });
    });

    it("stops at an earlier end time, and a paused timer stops at its pause", async () => {
      const a = await started();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 60);
      const endedAt = new Date(Date.now() - 20 * 60_000);
      const stop = await stopTimer({ sessionId, page: 120, endedAt });
      expect(new Date(stop.session.endedAt!).getTime()).toBe(endedAt.getTime());
      expect(Math.round(stop.session.durationSeconds! / 60)).toBe(40);
      const again = await startTimer({ readingId: a.reading.id });
      await backdate(again.sessionId, 30);
      await q(`update reading_sessions set paused_at = $2::timestamptz where id = $1`, [again.sessionId, new Date(Date.now() - 10 * 60_000).toISOString()]);
      const stopped = await stopTimer({ sessionId: again.sessionId, page: 130 });
      expect(Math.round(stopped.session.durationSeconds! / 60)).toBe(20);
    });

    it("refuses a forgotten timer without an end time, and stops it at a chosen time", async () => {
      const a = await started();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      // Half a minute more: the database's clock and this one may differ by a few seconds
      await backdate(sessionId, 6 * 60 + 12.5);
      await expect(stopTimer({ sessionId, page: 150 })).rejects.toThrow("Your timer for Nadja has run 6 h 12 min. When did you stop?");
      // The start the database stored, plus exactly 90 minutes, whatever the clocks
      const startedAt = new Date(await value<string>(`select started_at::text from reading_sessions where id = $1`, [sessionId]));
      const stop = await stopTimer({ sessionId, page: 150, endedAt: new Date(startedAt.getTime() + 90 * 60_000) });
      expect(stop.session.durationSeconds).toBe(90 * 60);
    });

    it("refuses a session over 12 hours", async () => {
      const a = await started();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 13 * 60);
      await expect(stopTimer({ sessionId, endedAt: new Date(Date.now() - 10 * 60_000) })).rejects.toThrow(
        "Edit the end time; a session can be at most 12 hours",
      );
    });

    it("counts a page logged by hand during the timer once", async () => {
      const a = await started();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 40);
      await log(a.reading.id, { page: 130 });
      const stop = await stopTimer({ sessionId, page: 160 });
      expect(stop.session).toMatchObject({ startPage: 130, endPage: 160 });
      expect(await counted(a.reading.id)).toBe(60);
    });

    it("stops below the position: fix my last log, or I went back", async () => {
      const a = await started();
      await log(a.reading.id, { page: 200 });
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 20);
      const fixed = await stopTimer({ sessionId, page: 180, goingBack: "fix_last_log" });
      expect(fixed.reading.currentPage).toBe(180);
      const rows = await sessionsOf(a.reading.id);
      expect(rows.map((r) => [r.source, r.start_page, r.end_page])).toEqual([
        ["manual", 100, 180],
        ["timer", 180, 180],
      ]);
      expect(rows[1].duration_seconds).toBeGreaterThan(0);
      const again = await startTimer({ readingId: a.reading.id });
      await backdate(again.sessionId, 20);
      const back = await stopTimer({ sessionId: again.sessionId, page: 150, goingBack: "went_back" });
      expect(back.session).toMatchObject({ startPage: 180, endPage: 150 });
      expect(back.reading.currentPage).toBe(150);
    });

    it("answers a stopped timer's other device", async () => {
      const a = await started();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 10);
      await stopTimer({ sessionId, page: 110 });
      for (const action of [() => pauseTimer({ sessionId }), () => resumeTimer({ sessionId }), () => stopTimer({ sessionId, page: 120 }), () => discardTimer({ sessionId })])
        await expect(action()).rejects.toThrow("This timer was stopped on another device");
    });

    it("discards the running timer and leaves the position alone", async () => {
      const a = await started();
      await log(a.reading.id, { page: 150 });
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 42);
      const result = await discardTimer({ sessionId });
      expect(Math.round(result.seconds / 60)).toBe(42);
      expect((await loadReading(a.reading.id))!.currentPage).toBe(150);
      expect((await sessionsOf(a.reading.id)).length).toBe(1);
    });

    it("undoes a stop: the timer runs again and the position follows; refused while another runs", async () => {
      const a = await started();
      const b = await started("La Curée");
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 15);
      const stop = await stopTimer({ sessionId, page: 140 });
      const back = await undoStopTimer({ sessionId, fingerprint: stop.reading.fingerprint, undo: stop.undo });
      expect(back.currentPage).toBe(100);
      expect((await getRunningTimer())?.sessionId).toBe(sessionId);
      const stop2 = await stopTimer({ sessionId, page: 145 });
      await startTimer({ readingId: b.reading.id });
      await expect(undoStopTimer({ sessionId, fingerprint: stop2.reading.fingerprint, undo: stop2.undo })).rejects.toThrow("A timer is running for La Curée");
    });

    it.each([
      ["real page timer", 60, 25, null, "print", "pages", false],
      ["legacy page timer", 60, 25, null, "print", "pages", true],
      ["explicit zero", 0, 0, null, "print", "pages", false],
      ["unknown position", null, null, null, "print", "pages", false],
      ["audio position", null, 25, 60, "audio", "minutes", false],
    ] as const)("restores the exact pre-stop position and timer start: %s", async (_name, page, percent, minutes, format, unit, legacy) => {
      const a = await started();
      await q(`update readings set start_page=null,start_percent=null,start_minutes=null,
        current_page=$2,current_percent=$3,current_minutes=$4,current_chapter='Before',
        format=$5,unit=$6,total_pages=case when $5='audio' then null else 240 end,
        total_minutes=case when $5='audio' then 240 else null end where id=$1`,
      [a.reading.id, page, percent, minutes, format, unit]);
      const before = (await loadReading(a.reading.id))!;
      const unrelated = await started("Unrelated");
      const unrelatedBefore = (await loadReading(unrelated.reading.id))!;
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      if (legacy) await q(`update reading_sessions set start_page=null,start_percent=null,start_minutes=null where id=$1`, [sessionId]);
      const [timerBefore] = await q(`select * from reading_sessions where id=$1`, [sessionId]);
      const stop = await stopTimer({ sessionId, ...(unit === "minutes" ? { minutes: 61 } : { page: 61 }) });
      expect(stop.reading.currentPage ?? stop.reading.currentMinutes).toBe(61);
      expect(stop.session.durationSeconds).toBeGreaterThanOrEqual(119);
      if (!legacy) expect([stop.session.startPage, stop.session.startPercent, stop.session.startMinutes]).toEqual([page, percent, minutes]);
      const restored = await undoStopTimer({ sessionId, fingerprint: stop.reading.fingerprint, undo: stop.undo });
      expect([restored.currentPage, restored.currentPercent, restored.currentMinutes, restored.currentChapter])
        .toEqual([before.currentPage, before.currentPercent, before.currentMinutes, before.currentChapter]);
      expect([restored.startPage, restored.startPercent, restored.startMinutes]).toEqual([null,null,null]);
      expect(restored.lastReadAt).toEqual(before.lastReadAt);
      const [timerAfter] = await q(`select * from reading_sessions where id=$1`, [sessionId]);
      expect([timerAfter.id,timerAfter.started_at,timerAfter.start_page,timerAfter.start_percent,timerAfter.start_minutes,timerAfter.paused_at,timerAfter.paused_seconds])
        .toEqual([timerBefore.id,timerBefore.started_at,timerBefore.start_page,timerBefore.start_percent,timerBefore.start_minutes,timerBefore.paused_at,timerBefore.paused_seconds]);
      expect(timerAfter.ended_at).toBeNull();
      expect(timerAfter.duration_seconds).toBeNull();
      expect((await loadReading(unrelated.reading.id))!).toEqual(unrelatedBefore);
    });

    it("maps a timer origin into another edition and restores its original details on Undo", async () => {
      const a = await started();
      await q(`update readings set start_page=null,start_percent=null,start_minutes=null,
        total_pages=240,current_page=60,current_percent=25,current_minutes=null where id=$1`, [a.reading.id]);
      const other = await value(`insert into editions(work_id,title,language,page_count) values ($1,'Other edition','en',480) returning id`, [a.workId]);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, editionId: other, page: 122, note: "Added while stopping" });
      expect(stopped.session).toMatchObject({ editionId: other, startPage: 120, endPage: 122, startPercent: 25, pagesTotal: 480 });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored.currentPage).toBe(60);
      const [row] = await q(`select s.*, s.start_percent::float8 as start_percent from reading_sessions s where id=$1`, [sessionId]);
      expect(row).toMatchObject({ edition_id: a.editionId, start_page: 60, start_percent: 25, pages_total: 240, format: "print", note: null, ended_at: null });
    });

    it("counts only progress past a captured timer origin when the reading start is unknown", async () => {
      const a = await started("Known timer origin", 240);
      await q(`update readings set start_page=null,start_percent=null,start_minutes=null,current_page=60,current_percent=25,current_minutes=null where id=$1`, [a.reading.id]);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      expect(stopped.session).toMatchObject({ startPage: 60, endPage: 61, pagesRead: 1 });
      expect(await counted(a.reading.id)).toBe(1);
      expect(await pagesOnDay(a.reading.id, stopped.session.readOn)).toBe(1);
      expect((await yearNumbers(null)).pages).toBe(1);
      expect((await yearNumbers(Number(stopped.session.readOn.slice(0,4)))).pages).toBe(1);
      expect((await readingApiStats()).pagesThisYear).toBe(1);
      const pace = await getPaceContext([a.reading.id]);
      expect(pagesPerHour(pace.readings[a.reading.id], pace.priors).pages).toBeCloseTo(1, 1);
    });

    it.each([["known",60,60,61,1],["zero",0,0,1,1],["unknown",null,null,1,1]] as const)("keeps the existing %s-start counting rule", async (_name,start,current,end,pages) => {
      const a=await started("Counting baseline",240);
      await q(`update readings set start_page=$2,start_percent=$3,start_minutes=null,current_page=$4,current_percent=$5,current_minutes=null where id=$1`,[a.reading.id,start,start===null?null:start/240*100,current,current===null?null:current/240*100]);
      const {sessionId}=await startTimer({readingId:a.reading.id});await backdate(sessionId,2);
      await stopTimer({sessionId,page:end});expect(await counted(a.reading.id)).toBe(pages);
    });

    it("counts an alternate edition against its own pages and leaves page-less audio at zero", async () => {
      const a=await started("Edition counts",240);
      await q(`update readings set start_page=null,start_percent=null,start_minutes=null,current_page=60,current_percent=25,current_minutes=null where id=$1`,[a.reading.id]);
      const other=await value(`insert into editions(work_id,title,language,page_count) values ($1,'Other','en',480) returning id`,[a.workId]);
      const {sessionId}=await startTimer({readingId:a.reading.id});await backdate(sessionId,2);
      await stopTimer({sessionId,editionId:other,page:122});expect(await counted(a.reading.id)).toBe(2);
      const b=await started("Audio counts",null);
      await q(`update readings set format='audio',unit='minutes',total_pages=null,total_minutes=240,start_page=null,start_percent=null,start_minutes=null,current_page=null,current_percent=25,current_minutes=60 where id=$1`,[b.reading.id]);
      const timer=await startTimer({readingId:b.reading.id});await backdate(timer.sessionId,2);
      await stopTimer({sessionId:timer.sessionId,minutes:61});expect(await counted(b.reading.id)).toBe(0);
    });

    it("does not count pages twice after a timer goes back or overlaps an earlier log", async () => {
      const a=await started();await log(a.reading.id,{page:200});
      const timer=await startTimer({readingId:a.reading.id});await backdate(timer.sessionId,2);
      await stopTimer({sessionId:timer.sessionId,page:220});expect(await counted(a.reading.id)).toBe(120);
      const back=await startTimer({readingId:a.reading.id});await backdate(back.sessionId,2);
      await stopTimer({sessionId:back.sessionId,page:180,goingBack:'went_back'});expect(await counted(a.reading.id)).toBe(120);
      const again=await startTimer({readingId:a.reading.id});await backdate(again.sessionId,2);
      await stopTimer({sessionId:again.sessionId,page:219});expect(await counted(a.reading.id)).toBe(120);
    });

    it("restores a paused timer and the previous log after undoing a correction", async () => {
      const a = await started();
      await log(a.reading.id, { page: 200 });
      const before = (await loadReading(a.reading.id))!;
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 3);
      await pauseTimer({ sessionId });
      const [timerBefore] = await q(`select * from reading_sessions where id=$1`, [sessionId]);
      const stopped = await stopTimer({ sessionId, page: 180, goingBack: "fix_last_log" });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored.currentPage).toBe(200);
      expect(restored.lastReadAt).toEqual(before.lastReadAt);
      const rows = await sessionsOf(a.reading.id);
      expect(rows.find((r) => r.source === "manual")).toMatchObject({ start_page: 100, end_page: 200 });
      const [timerAfter] = await q(`select * from reading_sessions where id=$1`, [sessionId]);
      expect([timerAfter.start_page, timerAfter.start_percent, timerAfter.paused_at, timerAfter.paused_seconds])
        .toEqual([timerBefore.start_page, timerBefore.start_percent, timerBefore.paused_at, timerBefore.paused_seconds]);
    });

    it("refuses an Undo after a later progress edit and leaves every row unchanged", async () => {
      const a = await started();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 140 });
      await log(a.reading.id, { page: 150 });
      const before = await value(`select jsonb_build_object('reading',to_jsonb(r),'sessions',(select jsonb_agg(to_jsonb(s) order by s.id) from reading_sessions s where s.reading_id=r.id))::text from readings r where id=$1`, [a.reading.id]);
      await expect(undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo })).rejects.toThrow("changed elsewhere");
      expect(await value(`select jsonb_build_object('reading',to_jsonb(r),'sessions',(select jsonb_agg(to_jsonb(s) order by s.id) from reading_sessions s where s.reading_id=r.id))::text from readings r where id=$1`, [a.reading.id])).toBe(before);
    });

    it("still recomputes starts when preceding logs are corrected or deleted", async () => {
      const a = await started();
      const logged = await log(a.reading.id, { page: 150 });
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      await stopTimer({ sessionId, page: 170 });
      await updateSession({ sessionId: logged.session.id, fingerprint: await fp(a.reading.id), end: { page: 160 } });
      expect(await value<number>(`select start_page from reading_sessions where id=$1`, [sessionId])).toBe(160);
      await deleteSession({ sessionId: logged.session.id, fingerprint: await fp(a.reading.id) });
      expect(await value<number>(`select start_page from reading_sessions where id=$1`, [sessionId])).toBe(100);
      expect((await loadReading(a.reading.id))!.currentPage).toBe(170);
    });

    it("refuses to pause, finish, abandon or delete a reading while its timer runs", async () => {
      const a = await started();
      await startTimer({ readingId: a.reading.id });
      const f = await fp(a.reading.id);
      const message = "Stop or discard the timer for Nadja first";
      await expect(pauseReading({ readingId: a.reading.id, fingerprint: f })).rejects.toThrow(message);
      await expect(finishReading({ readingId: a.reading.id, fingerprint: f })).rejects.toThrow(message);
      await expect(abandonReading({ readingId: a.reading.id, fingerprint: f, reason: "prose" })).rejects.toThrow(message);
      await expect(deleteReading({ readingId: a.reading.id, fingerprint: f })).rejects.toThrow(message);
      // Logging progress during the timer is allowed
      await expect(log(a.reading.id, { page: 120 })).resolves.toBeTruthy();
    });

    it("keeps the start day and zone: 23:50 Amsterdam stopped at 00:40, 21:30 Mexico City", async () => {
      const a = await started();
      const { sessionId } = await startTimer({ readingId: a.reading.id, timeZone: "Europe/Amsterdam" });
      // Started at 23:50 Amsterdam on 3 Oct, 50 minutes ago in this test's clock
      await q(`update reading_sessions set started_at = (timestamp '2026-10-03 23:50' at time zone 'Europe/Amsterdam'), read_on = '2026-10-03' where id = $1`, [sessionId]);
      const stop = await stopTimer({ sessionId, page: 110, endedAt: new Date("2026-10-03T22:40:00Z") });
      expect(stop.session).toMatchObject({ readOn: "2026-10-03", timeZone: "Europe/Amsterdam" });
      // A start at 21:30 in Mexico City is that local day, with its zone
      const b = await started("La Curée");
      const t = await startTimer({ readingId: b.reading.id, timeZone: "America/Mexico_City" });
      const row = (await q(`select time_zone, read_on::text as read_on from reading_sessions where id = $1`, [t.sessionId]))[0];
      expect(row.time_zone).toBe("America/Mexico_City");
      const local = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
        .formatToParts(new Date());
      const part = (t2: string) => local.find((p) => p.type === t2)!.value;
      const expected = Number(part("hour")) < 4 ? new Date(Date.UTC(+part("year"), +part("month") - 1, +part("day") - 1)).toISOString().slice(0, 10) : `${part("year")}-${part("month")}-${part("day")}`;
      expect(row.read_on).toBe(expected);
    });

    it("gives the running timer with its reading's fingerprint", async () => {
      const a = await started();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      const running = await getRunningTimer();
      expect(running).toMatchObject({ sessionId, readingId: a.reading.id, title: "Nadja", pausedSeconds: 0, position: { page: 100 } });
      expect(running!.fingerprint).toBe(await fp(a.reading.id));
    });
  });

  describe("sessions by hand", () => {
    it("refuses a session after today, which would hold the position", async () => {
      const a = await started();
      const tz = "Europe/Amsterdam";
      const today = readingDay(new Date(), tz, 0);
      const tomorrow = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10) + 1)).toISOString().slice(0, 10);
      await expect(addSession({ readingId: a.reading.id, fingerprint: await fp(a.reading.id), readOn: tomorrow, to: { page: 300 }, timeZone: tz })).rejects.toThrow(FUTURE_SESSION);
      await expect(log(a.reading.id, { page: 300, readOn: tomorrow })).rejects.toThrow(FUTURE_SESSION);
      await expect(log(a.reading.id, { page: 300, endedAt: new Date(Date.now() + 2 * 3600_000) })).rejects.toThrow(FUTURE_SESSION);
      const first = await log(a.reading.id, { page: 150 });
      await expect(updateSession({ sessionId: first.session.id, fingerprint: await fp(a.reading.id), readOn: tomorrow })).rejects.toThrow(FUTURE_SESSION);
      // Nothing sits after today, so today's log moves the position
      expect((await log(a.reading.id, { page: 320 })).reading.currentPage).toBe(320);
    });

    it("puts a backdated session in its place and leaves the position; a newest one moves it", async () => {
      const a = await started();
      await log(a.reading.id, { page: 150, readOn: "2026-09-10" });
      await log(a.reading.id, { page: 200, readOn: "2026-09-20" });
      const back = await addSession({ readingId: a.reading.id, fingerprint: await fp(a.reading.id), readOn: "2026-09-15", to: { page: 170 }, durationSeconds: 1800, timeZone: "Europe/Amsterdam" });
      expect(back.reading.currentPage).toBe(200);
      expect((await sessionsOf(a.reading.id)).map((r) => [r.read_on, r.start_page, r.end_page])).toEqual([
        ["2026-09-10", 100, 150],
        ["2026-09-15", 150, 170],
        ["2026-09-20", 170, 200],
      ]);
      const newest = await addSession({ readingId: a.reading.id, fingerprint: await fp(a.reading.id), readOn: "2026-09-25", to: { page: 230 }, timeZone: "Europe/Amsterdam" });
      expect(newest.reading.currentPage).toBe(230);
      await expect(
        addSession({ readingId: a.reading.id, fingerprint: await fp(a.reading.id), readOn: "2026-09-26", to: { page: 240 }, startedAt: new Date("2026-09-28T12:00:00Z"), timeZone: "Europe/Amsterdam" }),
      ).rejects.toThrow("The start and end times must fall on the session's day");
    });

    it("refuses a session that shares time with another, by hand or by an edit", async () => {
      const a = await started();
      const tz = "Europe/Amsterdam";
      const add = async (startedAt: string, minutes: number, page: number) =>
        addSession({ readingId: a.reading.id, fingerprint: await fp(a.reading.id), readOn: "2026-09-15", startedAt: new Date(startedAt), durationSeconds: minutes * 60, to: { page }, timeZone: tz });
      await add("2026-09-15T12:00:00Z", 45, 150); // 14:00 to 14:45 in Amsterdam
      await expect(add("2026-09-15T12:30:00Z", 30, 170)).rejects.toThrow("Overlaps the session from 14:00 to 14:45. Change the start time or the time read.");
      await expect(add("2026-09-15T11:30:00Z", 31, 170)).rejects.toThrow("Overlaps the session from 14:00 to 14:45");
      // One that starts as the other ends is fine
      const after = await add("2026-09-15T12:45:00Z", 15, 170);
      expect(await value(`select count(*)::int from reading_sessions where reading_id = $1`, [a.reading.id])).toBe(2);
      await expect(
        updateSession({ sessionId: after.session.id, fingerprint: await fp(a.reading.id), startedAt: new Date("2026-09-15T12:40:00Z"), endedAt: new Date("2026-09-15T12:55:00Z") }),
      ).rejects.toThrow("Overlaps the session from 14:00 to 14:45");
      // A session without a start time takes no time on the clock
      await addSession({ readingId: a.reading.id, fingerprint: await fp(a.reading.id), readOn: "2026-09-15", durationSeconds: 1800, to: { page: 190 }, timeZone: tz });
    });

    it("still edits a session that already shares time, unless the edit takes new time", async () => {
      const a = await started();
      const tz = "Europe/Amsterdam";
      const add = async (startedAt: string, minutes: number, page: number) =>
        addSession({ readingId: a.reading.id, fingerprint: await fp(a.reading.id), readOn: "2026-09-15", startedAt: new Date(startedAt), durationSeconds: minutes * 60, to: { page }, timeZone: tz });
      await add("2026-09-15T12:00:00Z", 45, 150);
      await add("2026-09-15T14:00:00Z", 30, 200);
      const third = await add("2026-09-15T13:00:00Z", 30, 170);
      // Saved before the rule: move it over the first session
      await q(`update reading_sessions set started_at = '2026-09-15T12:30:00Z' where id = $1`, [third.session.id]);
      await updateSession({ sessionId: third.session.id, fingerprint: await fp(a.reading.id), note: "Kept" });
      expect(await value(`select note from reading_sessions where id = $1`, [third.session.id])).toBe("Kept");
      await expect(
        updateSession({ sessionId: third.session.id, fingerprint: await fp(a.reading.id), endedAt: new Date("2026-09-15T14:10:00Z") }),
      ).rejects.toThrow("Overlaps the session from 16:00 to 16:30");
    });

    it("deletes a session and restores the same row and position", async () => {
      const a = await started();
      await log(a.reading.id, { page: 150, readOn: "2026-09-10" });
      const second = await log(a.reading.id, { page: 200, readOn: "2026-09-20" });
      const before = (await sessionsOf(a.reading.id)).map((r) => ({ ...r }));
      const { reading, session } = await deleteSession({ sessionId: second.session.id, fingerprint: await fp(a.reading.id) });
      expect(reading.currentPage).toBe(150);
      const restored = await restoreSession({ readingId: a.reading.id, fingerprint: reading.fingerprint, snapshot: JSON.parse(JSON.stringify(session)) });
      expect(restored.currentPage).toBe(200);
      expect((await sessionsOf(a.reading.id)).map((r) => ({ ...r }))).toEqual(before);
    });
  });

  describe("pace", () => {
    it("counts pages with countedPagesSql, leaves out the running timer and closing sessions, gives numbers", async () => {
      const workId = await value(`insert into works(title, slug) values ('Zero', 'zero-${++serial}') returning id`);
      const editionId = await value(`insert into editions(work_id, title, language, page_count) values ($1, 'Zero', 'fr', 480) returning id`, [workId]);
      const r = await startReading({ workId, editionId, startedOn: "2026-09-01", startedPrecision: "day", timeZone: "Europe/Amsterdam" });
      // p. 400 by mistake, then p. 212 the same day: the last log is corrected
      await log(r.id, { page: 400, readOn: "2026-09-02", durationSeconds: 3600 });
      await log(r.id, { page: 212, readOn: "2026-09-02" });
      const { sessionId } = await startTimer({ readingId: r.id });
      await backdate(sessionId, 30);
      const ctx = await getPaceContext([r.id]);
      const pace = ctx.readings[r.id];
      // countedPagesSql counts by share of the page total: 212 pages, give or take a rounding of the percent
      expect(pace.sessions.map((x) => [x.readOn, Math.round(x.pages), x.durationSeconds])).toEqual([["2026-09-02", 212, 3600]]);
      expect(typeof pace.currentPercent).toBe("number");
      expect(pace).toMatchObject({ format: "print", unit: "pages", language: "fr", totalPages: 480 });
      await discardTimer({ sessionId });
      // A finish writes a closing session without a duration: it counts pages but no time
      await finishReading({ readingId: r.id, fingerprint: await fp(r.id) });
      const after = await getPaceContext([r.id]);
      expect(after.readings[r.id].sessions.filter((x) => x.durationSeconds).length).toBe(1);
    });

    it("reads the readings in progress by status, the same as by their ids, leaving out a paused one", async () => {
      const a = await started("Nadja");
      await log(a.reading.id, { page: 150, readOn: "2026-09-10", durationSeconds: 3600 });
      const b = await started("La Curée");
      await pauseReading({ readingId: b.reading.id, fingerprint: await fp(b.reading.id) });
      const byStatus = await getPaceContext("reading");
      expect(Object.keys(byStatus.readings)).toEqual([a.reading.id]);
      expect(byStatus.readings[a.reading.id]).toEqual((await getPaceContext([a.reading.id])).readings[a.reading.id]);
    });

    it("gives his priors by language and format, by format and overall, also with no reading", async () => {
      const fr = await started("Nadja");
      await log(fr.reading.id, { page: 160, readOn: "2026-09-02", durationSeconds: 7200 });
      const enWork = await value(`insert into works(title, slug) values ('Watt', 'watt-${++serial}') returning id`);
      const enEdition = await value(`insert into editions(work_id, title, language, page_count) values ($1, 'Watt', 'en', 300) returning id`, [enWork]);
      const en = await startReading({ workId: enWork, editionId: enEdition, startedOn: "2026-09-01", startedPrecision: "day", timeZone: "Europe/Amsterdam" });
      await log(en.id, { page: 120, readOn: "2026-09-03", durationSeconds: 3600 });
      const { priors } = await getPaceContext([]);
      expect(priors.byLanguageFormat["fr|print"]).toBeCloseTo(30, 1);
      expect(priors.byLanguageFormat["en|print"]).toBeCloseTo(120, 1);
      expect(priors.byFormat.print).toBeCloseTo(60, 1);
      expect(priors.overall).toBeCloseTo(60, 1);
    });
  });

  describe("timer origin with unknown reading start (SLN-996)", () => {
    async function legacyPosition(position = { page: 60 as number | null, percent: 25 as number | null, minutes: null as number | null }, audio = false) {
      const a = await started("Legacy timer", 240);
      await q(`update readings set start_page=null,start_percent=null,start_minutes=null,
        current_page=$2,current_percent=$3,current_minutes=$4,
        format=$5,unit=$6,total_pages=$7,total_minutes=$8 where id=$1`,
      [a.reading.id, position.page, position.percent, position.minutes, audio ? "audio" : "print", audio ? "minutes" : position.page == null ? "percent" : "pages", audio ? null : 240, audio ? 600 : null]);
      return a;
    }
    const timerRow = async (id: string) => (await q(`select edition_id,format,pages_total,note,start_page,start_percent::float8,start_minutes,end_page,end_percent::float8,end_minutes,ended_at,duration_seconds,paused_at,paused_seconds,pages_read from reading_sessions where id=$1`, [id]))[0];
    const unrelated = async (id: string) => ({
      readings: await value(`select coalesce(string_agg(md5(to_jsonb(r)::text),'' order by id),'') from readings r where id<>$1`, [id]),
      sessions: await value(`select coalesce(string_agg(md5(to_jsonb(s)::text),'' order by id),'') from reading_sessions s where reading_id<>$1`, [id]),
    });

    it.each([false, true])("restores60 after a real timer start, including legacy null timer counters=%s", async legacyTimer => {
      const a = await legacyPosition();
      const other = await started("Unrelated timer book");
      await log(other.reading.id, { page: 120, durationSeconds: 300, note: "Unrelated session stays byte-identical" });
      const otherRows = await unrelated(a.reading.id);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      expect(await timerRow(sessionId)).toMatchObject({ start_page: 60, start_percent: 25, start_minutes: null });
      if (legacyTimer) await q(`update reading_sessions set start_page=null,start_percent=null,start_minutes=null where id=$1`, [sessionId]);
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      expect(await timerRow(sessionId)).toMatchObject({ start_page: 60, start_percent: 25, start_minutes: null, end_page: 61, pages_read: 1 });
      expect(stopped.reading).toMatchObject({ currentPage: 61, startPage: null, startPercent: null, startMinutes: null });
      expect(await unrelated(a.reading.id)).toEqual(otherRows);
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored).toMatchObject({ currentPage: 60, currentPercent: 25, currentMinutes: null, startPage: null, startPercent: null, startMinutes: null });
      expect((await getRunningTimer())?.sessionId).toBe(sessionId);
      expect(await timerRow(sessionId)).toMatchObject({ end_page: null, end_percent: null, end_minutes: null, ended_at: null, duration_seconds: null });
      expect(await unrelated(a.reading.id)).toEqual(otherRows);
      const repeated = await stopTimer({ sessionId, page: 62 });
      expect(await unrelated(a.reading.id)).toEqual(otherRows);
      const again = await undoStopTimer({ sessionId, fingerprint: repeated.reading.fingerprint, undo: repeated.undo });
      expect(again).toMatchObject({ currentPage: 60, currentPercent: 25, currentMinutes: null });
      expect(await unrelated(a.reading.id)).toEqual(otherRows);
    });

    it.each([
      { name: "page only", position: { page: 60, percent: null, minutes: null }, stop: { page: 61 }, audio: false },
      { name: "percent only", position: { page: null, percent: 25, minutes: null }, stop: { percent: 30 }, audio: false },
      { name: "audio only", position: { page: null, percent: null, minutes: 90 }, stop: { minutes: 120 }, audio: true },
      { name: "entirely unknown", position: { page: null, percent: null, minutes: null }, stop: { chapter: "I" }, audio: false },
    ])("preserves unknown dimensions: $name", async ({ position, stop, audio }) => {
      const a = await legacyPosition(position, audio);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, ...stop });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored).toMatchObject({ currentPage: position.page, currentPercent: position.percent, currentMinutes: position.minutes, startPage: null, startPercent: null, startMinutes: null });
    });

    it("restores current60 even when the original reading start is zero", async () => {
      const a = await legacyPosition();
      await q(`update readings set start_page=0 where id=$1`, [a.reading.id]);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored).toMatchObject({ startPage: 0, startPercent: null, currentPage: 60, currentPercent: 25, currentMinutes: null });
    });

    it("keeps duration-only predecessors intact without changing manual history replay", async () => {
      const a = await legacyPosition();
      const duration = await log(a.reading.id, { minutes: 5 });
      const durationBefore = await value(`select md5(to_jsonb(s)::text) from reading_sessions s where id=$1`, [duration.session.id]);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored.currentPage).toBe(60);
      expect(await value(`select md5(to_jsonb(s)::text) from reading_sessions s where id=$1`, [duration.session.id])).toBe(durationBefore);
      const stopAgain = await stopTimer({ sessionId, page: 61 });
      await updateSession({ sessionId, fingerprint: stopAgain.reading.fingerprint, note: "Later genuine edit" });
      await expect(undoStopTimer({ sessionId, fingerprint: stopAgain.reading.fingerprint, undo: stopAgain.undo })).rejects.toThrow("changed elsewhere");
      // Current replay keeps the timer's captured starting page. A note edit
      // must not credit the 60 pages reached before the timer began.
      expect((await timerRow(sessionId)).start_page).toBe(60);
      expect(await counted(a.reading.id)).toBe(1);
    });

    it("keeps an earlier positional log authoritative through correction, Undo and deletion", async () => {
      const a = await legacyPosition();
      const first = await log(a.reading.id, { page: 80 });
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 70, goingBack: "fix_last_log" });
      expect(stopped.session).toMatchObject({ startPage: 70, endPage: 70 });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored.currentPage).toBe(80);
      await discardTimer({ sessionId });
      await deleteSession({ sessionId: first.session.id, fingerprint: await fp(a.reading.id) });
      expect((await loadReading(a.reading.id))!).toMatchObject({ currentPage: 0, currentPercent: 0 });
    });

    it("keeps a captured timer zero while restoring the reading's advanced current position", async () => {
      const a = await legacyPosition({ page: 0, percent: 0, minutes: null });
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await q(`update readings set current_page=60,current_percent=25 where id=$1`, [a.reading.id]);
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      expect(stopped.session).toMatchObject({ startPage: 0, startPercent: 0 });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored).toMatchObject({ currentPage: 60, currentPercent: 25 });
      expect(await timerRow(sessionId)).toMatchObject({ start_page: 0, start_percent: 0 });
    });

    it("restores current ahead of older positional history and preserves chapter text or null", async () => {
      const a = await legacyPosition();
      await log(a.reading.id, { page: 50 });
      await q(`update readings set current_page=60,current_percent=25,current_chapter='Before' where id=$1`, [a.reading.id]);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61, chapter: "After" });
      expect(stopped.session.startPage).toBe(60);
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored).toMatchObject({ currentPage: 60, currentPercent: 25, currentChapter: "Before" });
      await q(`update readings set current_chapter=null where id=$1`, [a.reading.id]);
      const again = await stopTimer({ sessionId, page: 62, chapter: "After again" });
      const back = await undoStopTimer({ sessionId, fingerprint: again.reading.fingerprint, undo: again.undo });
      expect(back.currentChapter).toBeNull();
    });

    it("accepts an older Undo payload and rejects impossible snapshot coordinates before writing", async () => {
      const a = await legacyPosition();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      const bad = { ...stopped.undo, timer: { ...stopped.undo.timer!, before: { ...stopped.undo.timer!.before!, position: { ...stopped.undo.timer!.before!.position, page: 241 } } } };
      await expect(undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: bad })).rejects.toThrow("last page");
      expect((await loadReading(a.reading.id))!.currentPage).toBe(61);
      expect((await timerRow(sessionId)).ended_at).not.toBeNull();
      const { before: _before, ...oldTimer } = stopped.undo.timer!;
      await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: { ...stopped.undo, timer: oldTimer } });
      expect((await getRunningTimer())?.sessionId).toBe(sessionId);
      expect((await loadReading(a.reading.id))!.currentPage).toBe(0);
    });

    it.each([false, true])("restores original timer edition/format/total context (null edition=%s)", async noEdition => {
      const a = await legacyPosition();
      if (noEdition) await q(`update readings set edition_id=null where id=$1`, [a.reading.id]);
      const alternate = await value(`insert into editions(work_id,title,language,page_count) values ($1,'Alternate','en',480) returning id`, [a.workId]);
      await q(`update readings set last_read_at=$2::timestamptz where id=$1`, [a.reading.id, "2026-09-01T12:34:56.789+02:00"]);
      const before = (await loadReading(a.reading.id))!;
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      const originalNote = " " + "x".repeat(1998) + " ";
      await q(`update reading_sessions set note=$2 where id=$1`, [sessionId, originalNote]);
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, editionId: alternate, format: "ebook", page: 122, note: "After note" });
      expect(await timerRow(sessionId)).toMatchObject({ edition_id: alternate, format: "ebook", pages_total: 480, start_page: 120, note: "After note" });
      // recordProgress changes the session's edition/format, not the reading's.
      expect(stopped.reading).toMatchObject({ editionId: before.editionId, format: before.format, unit: before.unit });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored).toMatchObject({ editionId: before.editionId, format: before.format, unit: before.unit, currentPage: 60, currentPercent: 25, currentMinutes: null, lastReadAt: before.lastReadAt });
      expect(await timerRow(sessionId)).toMatchObject({ edition_id: before.editionId, format: "print", pages_total: 240, start_page: 60, start_percent: 25, start_minutes: null, note: originalNote });
    });

    it.each(["removed", "moved to another work"])("refuses Undo when its original timer edition is %s after Stop", async change => {
      const a = await legacyPosition();
      const other = await started("Other edition owner");
      const alternate = await value(`insert into editions(work_id,title,language,page_count) values ($1,'Alternate','en',480) returning id`, [a.workId]);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      // A valid same-work edition switch while the timer runs leaves its captured
      // start in the original edition. Stop then files it under the new edition.
      await q(`update readings set edition_id=$2,total_pages=480,current_page=120,current_percent=25 where id=$1`, [a.reading.id, alternate]);
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, editionId: alternate, format: "ebook", page: 122 });
      expect(stopped.undo.timer!.before!.editionId).toBe(a.editionId);
      if (change === "removed") await q(`delete from editions where id=$1`, [a.editionId]);
      else await q(`update editions set work_id=$2 where id=$1`, [a.editionId, other.workId]);
      // The changed catalogue row no longer backs the reading or stopped timer:
      // this tests snapshot validation, not only the ordinary stale fingerprint.
      expect(await fp(a.reading.id)).toBe(stopped.reading.fingerprint);
      const before = await value(`select md5(to_jsonb(r)::text) from readings r where id=$1`, [a.reading.id]);
      const sessionsBefore = await value(`select string_agg(md5(to_jsonb(s)::text),'' order by id) from reading_sessions s`);
      await expect(undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo })).rejects.toThrow("belongs to another book");
      expect(await value(`select md5(to_jsonb(r)::text) from readings r where id=$1`, [a.reading.id])).toBe(before);
      expect(await value(`select string_agg(md5(to_jsonb(s)::text),'' order by id) from reading_sessions s`)).toBe(sessionsBefore);
      expect((await timerRow(sessionId)).ended_at).not.toBeNull();
    });

    it("refuses an edition reassigned after Undo preflight while it waits for the reading lock", async () => {
      const a = await legacyPosition();
      const other = await started("Concurrent edition owner");
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      // Keep the same edition ID: the session trigger alone only validates a
      // changed ID and cannot close this preflight-to-transaction race.
      expect(stopped.undo.timer!.before!.editionId).toBe(a.editionId);
      expect((await timerRow(sessionId)).edition_id).toBe(a.editionId);
      const readingsBefore = await value(`select string_agg(md5(to_jsonb(r)::text),'' order by id) from readings r`);
      const sessionsBefore = await value(`select string_agg(md5(to_jsonb(s)::text),'' order by id) from reading_sessions s`);
      let locked!: (pid: number) => void;
      let lockFailed!: (error: unknown) => void;
      let unlock!: () => void;
      const ready = new Promise<number>((resolve, reject) => { locked = resolve; lockFailed = reject; });
      const gate = new Promise<void>(resolve => { unlock = resolve; });
      const holder = client!.begin(async tx => {
        const [backend] = await tx.unsafe("select pg_backend_pid()::int as pid");
        await tx.unsafe("select id from readings where id=$1::uuid for update", [a.reading.id]);
        locked(Number(backend.pid));
        await gate;
      });
      void holder.catch(lockFailed);
      const blocker = await ready;
      const undoing = Promise.allSettled([undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo })]);
      try {
        // Positively observe this Undo's reading-row waiter, rather than
        // guessing when its edition preflight has completed with a sleep.
        await vi.waitFor(async () => {
          const waiting = await value<number>(`select count(*)::int from pg_stat_activity a
            where a.datname=current_database() and $1::int=any(pg_blocking_pids(a.pid))
            and lower(a.query) like '%from readings%for update%'`, [blocker]);
          expect(waiting).toBe(1);
        }, { timeout: 5000, interval: 10 });
        await q(`update editions set work_id=$2 where id=$1`, [a.editionId, other.workId]);
        expect(await fp(a.reading.id)).toBe(stopped.reading.fingerprint);
      } finally {
        unlock();
        try { await holder; } finally { await undoing; }
      }
      const [result] = await undoing;
      expect(result.status).toBe("rejected");
      if (result.status === "rejected") expect(String(result.reason)).toContain("belongs to another book");
      expect(await value(`select work_id from editions where id=$1`, [a.editionId])).toBe(other.workId);
      expect(await value(`select string_agg(md5(to_jsonb(r)::text),'' order by id) from readings r`)).toBe(readingsBefore);
      expect(await value(`select string_agg(md5(to_jsonb(s)::text),'' order by id) from reading_sessions s`)).toBe(sessionsBefore);
      expect((await timerRow(sessionId)).ended_at).not.toBeNull();
    });

    it("retains captured edition totals when the same-work catalogue page count changes", async () => {
      const a = await legacyPosition();
      const alternate = await value(`insert into editions(work_id,title,language,page_count) values ($1,'Alternate','en',480) returning id`, [a.workId]);
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, editionId: alternate, page: 122 });
      await q(`update editions set page_count=40 where id=$1`, [a.editionId]);
      // Catalogue correction does not retroactively replace the session's
      // historical 240-page context or reject its previously valid page60.
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored).toMatchObject({ currentPage: 60, currentPercent: 25 });
      expect(await timerRow(sessionId)).toMatchObject({ edition_id: a.editionId, pages_total: 240, start_page: 60, start_percent: 25 });
    });

    it("refuses an Undo snapshot naming another work's edition", async () => {
      const a = await legacyPosition();
      const other = await started("Another work");
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      const forged = { ...stopped.undo, timer: { ...stopped.undo.timer!, before: { ...stopped.undo.timer!.before!, editionId: other.editionId } } };
      await expect(undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: forged })).rejects.toThrow("belongs to another book");
      expect((await timerRow(sessionId)).ended_at).not.toBeNull();
      expect((await loadReading(a.reading.id))!.currentPage).toBe(61);
    });

    it("restores a paused timer's clock and the legacy position", async () => {
      const a = await legacyPosition();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const paused = await pauseTimer({ sessionId });
      const stopped = await stopTimer({ sessionId, page: 61 });
      const restored = await undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo });
      expect(restored).toMatchObject({ currentPage: 60, currentPercent: 25, currentMinutes: null });
      const timer = await getRunningTimer();
      expect(timer?.sessionId).toBe(sessionId);
      expect(new Date(timer!.pausedAt!).getTime()).toBe(new Date(paused!.pausedAt!).getTime());
      expect(timer?.pausedSeconds).toBe(paused!.pausedSeconds);
    });

    it("allows only one concurrent stop and one concurrent Undo", async () => {
      const a = await legacyPosition();
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stops = await Promise.allSettled([stopTimer({ sessionId, page: 61 }), stopTimer({ sessionId, page: 61 })]);
      const succeeded = stops.filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof stopTimer>>> => result.status === "fulfilled");
      expect(succeeded).toHaveLength(1);
      const stopped = succeeded[0].value;
      const undos = await Promise.allSettled([undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo }), undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo })]);
      expect(undos.filter(result => result.status === "fulfilled")).toHaveLength(1);
      expect((await loadReading(a.reading.id))!.currentPage).toBe(60);
      expect((await sessionsOf(a.reading.id)).filter(row => row.ended_at == null)).toHaveLength(1);
    });

    it("refuses Undo after a changed reading or another running timer", async () => {
      const a = await legacyPosition();
      const b = await started("Other running timer");
      const { sessionId } = await startTimer({ readingId: a.reading.id });
      await backdate(sessionId, 2);
      const stopped = await stopTimer({ sessionId, page: 61 });
      await q(`update readings set current_chapter='Changed elsewhere' where id=$1`, [a.reading.id]);
      await expect(undoStopTimer({ sessionId, fingerprint: stopped.reading.fingerprint, undo: stopped.undo })).rejects.toThrow("changed elsewhere");
      await startTimer({ readingId: b.reading.id });
      await expect(undoStopTimer({ sessionId, fingerprint: await fp(a.reading.id), undo: stopped.undo })).rejects.toThrow("A timer is running for Other running timer");
      expect((await loadReading(a.reading.id))!.currentPage).toBe(61);
      expect((await timerRow(sessionId)).ended_at).not.toBeNull();
    });
  });

  describe("settings", () => {
    it("leaves stored reading days alone when the day start hour changes", async () => {
      const a = await started();
      await log(a.reading.id, { page: 150, readOn: "2026-09-10" });
      expect(await updateAppSettings({ readingDayStartHour: 0 })).toMatchObject({ ok: true });
      expect((await sessionsOf(a.reading.id)).map((r) => r.read_on)).toEqual(["2026-09-10"]);
    });

    it("refuses an hour of 7, a week starting on Wednesday and a check of 10 minutes", async () => {
      await q(`insert into app_settings(id) values (true) on conflict do nothing`);
      for (const [column, v, constraint] of [
        ["reading_day_start_hour", 7, "app_settings_reading_day_start_hour_check"],
        ["reading_week_start", 3, "app_settings_reading_week_start_check"],
        ["reading_timer_check_minutes", 10, "app_settings_reading_timer_check_minutes_check"],
      ] as const)
        await expect(q(`update app_settings set ${column} = $1`, [v])).rejects.toMatchObject({ constraint_name: constraint });
      expect(await updateAppSettings({ readingDayStartHour: 7 })).toMatchObject({ ok: false });
    });
  });
});
