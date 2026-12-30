import { sql, type SQL } from "drizzle-orm";
import { workCoverSql } from "@/lib/library/filter-conditions";

/** Like workCoverSql, with the viewer's chosen artwork for a TV series. */
export function catalogueArtworkSql(workId: SQL) {
  return sql`coalesce((select 'tmdb:' || coalesce(personal->>'poster', data->>'poster')
    from show_details where work_id=${workId}), ${workCoverSql(workId)})`;
}
