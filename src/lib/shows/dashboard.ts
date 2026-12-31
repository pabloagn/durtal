import { sql } from "drizzle-orm";
import { batchedReads } from "@/lib/db/read-batch";
import { resultRows } from "@/lib/harmonization/store";
import { todayLocal } from "@/lib/utils/date";
import { currentEvents, progress, type Episode } from "./progress";
import { rowSnapshot } from "./row-snapshot";
import type { Personal } from "./types";

interface QueueInput {
  ended: boolean;
  episodes: Episode[];
  viewer: Pick<Personal, "log" | "cycleEventIds" | "rewatching">;
}

function queueEntry(id: string, { ended, episodes, viewer }: QueueInput, today: string) {
  const { status, next, count, aired } = progress(
    { showId: id, ended, episodes, complete: true },
    { ...viewer.log, events: currentEvents(viewer) }, today,
  );
  return { status, next, count, aired, rewatching: viewer.rewatching };
}

const queue = rowSnapshot<ReturnType<typeof queueEntry>>(2000);

/** Keep only the calculated progress and next episode between visits. Read
 * membership and ordering afresh and decode each changed schedule once. */
export async function dashboardShows(limit: number, today = todayLocal()) {
  const snapshot = queue(today);
  const version = sql`concat_ws(':', s.revision, s.xmin::text)`;
  const unchanged = snapshot.versions
    ? sql`(${snapshot.versions}::jsonb ->> w.id::text) = ${version}`
    : sql`false`;
  const rows = resultRows<{ id: string; version: string; input: QueueInput | null }>(await batchedReads.execute(sql`
    select w.id, ${version} as version, case when ${unchanged} then null else (
      select json_build_object(
        'ended', tv.ended,
        'viewer', json_build_object('log', s.personal->'log', 'cycleEventIds', s.personal->'cycleEventIds',
          'rewatching', s.personal->'rewatching'),
        'episodes', coalesce((select json_agg(e) from jsonb_to_recordset(tv.episodes)
          e(id text, season int, number int, "airDate" text)), '[]'::json)
      ) from jsonb_to_record(s.data) as tv(ended boolean, episodes jsonb)
    ) end as input
    from show_details s join works w on w.id = s.work_id
    where not s.archived and s.personal#>>'{log,shelf}' in ('watching', 'planned')
    order by w.updated_at desc, w.id
  `));
  const watching: { id: string; next: Episode; count: number; aired: number; rewatching: boolean }[] = [];
  const planned: { id: string; kind: "show" }[] = [];
  for (const { id, version, input } of rows) {
    const { status, next, count, aired, rewatching } = snapshot.read(
      id, version, input && queueEntry(id, input, today),
    );
    if (status === "planned" && planned.length < limit) planned.push({ id, kind: "show" });
    if (status === "watching" && next && watching.length < 3) {
      watching.push({ id, next, count, aired, rewatching });
    }
  }
  snapshot.finish();
  return { watching, planned };
}
