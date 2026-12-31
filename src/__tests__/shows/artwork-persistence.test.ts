import { expect, it } from "vitest";
import {
  backupOf,
  backupSchema,
  change,
  commandSchema,
  initial,
} from "@/lib/shows/tracking";
import type { Personal, ShowAction } from "@/lib/shows/types";
import { series, today, tracked } from "./fixture";

const posterFrame = { x: 18.5, y: 65, zoom: 1.8 };
const backdropFrame = { x: 50, y: 0, zoom: 1 };
const edit = (
  data: Personal,
  fields: Omit<Extract<ShowAction, { type: "edit" }>, "id" | "type">,
) =>
  change(
    series,
    data,
    { id: series.id, type: "edit", ...fields },
    "request",
    today,
    today,
  );

it("round-trips independent poster and backdrop framing without leaking private undo state", () => {
  const adjusted = edit(initial("test"), {
    posterFrame,
    backdropFrame,
    backdrop: "/sky.jpg",
  });
  const show = { ...tracked(), ...adjusted, customBackdrop: adjusted.backdrop };
  const backup = backupSchema.parse(backupOf(show, []));
  expect(backup.personal).toMatchObject({
    posterFrame,
    backdropFrame,
    backdrop: "/sky.jpg",
  });
  expect(edit(adjusted, { notes: "Preserve both" })).toMatchObject({
    posterFrame,
    backdropFrame,
  });
  const swapped = edit(adjusted, { poster: "/alternate.jpg" });
  expect(swapped.posterFrame).toBeUndefined();
  expect(swapped.backdropFrame).toEqual(backdropFrame);
  expect(edit(adjusted, { backdropFrame: null }).backdropFrame).toBeUndefined();
  expect(edit(adjusted, { backdropFrame: null }).posterFrame).toEqual(
    posterFrame,
  );
});

it("rejects invalid frame data in both requests and backups, while accepting old backups", () => {
  const backup = backupOf(tracked(), []);
  expect(
    backupSchema.safeParse(JSON.parse(JSON.stringify(backup))).success,
  ).toBe(true);
  for (const invalid of [
    { x: -1 },
    { y: 101 },
    { zoom: 0.99 },
    { zoom: 3.01 },
    { x: Infinity },
    { url: "invalid" },
  ]) {
    const frame = { ...posterFrame, ...invalid };
    expect(
      commandSchema.safeParse({
        type: "edit",
        id: series.id,
        posterFrame: frame,
      }).success,
    ).toBe(false);
    expect(
      backupSchema.safeParse({
        ...backup,
        personal: { ...backup.personal, backdropFrame: frame },
      }).success,
    ).toBe(false);
  }
});
