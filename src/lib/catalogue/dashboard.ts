import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { resultRows } from "@/lib/harmonization/store";
import { appTimeZone, todayLocal } from "@/lib/utils/date";
import { DOMAIN_ORDER, WORK_DOMAINS } from "./domains";
import type { WorkKind } from "./kinds";

// The catalogue counts works, once each, including items saved for later.
// Archived shows retain diary entries, but disappear from every shared shelf.
const visible = sql`(w.kind <> 'show' or exists (
  select 1 from show_details tv where tv.work_id = w.id and not tv.archived
))`;

interface IndexRow {
  kind: WorkKind;
  records: number;
  creators: number;
}

export async function dashboardIndex() {
  const roles = DOMAIN_ORDER.filter((kind) => kind !== "book")
    .map((kind) => sql`${kind + "." + WORK_DOMAINS[kind].creatorRoles[0]}`);
  const authors = WORK_DOMAINS.book.creatorRoles.map((role) => sql`${role}`);
  return resultRows<IndexRow>(await db.execute(sql`
    with catalogue as (select w.id, w.kind from works w where ${visible}),
    creators as (
      select c.kind, count(distinct wc.person_id)::int as people
      from catalogue c join work_credits wc on wc.work_id = c.id
      where c.kind <> 'book' and wc.role_id in (${sql.join(roles, sql`, `)}) group by c.kind
      union all
      select 'book', count(distinct a.author_id)::int
      from catalogue c join work_authors a on a.work_id = c.id
      where c.kind = 'book' and a.role in (${sql.join(authors, sql`, `)})
    )
    select t.kind, t.records, coalesce(p.people, 0) as creators
    from (select kind, count(*)::int as records from catalogue group by kind) t
    left join creators p on p.kind = t.kind
  `));
}

export interface DashboardNumbers {
  total: number;
  favourites: number;
  rated: number;
  average: number | null;
  bookRecords?: { editions: number; copies: number };
  additions: { month: string; count: number }[];
}

/** One snapshot, including empty months, in Durtal's calendar time zone. */
export async function dashboardNumbers(scope?: WorkKind, today = todayLocal()) {
  // These are catalogue records, including editions without an owned copy.
  // The separate shelves report counts only the copies still held.
  const bookRecords = scope === "book" ? sql`
    json_build_object('editions', (select count(*) from editions),
      'copies', (select count(*) from instances)) as "bookRecords",` : sql``;
  const [row] = resultRows<DashboardNumbers>(await db.execute(sql`
    with catalogue as (
      select w.is_favourite, w.rating,
        date_trunc('month', w.created_at at time zone ${appTimeZone()}) as added
      from works w where ${visible} ${scope ? sql`and w.kind = ${scope}` : sql``}
    ), months as (
      select date_trunc('month', ${today}::date::timestamp) - n * interval '1 month' as month
      from generate_series(0, 5) n
    ), totals as (
      select added, count(*)::int as items from catalogue group by added
    )
    select count(*)::int as total, count(*) filter (where is_favourite)::int as favourites,
      count(rating)::int as rated, avg(rating)::float8 as average,
      ${bookRecords}
      (select json_agg(json_build_object('month', to_char(m.month, 'YYYY-MM'),
        'count', coalesce(t.items, 0)) order by m.month)
       from months m left join totals t on t.added = m.month) as additions
    from catalogue
  `));
  return row;
}

export interface ShelfItem { id: string; kind: WorkKind }

/** Rank the entire selection before choosing the cards, with the same tie
 * breakers as the library. A provider's popularity never becomes a rating. */
export async function dashboardShelves(scope: WorkKind | undefined, limit: number) {
  const rows = resultRows<ShelfItem & { shelf: "recent" | "rated" }>(await db.execute(sql`
    with catalogue as (
      select w.id, w.kind, w.created_at, w.rating from works w
      where ${visible} ${scope ? sql`and w.kind = ${scope}` : sql``}
    )
    (select id, kind, 'recent' as shelf, created_at, null::numeric as score
       from catalogue order by created_at desc, id limit ${limit})
    union all
    (select id, kind, 'rated', created_at, rating as score from catalogue
       where rating is not null order by rating desc, created_at desc, id limit ${limit})
    order by shelf, score desc, created_at desc, id
  `));
  return {
    recent: rows.filter((row) => row.shelf === "recent"),
    rated: rows.filter((row) => row.shelf === "rated"),
  };
}
