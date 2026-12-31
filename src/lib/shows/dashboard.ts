import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { resultRows } from "@/lib/harmonization/store";
import { todayLocal } from "@/lib/utils/date";
import { currentEvents, progress, type Episode } from "./progress";
import type { Personal } from "./types";

type Tracking = Pick<Personal, "log" | "cycleEventIds" | "rewatching">;
interface QueueRow {
  id: string;
  ended: boolean;
  episodes: Episode[];
  viewer: Tracking;
}

/** Same cycle, gaps, dates and specials policy as Shows. Keep the diary,
 * artwork galleries, credits and episode descriptions out of the page. */
export async function dashboardShows(limit: number, today = todayLocal()) {
  const rows = resultRows<QueueRow>(await db.execute(sql`
    select w.id, (s.data->>'ended')::boolean as ended,
      jsonb_build_object('log', s.personal->'log', 'cycleEventIds', s.personal->'cycleEventIds',
        'rewatching', s.personal->'rewatching') as viewer,
      coalesce((select json_agg(e) from jsonb_to_recordset(s.data->'episodes')
        e(id text, season int, number int, "airDate" text)), '[]'::json) as episodes
    from show_details s join works w on w.id = s.work_id
    where not s.archived and s.personal#>>'{log,shelf}' in ('watching', 'planned')
    order by w.updated_at desc, w.id
  `));
  const watching: { id: string; next: Episode; count: number; aired: number; rewatching: boolean }[] = [];
  const planned: { id: string; kind: "show" }[] = [];
  for (const { id, ended, episodes, viewer } of rows) {
    const { status, next, count, aired } = progress(
      { showId: id, ended, episodes, complete: true },
      { ...viewer.log, events: currentEvents(viewer) }, today,
    );
    if (status === "planned" && planned.length < limit) planned.push({ id, kind: "show" });
    if (status === "watching" && next && watching.length < 3) {
      watching.push({ id, next, count, aired, rewatching: viewer.rewatching });
    }
    if (watching.length === 3 && planned.length === limit) break;
  }
  return { watching, planned };
}
