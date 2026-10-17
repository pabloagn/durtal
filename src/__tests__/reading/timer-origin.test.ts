import { describe, expect, it } from "vitest";
import { undoStopTimerSchema } from "@/lib/validations/reading";
import { planPositions, type Reading } from "@/lib/reading/service";

const ids = { sessionId: "93000004-0000-4000-9000-000000000002", fingerprint: "a".repeat(32) };
const input = (position: { page: number | null; percent: number | null; minutes: number | null; chapter: string | null }) => ({
  ...ids, undo: { sessionId: ids.sessionId, restoreEnd: null, repause: false, timer: {
    pausedAt: null, pausedSeconds: 0, fixedSessionId: null,
    before: { position, start: { page: position.page, percent: position.percent, minutes: position.minutes },
      editionId: null, format: "print", pagesTotal: 240, note: null, lastReadAt: null },
  } },
});

describe("timer Undo snapshots (SLN-996)", () => {
  it.each([
    { page: 60, percent: null, minutes: null, chapter: null },
    { page: null, percent: 25, minutes: null, chapter: "III" },
    { page: null, percent: null, minutes: 90, chapter: null },
    { page: 0, percent: 0, minutes: null, chapter: null },
    { page: null, percent: null, minutes: null, chapter: null },
  ])("preserves every explicit null and zero in %j", position => {
    expect(undoStopTimerSchema.parse(input(position)).undo.timer?.before?.position).toEqual(position);
  });

  it.each([NaN, Infinity, -1, 100_001, 1.5])("refuses invalid snapshot page %s", page => {
    expect(undoStopTimerSchema.safeParse(input({ page, percent: null, minutes: null, chapter: null })).success).toBe(false);
  });

  it("refuses missing coordinates and invalid percent, minutes and chapter", () => {
    const base = input({ page: 60, percent: 25, minutes: null, chapter: null });
    for (const position of [
      { page: 60, percent: 25, chapter: null },
      { page: 60, percent: 101, minutes: null, chapter: null },
      { page: 60, percent: 25, minutes: -1, chapter: null },
      { page: 60, percent: 25, minutes: null, chapter: "x".repeat(301) },
    ]) expect(undoStopTimerSchema.safeParse({ ...base, undo: { ...base.undo, timer: { ...base.undo.timer, before: { ...base.undo.timer.before, position } } } }).success).toBe(false);
  });

  it.each([
    { editionId: "not-a-uuid" },
    { format: "vinyl" },
    { pagesTotal: 0 },
    { note: "x".repeat(2001) },
    { lastReadAt: "yesterday" },
    { start: { page: null, percent: 101, minutes: null } },
  ])("refuses invalid snapshot context %j", patch => {
    const base = input({ page: 60, percent: 25, minutes: null, chapter: null });
    expect(undoStopTimerSchema.safeParse({ ...base, undo: { ...base.undo, timer: { ...base.undo.timer, before: { ...base.undo.timer.before, ...patch } } } }).success).toBe(false);
  });

  it("preserves a maximum-length stored note verbatim and serializable timestamp offsets", () => {
    const base = input({ page: 60, percent: 25, minutes: null, chapter: null });
    const before = { ...base.undo.timer.before, note: " " + "x".repeat(1998) + " ", lastReadAt: "2026-09-01T12:34:56.789+02:00" };
    expect(undoStopTimerSchema.parse({ ...base, undo: { ...base.undo, timer: { ...base.undo.timer, before } } }).undo.timer?.before).toEqual(before);
  });

  it("accepts the older Undo payload without a snapshot", () => {
    const base = input({ page: 60, percent: 25, minutes: null, chapter: null });
    const { before: _before, ...timer } = base.undo.timer;
    expect(undoStopTimerSchema.parse({ ...base, undo: { ...base.undo, timer } }).undo.timer?.before).toBeUndefined();
  });

  it("does not change ordinary history replay or confuse a reading start with current position", () => {
    const row = { startPage: 0, startPercent: null, startMinutes: null, currentPage: 60, currentPercent: 25, currentMinutes: null, currentChapter: "III", totalPages: 240, totalMinutes: null } as Reading;
    expect(planPositions(row, []).position).toEqual({ page: 0, percent: null, minutes: null, chapter: "III" });
  });
});
