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
import { library, librarySummary, saveShow } from "@/lib/shows/store";
import { getShowPerson, saveShowPerson, withPeople } from "@/lib/shows/people";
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
const read = async () => (await library(88, 88)).shows[0];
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
  it("reuses only unchanged summaries and sees edits made outside Shows", async () => {
    const first = await librarySummary();
    const second = await librarySummary();
    expect(second.etag).toEqual(first.etag);
    expect(second.library).toEqual(await library());
    expect(second.library.shows[0].credits).toBe(first.library.shows[0].credits);
    const work = first.library.shows[0].workId;
    const [list] = await client!`insert into collections(name) values ('New') returning id`;
    await client!`insert into collection_works(collection_id, work_id) values (${list.id}, ${work})`;
    const listed = await librarySummary();
    expect(listed.etag).not.toEqual(second.etag);
    expect(listed.library.shows[0].collectionIds).toEqual([list.id]);
    await client!`update collections set name='Renamed' where id=${list.id}`;
    const renamed = await librarySummary();
    expect(renamed.etag).not.toEqual(listed.etag);
    expect(renamed.library.collections).toContainEqual({ id: list.id, name: "Renamed" });
    await client!`update works set rating=3.5 where id=${work}`;
    const rated = await librarySummary();
    expect(rated.etag).not.toEqual(renamed.etag);
    expect(rated.library.shows[0].log.showRating).toBe(3.5);
    await run({ type: "edit", id: 88, tags: ["Comedy"] }, 1);
    const edited = await librarySummary();
    expect(edited.etag).not.toEqual(rated.etag);
    await client!`update keywords set name='Drama' where name='Comedy'`;
    const tagged = await librarySummary();
    expect(tagged.etag).not.toEqual(edited.etag);
    expect(tagged.library.shows[0].tags).toEqual(["Drama"]);
    expect(tagged.library).toEqual(await library());
    const nextDay = await librarySummary("2099-06-01");
    expect(nextDay.etag).not.toEqual(tagged.etag);
    expect(nextDay.library.today).toBe("2099-06-01");
    expect(JSON.stringify(nextDay.library)).not.toContain("only on server");
    await client!`delete from works where id=${work}`;
    expect((await librarySummary("2099-06-01")).library.shows).toHaveLength(0);
  });
  it("keeps compact list fields identical to the complete read across provider updates", async () => {
    const extra = {
      credits: [series.credits[0], { id: 77, name: "Guest", job: "Actor", character: "Visitor", photo: "/guest.jpg" }],
      related: Array.from({ length: 15 }, (_, i) => ({ id: i + 1, title: String(i), year: null, poster: null })),
      providers: {
        GB: { stream: ["Example"], rent: ["Rental"], buy: [], link: "https://example.org/gb" },
        NL: { stream: [], rent: [], buy: ["Store"], link: "https://example.org/nl" },
      },
    };
    await librarySummary();
    await run({ type: "refresh", id: 88 }, 1, { ...series, ...extra });
    const summary = (await librarySummary()).library;
    expect(summary).toEqual(await library());
    expect(summary.shows[0].streaming).toEqual({ GB: ["Example"] });
    expect(summary.shows[0].related).toHaveLength(12);
    expect(summary.shows[0].next?.still).toBe("/still.jpg");
    expect((await read()).providers).toEqual(extra.providers);
    expect((await read()).related).toHaveLength(15);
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
  it("keeps the same portrait, cover and framing across People, credits, lookup and refresh", async () => {
    const credit = series.credits[0];
    const { id } = (await getShowPerson(credit.id))!;
    await client!`insert into media(author_id,type,s3_key,crop_x,contrast,is_active)
      values (${id},'poster','old.webp',40,99,false),(${id},'poster','face.webp',20,105,true),
      (${id},'background','scene.webp',82,95,true)`;
    const expected = {
      portrait: "/api/s3/read?key=face.webp&w=400",
      portraitCrop: { x: 20, contrast: 105 },
    };
    expect(await getShowPerson(credit.id)).toMatchObject({
      ...expected, background: "/api/s3/read?key=scene.webp",
      backgroundCrop: { x: 82, contrast: 95 },
    });
    const lookup = [{ id: credit.id, title: "Provider name" }, { id: 1000, title: "Unlinked" }];
    expect(await withPeople(lookup)).toMatchObject([expected, lookup[1]]);
    expect(lookup[0]).not.toHaveProperty("portrait");
    const s = await read();
    expect(s.credits[0]).toMatchObject(expected);
    await run({ type: "refresh", id: 88 }, s.revision);
    expect((await read()).credits[0]).toMatchObject(expected);
    expect((await library()).shows[0].credits[0]).not.toHaveProperty("portrait");
    const [{ data }] = await client!`select data from show_details where tmdb_id = 88`;
    expect(data.credits[0]).not.toHaveProperty("portrait");
    await client!`update media set is_active=(s3_key='old.webp') where author_id=${id} and type='poster'`;
    expect((await read()).credits[0].portrait).toContain("old.webp");
  });
  it("saves a lookup-only person once without creating a book or attaching unrelated credits", async () => {
    const actor = { ...series.credits[0], id: 981 };
    const first = await saveShowPerson({
      ...actor, birthday: "1985-04-16", aliases: ["N. Example"],
      biography: "<p>Curated</p><script>never()</script>",
    });
    expect((await saveShowPerson({ ...actor, name: "Other name" })).id).toBe(first.id);
    expect((await getShowPerson(actor.id))?.name).toBe(actor.name);
    expect(await client!`select birth_year,zodiac_sign,bio from authors where id=${first.id}`)
      .toMatchObject([{ birth_year: 1985, zodiac_sign: "aries", bio: "<p>Curated</p>" }]);
    expect(await client!`select name from person_aliases where person_id=${first.id}`)
      .toMatchObject([{ name: "N. Example" }]);
    expect(await client!`select id from activity_events where entity_id=${first.id}`).toHaveLength(1);
    expect(await client!`select kind from person_domains where person_id=${first.id}`).toMatchObject([{ kind: "show" }]);
    expect(await client!`select * from work_credits where person_id=${first.id}`).toHaveLength(0);
    expect(await client!`select * from catalogue_identifiers where person_id=${first.id} and provider='tmdb'`).toHaveLength(1);
    expect((await read()).credits).toHaveLength(1);
    const s = await read();
    await run({ type: "refresh", id: 88 }, s.revision, { ...series, credits: [...series.credits, actor] });
    expect((await read()).credits[1].href).toBe(first.href);
    expect((await getShowPerson(series.credits[0].id))?.id).not.toBe(first.id);
  });
  it("projects ranking fields from earlier snapshots without sending the private provider payload", async () => {
    const data = {
      ...series,
      id: 89,
      score: 8.514,
      extra: {
        details: {
          vote_count: 801,
          popularity: 44.18,
          first_air_date: "2005-03-02",
          original_language: "it",
          type: "Scripted",
          tagline: "  Here we go.  ",
          production_companies: [{ name: "A & B" }, { name: "A & B" }, { name: " " }],
          secret: "private provider data",
        },
      },
    };
    await run({ type: "add", id: 89 }, undefined, data);
    for (const detail of [undefined, 89]) {
      const saved = (await library(detail, 89)).shows[0];
      expect(saved).toMatchObject({
        votes: 801,
        score: 8.514,
        popularity: 44.18,
        firstAir: "2005-03-02",
        originalLanguage: "it",
        seriesType: "Scripted",
        tagline: "Here we go.",
        productionCompanies: ["A & B"],
      });
      expect(saved.extra).toBeUndefined();
      expect(JSON.stringify(saved)).not.toContain("private provider data");
    }
    const first = (await library(89, 89)).shows[0];
    await run({ type: "refresh", id: 89 }, first.revision, {
      ...data,
      votes: 803,
      popularity: 66,
    });
    expect((await library(89, 89)).shows[0]).toMatchObject({
      votes: 803,
      popularity: 66,
    });
  });
  it("saves and watches in one operation, without creating entries for unaired shows", async () => {
    const action = { type: "watchAll", id: 89 } as const;
    const data = { ...series, id: 89, title: "Another show", ended: false };
    await expect(
      run(action, undefined, { ...data, episodes: [] }),
    ).rejects.toThrow(/aired/);
    expect((await library(89, 89)).shows).toHaveLength(0);
    const requestId = randomUUID();
    await saveShow({ action, requestId }, async () => data);
    const [saved] = (await library(89, 89)).shows;
    expect(saved).toMatchObject({
      archived: false,
      revision: 1,
      count: 2,
      statusLabel: "caught-up",
      log: { shelf: "watching" },
    });
    expect(saved.log.events).toEqual(
      data.episodes.map((e) => ({
        episodeId: e.id,
        id: requestId + "-" + e.id,
        watchedOn: null,
      })),
    );
    expect(saved.credits[0].href).toBe((await read()).credits[0].href);
    await run(action, saved.revision);
    expect((await library(89, 89)).shows[0].revision).toBe(saved.revision);
    await run(
      {
        type: "undo",
        id: 89,
        eventIds: saved.log.events.map((e) => e.id),
        quick: { requestId, revision: saved.revision },
      },
      saved.revision,
    );
    expect((await library(89, 89)).shows[0]).toMatchObject({
      workId: saved.workId,
      count: 0,
      statusLabel: "watching",
    });
  });
  it("watches a planned series and restores the same archived work without losing personal history", async () => {
    const all = { type: "watchAll", id: 88 } as const;
    const planned = await read();
    expect(planned.statusLabel).toBe("planned");
    await run(all, planned.revision);
    const watched = await read();
    expect(watched).toMatchObject({
      count: 2,
      statusLabel: "finished",
      log: { shelf: "watching" },
    });
    await run(
      { type: "undo", id: 88, eventIds: [watched.log.events[1].id] },
      watched.revision,
    );
    await run(
      {
        type: "edit",
        id: 88,
        tags: ["Keep"],
        favourite: true,
        newCollection: "My list",
      },
      (await read()).revision,
    );
    await run({ type: "archive", id: 88 }, (await read()).revision);
    const removed = await read();
    await expect(run(all, watched.revision)).rejects.toThrow(/elsewhere/);
    expect((await read()).archived).toBe(true);
    const requestId = randomUUID();
    const receipt = await saveShow({ action: all, requestId, revision: removed.revision });
    const restored = await read();
    expect(receipt).toEqual({
      id: restored.id, workId: restored.workId, revision: restored.revision,
      updatedAt: restored.updatedAt, archived: false, title: restored.title,
      log: restored.log, cycleEventIds: restored.cycleEventIds,
      next: restored.next, upcoming: restored.upcoming, statusLabel: restored.statusLabel,
      count: restored.count, aired: restored.aired, today: expect.any(String),
    });
    expect(await run(all, restored.revision)).toEqual(receipt);
    expect(restored).toMatchObject({
      workId: planned.workId,
      archived: false,
      tags: ["Keep"],
      favourite: true,
      collectionIds: removed.collectionIds,
      statusLabel: "finished",
      count: 2,
    });
    expect(restored.log.events).toHaveLength(2);
    expect(restored.log.events[0]).toEqual(watched.log.events[0]);
    expect((await library()).shows).toHaveLength(1);
    expect(restored).not.toHaveProperty("quickUndo");
    await run(
      {
        type: "undo",
        id: 88,
        eventIds: [restored.log.events[1].id],
        quick: { requestId, revision: restored.revision },
      },
      restored.revision,
    );
    expect(await read()).toMatchObject({
      workId: removed.workId,
      archived: true,
      favourite: true,
      collectionIds: removed.collectionIds,
      log: removed.log,
    });
  });
  it("restores the planned shelf only for a complete quick batch without intervening edits", async () => {
    const action = { type: "watchAll", id: 88 } as const;
    const requestId = randomUUID();
    await saveShow({ action, requestId, revision: 1 });
    const watched = await read();
    const undo = {
      type: "undo",
      id: 88,
      eventIds: watched.log.events.map((e) => e.id),
      quick: { requestId, revision: 2 },
    } satisfies RequestData["action"];
    await expect(
      run({ ...undo, eventIds: undo.eventIds.slice(1) }, 2),
    ).rejects.toThrow(/reload/i);
    await run(undo, 2);
    expect(await read()).toMatchObject({
      archived: false,
      statusLabel: "planned",
      count: 0,
    });
    const second = randomUUID();
    await saveShow({ action, requestId: second, revision: 3 });
    await run({ type: "shelf", id: 88, shelf: "paused" }, 4);
    const latest = await read();
    await expect(
      run(
        {
          ...undo,
          quick: { requestId: second, revision: 4 },
          eventIds: latest.log.events.map((e) => e.id),
        },
        latest.revision,
      ),
    ).rejects.toThrow(/elsewhere/);
    expect(await read()).toMatchObject({
      statusLabel: "paused",
      count: 2,
      revision: 5,
    });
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
