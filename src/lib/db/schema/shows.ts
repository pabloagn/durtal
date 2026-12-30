import {
  boolean,
  check,
  integer,
  jsonb,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { works } from "./works";
import { authors } from "./authors";
import type { Personal, ShowData } from "@/lib/shows/types";

// Replacing a provider snapshot must never replace a viewer's diary.
export const showDetails = pgTable(
  "show_details",
  {
    workId: uuid("work_id")
      .primaryKey()
      .references(() => works.id, { onDelete: "cascade" }),
    tmdbId: integer("tmdb_id").unique().notNull(),
    data: jsonb("data").$type<ShowData>().notNull(),
    personal: jsonb("personal").$type<Personal>().notNull(),
    archived: boolean("archived").notNull().default(false),
    revision: integer("revision").notNull().default(1),
  },
  (t) => [
    check(
      "show_snapshot_id",
      sql`${t.tmdbId}>0 AND (${t.data}->>'id')::int IS NOT DISTINCT FROM ${t.tmdbId}`,
    ),
    check(
      "show_watch_owner",
      sql`(${t.personal}#>>'{log,showId}') IS NOT DISTINCT FROM ${t.workId}::text`,
    ),
  ],
);
export const showPeople = pgTable("show_people", {
  tmdbId: integer("tmdb_id").primaryKey(),
  personId: uuid("person_id")
    .notNull()
    .unique()
    .references(() => authors.id, { onDelete: "cascade" }),
  profilePath: text("profile_path"),
});
