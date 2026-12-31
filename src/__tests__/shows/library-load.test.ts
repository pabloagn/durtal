// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ShowsProvider, useShows } from "@/components/shows/provider";
import type { Show } from "@/lib/shows/types";
import { today, tracked } from "./fixture";

let pathname = "/shows";
const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
}));
vi.mock("@/components/shows/person", () => ({ ShowPerson: () => null }));
vi.mock("@/components/shows/back-to-shows", () => ({
  ShowsNavigation: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/shows/alerts", () => ({
  ShowAlerts: () => createElement("span", null, "alerts"),
}));
vi.mock("@/lib/notifications/toast", () => ({ toast: {} }));
vi.mock("@/lib/reader/uuid", () => ({ readerUuid: () => "request" }));

const detail = "/api/shows/library?detail=88&only=1";
const summary = "/api/shows/library?detail=0";
const etag = 'W/"first"';
const listed = { ...tracked(), posters: [], credits: [] };
const other = { ...listed, id: 12, workId: "other" };
function response(shows: Show[], date = today, token?: string) {
  return Response.json(
    { shows, today: date, collections: [{ id: "one", name: "Shelf" }] },
    { headers: token ? { ETag: token } : {} },
  );
}
const fetch = vi.fn<typeof globalThis.fetch>();
let host: HTMLElement;
let root: Root;
let context: ReturnType<typeof useShows>;
function Probe() {
  context = useShows();
  return null;
}
async function visit(path: string) {
  pathname = path;
  await act(async () => {
    root.render(
      createElement(ShowsProvider, { children: createElement(Probe) }),
    );
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetch.mockReset());
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("renders the direct show before the full list and does not run alerts on a partial snapshot", async () => {
  const background = Promise.withResolvers<Response>();
  fetch
    .mockResolvedValueOnce(response([tracked()]))
    .mockReturnValueOnce(background.promise);
  await visit("/shows/tmdb-88");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([detail, summary]);
  expect(context.loading).toBe(false);
  expect(context.partial).toBe(true);
  expect(context.shows[0].posters).toEqual(tracked().posters);
  expect(host.textContent).toBe("");
  await act(async () =>
    background.resolve(response([other, listed], today, etag)),
  );
  expect(context.partial).toBe(false);
  expect(context.shows.map((show) => show.id)).toEqual([12, 88]);
  expect(context.shows[1].posters).toEqual(tracked().posters);
  expect(host.textContent).toBe("alerts");
  await visit("/shows");
  expect(context.loading).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("does not present a single row as the library if navigating back during hydration", async () => {
  const late = Promise.withResolvers<Response>();
  const home = Promise.withResolvers<Response>();
  fetch
    .mockResolvedValueOnce(response([tracked()]))
    .mockReturnValueOnce(late.promise)
    .mockReturnValueOnce(home.promise);
  await visit("/shows/tmdb-88");
  await visit("/shows");
  expect(context.loading).toBe(true);
  expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => home.resolve(response([other, listed])));
  await act(async () => late.resolve(response([])));
  expect(context.shows).toHaveLength(2);
  expect(context.partial).toBe(false);
});

it("keeps a working detail on a failed background refresh and retries", async () => {
  fetch
    .mockResolvedValueOnce(response([tracked()]))
    .mockRejectedValueOnce(Error("offline"));
  await visit("/shows/tmdb-88");
  expect(context.error).toBeNull();
  expect(context.libraryError).toBeTruthy();
  expect(context.partial).toBe(true);
  fetch
    .mockResolvedValueOnce(response([tracked()]))
    .mockResolvedValueOnce(response([listed, other]));
  await act(() => context.reload());
  expect(context.libraryError).toBeNull();
  expect(context.partial).toBe(false);
});

it("revalidates complete lists conditionally, coalesces visibility events and preserves identity on 304", async () => {
  const pending = Promise.withResolvers<Response>();
  fetch
    .mockResolvedValueOnce(response([listed, other], today, etag))
    .mockReturnValueOnce(pending.promise);
  await visit("/shows");
  const initial = context.shows;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1][1]?.headers).toEqual({ "If-None-Match": etag });
  await act(async () => pending.resolve(new Response(null, { status: 304 })));
  expect(context.shows).toBe(initial);
  expect(context.error).toBeNull();
});

it("uses a single row to navigate from a warm list, then drops the old token after an edit", async () => {
  fetch
    .mockResolvedValueOnce(response([listed, other], today, etag))
    .mockResolvedValueOnce(response([tracked()]));
  await visit("/shows");
  await visit("/shows/tmdb-88");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([summary, detail]);
  const edited = { ...tracked(), revision: 2, notes: "new" };
  fetch.mockResolvedValueOnce(response([edited]));
  await act(async () => {
    await context.act({ type: "edit", id: 88, notes: "new" });
  });
  await visit("/shows");
  expect(context.shows[0].notes).toBe("new");
  fetch.mockResolvedValueOnce(response([edited, other]));
  await act(() => context.reload());
  expect(fetch.mock.calls[3][1]?.headers).toBeUndefined();
});

it("does not merge the prior day's shows or alert until every projection has rolled over", async () => {
  const nextDay = "2026-01-03";
  const background = Promise.withResolvers<Response>();
  fetch
    .mockResolvedValueOnce(response([listed, other], today, etag))
    .mockResolvedValueOnce(response([tracked()], nextDay))
    .mockReturnValueOnce(background.promise);
  await visit("/shows");
  await visit("/shows/tmdb-88");
  expect(context.today).toBe(nextDay);
  expect(context.partial).toBe(true);
  expect(context.shows).toHaveLength(1);
  expect(fetch.mock.calls[2][1]?.headers).toBeUndefined();
  await act(async () => background.resolve(response([listed, other], nextDay)));
  expect(context.shows).toHaveLength(2);
  expect(context.partial).toBe(false);
});

it("does not let a late summary replace a save made while it was loading", async () => {
  const stale = Promise.withResolvers<Response>();
  const edited = { ...tracked(), revision: 2, favourite: true };
  fetch
    .mockResolvedValueOnce(response([tracked()]))
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(response([edited]))
    .mockResolvedValueOnce(response([edited]))
    .mockResolvedValueOnce(
      response([other, { ...edited, posters: [] }], today, etag),
    );
  await visit("/shows/tmdb-88");
  await act(async () => {
    await context.act({ type: "edit", id: 88, favourite: true });
  });
  expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => stale.resolve(response([listed])));
  expect(context.shows.map((show) => show.id)).toEqual([12, 88]);
  expect(context.shows[1]).toMatchObject({
    favourite: true,
    revision: 2,
    posters: edited.posters,
  });
  expect(context.partial).toBe(false);
});

it("refetches only the open show when its revision changed between reads", async () => {
  const edited = { ...tracked(), tags: ["new"], revision: 2 };
  fetch
    .mockResolvedValueOnce(response([tracked()]))
    .mockResolvedValueOnce(
      response([other, { ...edited, posters: [] }], today, etag),
    )
    .mockResolvedValueOnce(response([edited]));
  await visit("/shows/tmdb-88");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    detail,
    summary,
    detail,
  ]);
  expect(context.shows[1]).toMatchObject({
    tags: ["new"],
    posters: edited.posters,
  });
  expect(context.partial).toBe(false);
});

it("keeps fresher catalogue fields from the summary and rich media from the full record", async () => {
  const edited = {
    ...listed,
    tags: ["new"],
    collectionIds: ["one"],
    favourite: true,
    rating: 4,
    notes: "changed elsewhere",
  };
  fetch
    .mockResolvedValueOnce(response([tracked()]))
    .mockResolvedValueOnce(response([edited, other], today, etag));
  await visit("/shows/tmdb-88");
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(context.shows[0]).toMatchObject({
    tags: edited.tags,
    collectionIds: edited.collectionIds,
    favourite: true,
    rating: 4,
    notes: edited.notes,
    credits: tracked().credits,
    posters: tracked().posters,
  });
  expect(context.partial).toBe(false);
});

it("drops the old list validator when a navigation returns a changed catalogue mark", async () => {
  const edited = { ...tracked(), anathema: true };
  fetch
    .mockResolvedValueOnce(response([listed, other], today, etag))
    .mockResolvedValueOnce(response([edited]))
    .mockResolvedValueOnce(response([edited, other]));
  await visit("/shows");
  await visit("/shows/tmdb-88");
  await visit("/shows");
  expect(context.shows[0].anathema).toBe(true);
  await act(() => context.reload());
  expect(fetch.mock.calls[2][1]?.headers).toBeUndefined();
});
