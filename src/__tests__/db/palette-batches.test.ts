import { expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { quickSearch } from "@/lib/actions/quick-search";

const batches = vi.hoisted(() => [] as SQL[][]);
vi.mock("@/lib/db", () => ({
  db: {
    execute: (query: SQL) => query,
    async batch(queries: SQL[]) {
      batches.push(queries);
      return queries.map(() => ({ rows: [] }));
    },
  },
}));

it("runs the catalogue and people searches in separate, compilation-free batches", async () => {
  const dialect = new PgDialect();
  const result = await quickSearch("refn");
  expect(result.works).toEqual([]);
  expect(result.people).toEqual([]);
  const calls = batches.map((batch) => batch.map((query) => dialect.sqlToQuery(query).sql));
  expect(calls).toHaveLength(2);
  for (const batch of calls) expect(batch[0]).toBe("set local jit = off");
  const work = calls.find((batch) => batch.some((q) => q.includes("from works w")));
  const people = calls.find((batch) => batch.some((q) => q.includes("from authors a")));
  expect(work).toBeDefined();
  expect(people).toBeDefined();
  expect(work).not.toBe(people);
});
