import { requireDisposableDatabaseUrl, resetDisposableDatabase } from "./helpers/disposable-database";
import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, sql, type SQL } from "drizzle-orm";
import * as schema from "@/lib/db/schema";

// Explicit opt-in only: never load DATABASE_URL or any live environment files.
const url = process.env.DURTAL_SERIES_TEST_DATABASE_URL;
if (url) requireDisposableDatabaseUrl(url, "sln331_test");
if (url) {
  const parsed = new URL(url);
  if (
    !["localhost", "127.0.0.1"].includes(parsed.hostname) ||
    parsed.pathname !== "/sln331_test"
  )
    throw new Error("Series tests require disposable local sln331_test");
}
const client = url ? postgres(url, { prepare: false, max: 4, onnotice: () => {} }) : null;
const testDb = client ? drizzle(client, { schema }) : null;
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get: (_, key) => {
        if (!testDb) throw new Error("Local DB required");
        return Reflect.get(testDb, key);
      },
    },
  ),
}));
vi.mock("@/lib/cache", () => ({
  invalidate: vi.fn(),
  cached: (fn: () => unknown) => fn,
  CACHE_TAGS: new Proxy({}, { get: (_, prop) => String(prop) }),
}));
vi.mock("@/lib/activity/record", () => ({ recordActivity: vi.fn() }));
import {
  createWork,
  updateWork,
  getWorks,
  getWorkCount,
} from "@/lib/actions/works";
import { fastTrackBook } from "@/lib/actions/fast-track";
import { recordActivity } from "@/lib/activity/record";
import {
  createSeries,
  updateSeries,
  deleteSeries,
  addWorksToSeries,
  removeWorkFromSeries,
  setSeriesPosition,
  getSeriesDetail,
  getOtherWorksInSeries,
  getSeriesList,
  getSeriesSuggestions,
  hasSeries,
  searchWorksForSeries,
} from "@/lib/actions/series";

describe.skipIf(!url)("series with PostgreSQL", () => {
  const db = testDb!;
  beforeAll(async () => {
    await resetDisposableDatabase(url!, "sln331_test");
  });
  afterAll(async () => {
    await client?.end();
  });
  beforeEach(async () => {
    await resetDisposableDatabase(url!, "sln331_test");
    vi.clearAllMocks();
  }, 30000);
  async function book(
    title: string,
    extra: Partial<typeof schema.works.$inferInsert> = {},
    author = "Author",
  ) {
    const [work] = await db
      .insert(schema.works)
      .values({ title, ...extra })
      .returning();
    const [a] = await db
      .insert(schema.authors)
      .values({ name: author })
      .onConflictDoNothing()
      .returning();
    const authorId =
      a?.id ??
      (
        await db
          .select()
          .from(schema.authors)
          .where(eq(schema.authors.name, author))
      )[0].id;
    await db.insert(schema.workAuthors).values({ workId: work.id, authorId });
    return work;
  }
  async function make(title: string) {
    const r = await createSeries({ title });
    if (!r.ok) throw new Error(r.error);
    return r.value;
  }
  const read = async (id: string) =>
    (await db.select().from(schema.works).where(eq(schema.works.id, id)))[0];

  it("says whether there is any series, as the empty page needs", async () => {
    expect(await hasSeries()).toBe(false);
    await make("The Rougon-Macquart");
    expect(await hasSeries()).toBe(true);
  });

  it("creates, edits and deletes a series; books stay and lose only series and position", async () => {
    const s = await make("  In Search of Lost Time ");
    expect(s).toMatchObject({
      title: "In Search of Lost Time",
      slug: "in-search-of-lost-time",
      isComplete: false,
    });
    const twin = await make("In Search of Lost Time");
    expect(twin.slug).toBe("in-search-of-lost-time-2");
    expect(await createSeries({ title: " " })).toMatchObject({ ok: false });
    const edited = await updateSeries(s.id, {
      title: "À la recherche",
      originalTitle: "",
      totalVolumes: 7,
      isComplete: true,
      description: "Proust",
    });
    expect(edited).toMatchObject({
      ok: true,
      value: {
        title: "À la recherche",
        originalTitle: null,
        totalVolumes: 7,
        isComplete: true,
        slug: "in-search-of-lost-time",
      },
    });
    const w = await book("Swann's Way", { rating: 5 });
    await addWorksToSeries(s.id, [w.id]);
    await deleteSeries(s.id);
    expect(await getSeriesDetail(s.id)).toBeUndefined();
    expect(await read(w.id)).toMatchObject({
      seriesId: null,
      seriesPosition: null,
      rating: 5,
      title: "Swann's Way",
    });
    expect(recordActivity).toHaveBeenCalledWith(
      "work",
      w.id,
      "work.series_changed",
      { oldValue: s.id, newValue: null },
    );
  });

  it("adds books after the highest position, moves books from another series, and ignores members", async () => {
    const s = await make("My Struggle");
    const other = await make("Other");
    const a = await book("A Death in the Family", {
      seriesId: s.id,
      seriesPosition: "1",
    });
    const b = await book("A Man in Love", {
      seriesId: s.id,
      seriesPosition: "2.5",
    });
    const c = await book("Boyhood Island", {
      seriesId: other.id,
      seriesPosition: "9",
    });
    const d = await book("Dancing in the Dark");
    // Named but not linked, with its own number (an imported e-book's index)
    const e = await book("Some Rain Must Fall", { seriesName: "My Struggle", seriesPosition: "8" });
    expect(await addWorksToSeries(s.id, [d.id, c.id, a.id, d.id, e.id])).toEqual({
      added: 3,
    });
    expect((await read(d.id)).seriesPosition).toBe("3");
    expect(await read(c.id)).toMatchObject({
      seriesId: s.id,
      seriesPosition: "4",
    });
    // Nothing rewrites a number a book already carries (SLN-912)
    expect(await read(e.id)).toMatchObject({ seriesId: s.id, seriesPosition: "8" });
    expect((await read(b.id)).seriesPosition).toBe("2.5");
    await expect(
      addWorksToSeries("00000000-0000-4000-8000-000000000000", [d.id]),
    ).rejects.toThrow();
    expect(await removeWorkFromSeries(s.id, c.id)).toEqual({ removed: 1 });
    expect(await read(c.id)).toMatchObject({
      seriesId: null,
      seriesPosition: null,
    });
    expect(await removeWorkFromSeries(s.id, c.id)).toEqual({ removed: 0 });
  });

  it("orders books by number then title, and only typed numbers change it (SLN-912)", async () => {
    const s = await make("Numbers");
    const ten = await book("Ten", { seriesId: s.id, seriesPosition: "10" });
    const two = await book("Two", { seriesId: s.id, seriesPosition: "2" });
    const half = await book("Two and a half", {
      seriesId: s.id,
      seriesPosition: "2.5",
    });
    const none = await book("Unplaced", { seriesId: s.id });
    await book("Also two", { seriesId: s.id, seriesPosition: "2" });
    const order = async () =>
      (await getSeriesDetail(s.id))!.works.map((w) => w.title);
    // Equal numbers by title, no number last
    expect(await order()).toEqual(["Also two", "Two", "Two and a half", "Ten", "Unplaced"]);
    expect(await setSeriesPosition(s.id, ten.id, "abc")).toMatchObject({
      ok: false,
    });
    expect(await setSeriesPosition(s.id, ten.id, " 1 ")).toEqual({
      ok: true,
      value: "1",
    });
    expect(await order()).toEqual(["Ten", "Also two", "Two", "Two and a half", "Unplaced"]);
    // Setting one number leaves every other as typed
    expect((await read(two.id)).seriesPosition).toBe("2");
    expect((await read(half.id)).seriesPosition).toBe("2.5");
    expect((await read(none.id)).seriesPosition).toBeNull();
  });

  it("suggests books whose titles match series parts, ignoring accents, flags other series", async () => {
    const pair = await make("Blood Meridian and The Road");
    const trilogy = await make("Trilogy: Molloy, Malone Dies, The Unnamable");
    const rulfo = await make("Pedro Páramo and The Plain in Flames");
    const elsewhere = await make("Elsewhere");
    const meridian = await book("Blood Meridian");
    await book("The Road", { seriesId: pair.id });
    await book("Molloy");
    await book("Malone Dies", { seriesId: elsewhere.id });
    await book("Pedro Paramo");
    await book("Unrelated");
    const all = await getSeriesSuggestions();
    expect(
      all.map((x) => [x.seriesTitle, x.workTitle, x.currentSeriesTitle]),
    ).toEqual([
      ["Blood Meridian and The Road", "Blood Meridian", null],
      ["Pedro Páramo and The Plain in Flames", "Pedro Paramo", null],
      // In the order the series title names them, not alphabetical
      ["Trilogy: Molloy, Malone Dies, The Unnamable", "Molloy", null],
      [
        "Trilogy: Molloy, Malone Dies, The Unnamable",
        "Malone Dies",
        "Elsewhere",
      ],
    ]);
    const one = await getSeriesSuggestions(pair.id);
    expect(one.map((x) => x.workId)).toEqual([meridian.id]);
    expect((await getSeriesSuggestions(rulfo.id))[0].authors).toBe("Author");
    expect(await getSeriesSuggestions(trilogy.id)).toHaveLength(2);
  });

  it("keeps the suggestion query's estimate under jit_above_cost for a library of 85 series and 700 books (SLN-487)", async () => {
    await db.execute(
      sql`insert into series(title, slug) select 'Saga ' || i || ': Tome ' || i || 'a, Tome ' || i || 'b, and Tome ' || i || 'c', 'saga-' || i from generate_series(1, 85) i`,
    );
    await db.execute(
      sql`insert into works(title, slug) select 'Tome ' || i || x, 'tome-' || i || x from generate_series(1, 85) i, unnest(array['a', 'b', 'c']) x`,
    );
    await db.execute(sql`insert into works(title, slug) select 'Other book ' || i, 'tome-other-' || i from generate_series(1, 445) i`);
    // One author a book, as in a real library, then fresh statistics
    await db.execute(sql`insert into authors(name, slug) select 'Writer ' || i, 'writer-' || i from generate_series(1, 85) i`);
    await db.execute(
      sql`insert into work_authors(work_id, author_id) select w.id, a.id from works w join authors a on a.slug = 'writer-' || (substring(w.slug from '[0-9]+')::int % 85 + 1) where w.slug like 'tome-%'`,
    );
    for (const table of ["series", "works", "authors", "work_authors"]) await db.execute(sql.raw(`analyze ${table}`));
    const execute = vi.spyOn(db, "execute");
    expect(await getSeriesSuggestions()).toHaveLength(255);
    const query = execute.mock.calls[0][0] as SQL;
    execute.mockRestore();
    const plan = (await db.execute(sql`explain (format json) ${query}`)) as unknown as { "QUERY PLAN": { Plan: { "Total Cost": number } }[] }[];
    const [limit] = (await db.execute(sql`select current_setting('jit_above_cost')::float as cost`)) as unknown as { cost: number }[];
    // regexp_split_to_table was estimated at 1,000 parts a title: on a preview a cost of 472,000 and JIT on every request
    expect(plan[0]["QUERY PLAN"][0].Plan["Total Cost"]).toBeLessThan(limit.cost);
  });

  it("lists series with counts and covers, and finds books for the picker", async () => {
    const s = await make("The Alexandria Quartet");
    await make("Empty");
    const justine = await book(
      "Justine",
      { seriesId: s.id, seriesPosition: "1" },
      "Lawrence Durrell",
    );
    await db
      .insert(schema.media)
      .values({ workId: justine.id, type: "poster", s3Key: "justine.webp" });
    const { rows, total } = await getSeriesList({ sort: "books" });
    expect(total).toBe(2);
    expect(rows[0]).toMatchObject({
      title: "The Alexandria Quartet",
      bookCount: 1,
      ownedCount: 0,
      covers: ["justine.webp"],
    });
    expect(
      (await getSeriesList({ search: "alexandra quartet" })).rows.map(
        (r) => r.title,
      ),
    ).toEqual(["The Alexandria Quartet"]);
    expect((await searchWorksForSeries("durrell justine")).map((w) => w.id)).toEqual([justine.id]);
    const found = await searchWorksForSeries("durrell");
    expect(found.map((w) => [w.title, w.seriesTitle, w.cover])).toEqual([
      ["Justine", "The Alexandria Quartet", "justine.webp"],
    ]);
  });
  it("names a series' authors from its books: writers and co-authors once each, most volumes first, never a translator (SLN-636)", async () => {
    const s = await make("My Struggle");
    const quartet = await make("The Alexandria Quartet");
    const empty = await make("Empty");
    const [karl, linda, bartlett, durrell] = await db
      .insert(schema.authors)
      .values([
        { name: "Karl Ove Knausgård", slug: "karl-ove-knausgard" },
        { name: "Linda Boström Knausgård", slug: "linda-bostrom-knausgard" },
        { name: "Don Bartlett", slug: "don-bartlett" },
        { name: "Lawrence Durrell" },
      ])
      .returning();
    async function volume(title: string, seriesId: string | null, ...credits: [string, string][]) {
      const [work] = await db.insert(schema.works).values({ title, seriesId }).returning();
      if (credits.length)
        await db.insert(schema.workAuthors).values(
          credits.map(([authorId, role], i) => ({ workId: work.id, authorId, role, sortOrder: i })),
        );
      return work;
    }
    const one = await volume("A Death in the Family", s.id, [karl.id, "author"]);
    await volume("A Man in Love", s.id, [karl.id, "author"]);
    // A co-author on one volume
    const three = await volume("Boyhood Island", s.id, [karl.id, "author"], [linda.id, "co_author"]);
    await volume("Justine", quartet.id, [durrell.id, "author"]);
    // A book outside the series, and a translator on a volume's edition
    await volume("Some Rain Must Fall", null, [karl.id, "author"]);
    const [edition] = await db.insert(schema.editions).values({ workId: one.id, title: "A Death in the Family" }).returning();
    await db.insert(schema.editionContributors).values({ editionId: edition.id, authorId: bartlett.id, role: "translator" });

    const detail = (await getSeriesDetail(s.id))!;
    expect(detail.authors.map((a) => [a.name, a.slug, a.books])).toEqual([
      ["Karl Ove Knausgård", "karl-ove-knausgard", 3],
      ["Linda Boström Knausgård", "linda-bostrom-knausgard", 1],
    ]);
    // A person with no address yet is still named
    expect((await getSeriesDetail(quartet.id))!.authors).toMatchObject([{ name: "Lawrence Durrell", slug: null }]);
    expect((await getSeriesDetail(empty.id))!.authors).toEqual([]);

    const { rows } = await getSeriesList({ sort: "title" });
    expect(rows.map((r) => [r.title, r.authors])).toEqual([
      ["Empty", []],
      ["My Struggle", ["Karl Ove Knausgård", "Linda Boström Knausgård"]],
      ["The Alexandria Quartet", ["Lawrence Durrell"]],
    ]);

    // Removing a volume updates the authors: none is stored on the series
    await removeWorkFromSeries(s.id, three.id);
    expect((await getSeriesDetail(s.id))!.authors.map((a) => a.name)).toEqual(["Karl Ove Knausgård"]);

    // Equal volumes keep the books' credit order, not the alphabet
    const pair = await make("Capitalism and Schizophrenia");
    const [deleuze, guattari] = await db
      .insert(schema.authors)
      .values([{ name: "Gilles Deleuze" }, { name: "Félix Guattari" }])
      .returning();
    await volume("Anti-Oedipus", pair.id, [deleuze.id, "author"], [guattari.id, "co_author"]);
    await volume("A Thousand Plateaus", pair.id, [deleuze.id, "author"], [guattari.id, "co_author"]);
    expect((await getSeriesDetail(pair.id))!.authors.map((a) => a.name)).toEqual(["Gilles Deleuze", "Félix Guattari"]);
  });
  it("counts owned volumes, accessioned with a copy, the same in the list and the detail (SLN-635, SLN-886)", async () => {
    const s = await make("My Struggle");
    const [home] = await db
      .insert(schema.locations)
      .values({ name: "Home", type: "physical" })
      .returning();
    const statuses = ["accessioned", "accessioned", "accessioned", "accessioned", "accessioned", "on_order"] as const;
    const volumes = [];
    for (const [i, status] of statuses.entries())
      volumes.push(
        await book(
          `Volume ${i + 1}`,
          { seriesId: s.id, seriesPosition: String(i + 1), catalogueStatus: status },
          "Karl Ove Knausgård",
        ),
      );
    // Volume 1 is accessioned with no copy yet; volume 2 has two copies in
    // two editions; the on-order volume 6 already has a copy in its second edition
    const editions = await db
      .insert(schema.editions)
      .values([
        { workId: volumes[1].id, title: "Volume 2" },
        { workId: volumes[1].id, title: "Volume 2, paperback" },
        { workId: volumes[5].id, title: "Volume 6" },
        { workId: volumes[5].id, title: "Volume 6, proof" },
      ])
      .returning();
    await db.insert(schema.instances).values([
      { editionId: editions[0].id, locationId: home.id },
      { editionId: editions[1].id, locationId: home.id },
      { editionId: editions[3].id, locationId: home.id },
    ]);

    const [row] = (await getSeriesList()).rows;
    // Only volume 2 is owned: volume 1 has no copy, and volume 6 is on order
    // however many copies it has
    expect(row).toMatchObject({ title: "My Struggle", bookCount: 6, ownedCount: 1 });
    const detail = await getSeriesDetail(s.id);
    expect(detail!.works.map((w) => w.catalogueStatus)).toEqual([...statuses]);
    expect(detail!.works.map((w) => w.owned)).toEqual([false, true, false, false, false, false]);
  });
  it("creates a real series through normal book creation and reuses an exact normalized title", async () => {
    const [author] = await db
      .insert(schema.authors)
      .values({ name: "Series Author" })
      .returning();
    const one = await createWork({
      title: "Volume One",
      authorIds: [{ authorId: author.id }],
      seriesName: "  On the Calculation   of Volume ",
      seriesPosition: "1",
    });
    const two = await createWork({
      title: "Volume Two",
      authorIds: [{ authorId: author.id }],
      seriesName: "on the calculation of volume",
      seriesPosition: "2",
    });
    expect(one.seriesId).toBeTruthy();
    expect(two.seriesId).toBe(one.seriesId);
    expect(one.seriesName).toBeNull();
    expect(
      (await getWorks({ search: "calculation of volume" }))
        .map((w) => w.id)
        .sort(),
    ).toEqual([one.id, two.id].sort());
    expect(await getWorkCount("calculation of volume")).toBe(2);
    const detail = await getSeriesDetail(one.seriesId!);
    expect(detail?.works.map((w) => w.seriesPosition)).toEqual(["1", "2"]);
  });
  it("edits, changes and clears series without stale legacy names returning", async () => {
    const w = await book("Editable", {
      seriesName: "Legacy",
      seriesPosition: "2",
    });
    await updateWork(w.id, {
      seriesName: "New Series",
      seriesId: null,
      seriesPosition: "2",
    });
    const saved = await db.query.works.findFirst({
      where: eq(schema.works.id, w.id),
    });
    expect(saved?.seriesId).toBeTruthy();
    expect(saved?.seriesName).toBeNull();
    await updateWork(w.id, { rating: 4 });
    expect(
      (await db.query.works.findFirst({ where: eq(schema.works.id, w.id) }))
        ?.seriesId,
    ).toBe(saved?.seriesId);
    await updateWork(w.id, { seriesId: null });
    expect(
      await db.query.works.findFirst({ where: eq(schema.works.id, w.id) }),
    ).toMatchObject({
      seriesId: null,
      seriesName: null,
      seriesPosition: null,
      rating: 4,
    });
  });
  it("serializes concurrent series creation and orders sibling works numerically", async () => {
    const books = await Promise.all(
      ["10", "2.5", "2", "1"].map((n) => book(`Volume ${n}`)),
    );
    await Promise.all(
      books.map((b, i) =>
        updateWork(b.id, {
          seriesName: "Concurrent Series",
          seriesPosition: ["10", "2.5", "2", "1"][i],
        }),
      ),
    );
    const all = await db.select().from(schema.series);
    expect(all).toHaveLength(1);
    const siblings = await getOtherWorksInSeries(all[0].id, books[2].id);
    expect(siblings.map((w) => w.seriesPosition)).toEqual(["1", "2.5", "10"]);
  });
  it("shows a book's 12 nearest volumes in reading order, not the whole series (SLN-1163)", async () => {
    const [long] = await db.insert(schema.series).values({ title: "Long Series", slug: "long-series" }).returning();
    const books: { id: string }[] = [];
    for (let n = 1; n <= 20; n++)
      books.push(await book(`Long Volume ${n}`, { seriesId: long.id, seriesPosition: String(n) }));
    const positions = async (n: number) =>
      (await getOtherWorksInSeries(long.id, books[n - 1].id)).map((w) => Number(w.seriesPosition));
    // Near the start, the volumes after it fill the shelf
    expect(await positions(3)).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    // In the middle, as many before as after, the earlier one first on a tie
    expect(await positions(10)).toEqual([4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16]);
    // At the end, the volumes before it
    expect(await positions(20)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(await getOtherWorksInSeries(long.id, books[9].id, 2)).toHaveLength(2);
    // A position that is no number ("1-2", as imports and the seed may write) sorts last and breaks nothing
    const odd = await book("Long Volume 1-2", { seriesId: long.id, seriesPosition: "1-2" });
    expect(await positions(3)).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect((await getOtherWorksInSeries(long.id, odd.id)).map((w) => w.seriesPosition)).toEqual(
      ["9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20"],
    );
  });
  it("rejects invalid positions before creating any series", async () => {
    const w = await book("Bad input");
    await expect(
      updateWork(w.id, { seriesName: "Must not exist", seriesPosition: "two" }),
    ).rejects.toThrow();
    expect(await db.select().from(schema.series)).toHaveLength(0);
  });
  it("rolls back a newly created series when Fast Track cannot save the book", async () => {
    const result = await fastTrackBook({
      authorName: "An Author",
      work: {
        title: "Atomic",
        seriesName: "Not committed",
        seriesPosition: "1",
        recommenderIds: ["10000000-0000-4000-8000-000000000001"],
      },
      edition: {},
    });
    expect(result.ok).toBe(false);
    expect(await db.select().from(schema.series)).toHaveLength(0);
  });
  it("Fast Track creates the normalized series and retains its position", async () => {
    const result = await fastTrackBook({
      authorName: "An Author",
      work: {
        title: "Fast Volume",
        seriesName: "Fast Series",
        seriesPosition: "3",
      },
      edition: {},
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const w = await db.query.works.findFirst({
      where: eq(schema.works.id, result.workId),
    });
    expect(w?.seriesId).toBeTruthy();
    expect(w?.seriesName).toBeNull();
    expect(w?.seriesPosition).toBe("3");
  });

  it("shows a book's first edition cover on its row, card and Add books result (SLN-914)", async () => {
    const s = await make("Cover Cycle");
    const covered = await book("Edition Covered", { seriesId: s.id, seriesPosition: "1" });
    await book("Edition Bare", { seriesId: s.id, seriesPosition: "2" });
    // The first edition has no cover; the second does
    await db.insert(schema.editions).values({ workId: covered.id, title: "Edition Covered", createdAt: new Date("2020-01-01") });
    await db.insert(schema.editions).values({ workId: covered.id, title: "Edition Covered", coverS3Key: "covers/second.jpg", createdAt: new Date("2021-01-01") });

    const detail = (await getSeriesDetail(s.id))!;
    expect(detail.works.map((w) => [w.title, w.editions[0]?.coverS3Key ?? null])).toEqual([
      ["Edition Covered", "covers/second.jpg"],
      ["Edition Bare", null],
    ]);
    expect((await getSeriesList({ search: "cover cycle" })).rows[0].covers).toEqual(["covers/second.jpg"]);
    const found = await searchWorksForSeries("edition");
    expect(Object.fromEntries(found.map((w) => [w.title, w.cover]))).toEqual({
      "Edition Covered": "covers/second.jpg",
      "Edition Bare": null,
    });
  });
});
