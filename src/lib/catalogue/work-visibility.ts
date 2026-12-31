import { sql, type SQLWrapper } from "drizzle-orm";

/**
 * Removal hides a show in shared views. Keep every underlying link for
 * restoration, for deletion checks and for the viewing diary.
 * The subquery is uncorrelated so Drizzle may safely render a bare column.
 * show_details.work_id is a non-null primary key.
 */
export function visibleWork(workId: SQLWrapper) {
  return sql`${workId} not in (select work_id from show_details where archived)`;
}
