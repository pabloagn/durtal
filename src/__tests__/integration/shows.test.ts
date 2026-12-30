import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import {
  requireDisposableDatabaseUrl,
  resetDisposableDatabase,
} from "./helpers/disposable-database";
import { series } from "../shows/fixture";
import { library, saveShow } from "@/lib/shows/store";
import { backupOf, type RequestData } from "@/lib/shows/tracking";

const url = process.env.DURTAL_SHOWS_TEST_DATABASE_URL;
if (url) {
  requireDisposableDatabaseUrl(url, "sln1557_test");
  if (new URL(url).pathname !== "/sln1557_test")
    throw new Error("Wrong disposable database");
}
const client = url
  ? postgres(url, { prepare: false, max: 4, onnotice: () => {} })
  : null;
const testDb = client ? drizzle(client, { schema }) : null;
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get(_, key) {
        if (!testDb) throw new Error("Test database required");
        return Reflect.get(testDb, key);
      },
    },
  ),
}));
vi.mock("@/lib/shows/provider", () => ({
  fetchShow: vi.fn(() => {
    throw Error("No external fetches");
  }),
}));
const read = async () => (await library(88)).shows[0];
const run = async (
  action: RequestData["action"],
  revision?: number,
  data = series,
) => saveShow({ action, revision, requestId: randomUUID() }, async () => data);
const add = { type: "add", id: 88 } as const;
describe.skipIf(!url)("Television library on PostgreSQL", () => {
  beforeEach(async () => {
    await resetDisposableDatabase(url!, "sln1557_test", {
      activateKinds: true,
    });
    await run(add);
  });
  afterAll(async () => {
    await client?.end();
  });
  it("uses a single work, stable People links and a private raw snapshot", async () => {
    await run(add);
    const s = await read();
    expect(s.extra).toBeUndefined();
    expect(s.credits[0].href).toMatch(/^\/people\//);
    expect((await library()).shows).toHaveLength(1);
    expect((await library()).shows[0].episodes[0].overview).toBe("");
    expect(
      await client!`select kind,original_title from works where kind='show'`,
    ).toMatchObject([{ kind: "show", original_title: "Échantillon" }]);
    expect(
      await client!`select count(*)::int as n from editions where work_id=${s.workId}`,
    ).toMatchObject([{ n: 0 }]);
  });
  it("keeps independent collection and tag edits made while Organise is open", async () => {
    await run(
      { type: "edit", id: 88, newCollection: "Another screen", tags: ["Keep"] },
      1,
    );
    const [other] =
      await client!`insert into collections(name) values ('Another list') returning id`;
    const saved = await read();
    await run(
      {
        type: "edit",
        id: 88,
        originalCollectionIds: [],
        collectionIds: [other.id],
        originalTags: [],
        tags: ["Add"],
      },
      saved.revision,
    );
    const current = await read();
    expect(current.tags).toEqual(["Add", "Keep"]);
    expect(current.collectionIds.sort()).toEqual(
      [...saved.collectionIds, other.id].sort(),
    );
  });
  it("rolls back invalid lists and protects concurrent edits", async () => {
    await expect(
      run(
        {
          type: "edit",
          id: 88,
          notes: "unsaved",
          collectionIds: [randomUUID()],
        },
        1,
      ),
    ).rejects.toThrow();
    expect(await read()).toMatchObject({ notes: "", revision: 1 });
    const changes = await Promise.allSettled(
      ["left", "right"].map((notes) => run({ type: "edit", id: 88, notes }, 1)),
    );
    expect(changes.filter((c) => c.status === "fulfilled")).toHaveLength(1);
    expect((await read()).revision).toBe(2);
    await expect(run({ type: "archive", id: 88 }, 1)).rejects.toThrow(
      /elsewhere/,
    );
  });
  it("preserves marks, lists, review, diary, and artwork across refresh, removal and restore", async () => {
    await run(
      {
        type: "edit",
        id: 88,
        poster: "/alternate.jpg",
        backdrop: "/sky.jpg",
        notes: "Private",
        tags: ["Small", "Small"],
        newCollection: "Keep",
        favourite: true,
      },
      1,
    );
    await run(
      { type: "review", id: 88, key: "show", rating: 4.5, review: "Fine" },
      2,
    );
    await run({ type: "watch", id: 88, episodeIds: ["1"], date: null }, 3);
    await expect(
      run({ type: "refresh", id: 88 }, 4, { ...series, episodes: [] }),
    ).rejects.toThrow(/history/);
    await run({ type: "refresh", id: 88 }, 4, {
      ...series,
      title: "New title",
    });
    await expect(run({ type: "delete", id: 88 }, 5)).rejects.toThrow();
    await run({ type: "archive", id: 88 }, 5);
    expect((await read()).archived).toBe(true);
    await run(add);
    const s = await read();
    expect(s).toMatchObject({
      title: "New title",
      rating: 4.5,
      favourite: true,
      notes: "Private",
      tags: ["Small"],
      poster: "/alternate.jpg",
      backdrop: "/sky.jpg",
      archived: false,
      count: 1,
      reviews: { show: { review: "Fine" } },
    });
    expect(s.collectionIds).toHaveLength(1);
    expect(s.log.events[0].watchedOn).toBeNull();
    const backup = backupOf(s, (await library()).collections);
    await run({ type: "archive", id: 88 }, s.revision);
    await run({ type: "delete", id: 88 }, s.revision + 1);
    expect(await read()).toBeUndefined();
    expect((await client!`select * from show_people`).length).toBe(1);
    await run({ type: "import", id: 88, backup });
    const restored = await read();
    expect(restored.log.showId).toEqual(restored.workId);
    expect(restored.workId).not.toEqual(s.workId);
    expect(restored.log.events).toEqual(s.log.events);
    expect(restored.collectionIds).toEqual(s.collectionIds);
    await expect(run({ type: "import", id: 88, backup })).rejects.toThrow(
      /overwrite/,
    );
  });
});
