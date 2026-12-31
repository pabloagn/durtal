import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { authors, showDetails, showPeople } from "@/lib/db/schema";
import {
  checkActor,
  checkSchedule,
  providerResponse,
} from "@/lib/shows/provider";
import {
  dailyBatch,
  scheduleBatch,
  type AlertUpdates,
} from "@/lib/shows/alerts";
import { todayLocal } from "@/lib/utils/date";

async function available<T>(tasks: Promise<T>[]) {
  const results = await Promise.allSettled(tasks);
  return results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
}

// Read only IDs in this catalogue. A caller cannot turn a check into an
// arbitrary bulk lookup, and private notes and viewing history stay local.
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const enabled = (key: string) => query.get(key) === "1";
  return providerResponse(async (): Promise<AlertUpdates> => {
    const today = todayLocal();
    const [shows, actors] = await Promise.all([
      enabled("series")
        ? db
            .select({
              id: showDetails.tmdbId,
              ended: sql<boolean>`(${showDetails.data}->>'ended')::boolean`,
            })
            .from(showDetails)
            .where(
              and(
                eq(showDetails.archived, false),
                enabled("watchlist")
                  ? sql`${showDetails.personal} #>> '{log,shelf}' in ('watching','planned')`
                  : sql`(${showDetails.personal} #>> '{log,shelf}' = 'watching' or (${showDetails.personal} #>> '{log,shelf}' = 'planned' and jsonb_array_length(${showDetails.personal} #> '{log,events}') > 0))`,
              ),
            )
            .orderBy(showDetails.tmdbId)
        : [],
      enabled("actors")
        ? db
            .select({ id: showPeople.tmdbId, name: authors.name })
            .from(showPeople)
            .innerJoin(authors, eq(authors.id, showPeople.personId))
            .where(
              and(
                eq(authors.isFavourite, true),
                sql`exists (select 1 from work_credits c where c.person_id=${authors.id} and c.role_id='show.cast')`,
              ),
            )
            .orderBy(showPeople.tmdbId)
        : [],
    ]);
    const seriesBatch = scheduleBatch(shows, today);
    const actorBatch = dailyBatch(actors, 4, today);
    const [series, people] = await Promise.all([
      available(seriesBatch.map((s) => checkSchedule(s.id))),
      available(actorBatch.map(checkActor)),
    ]);
    const expected = seriesBatch.length + actorBatch.length;
    const received = series.length + people.length;
    if (expected && !received) throw new Error("TMDB checks failed");
    return { series, people, partial: received < expected };
  });
}
