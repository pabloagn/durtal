import { isAiredEpisode } from "@/lib/shows/progress";
import type { ShowEpisode } from "@/lib/shows/types";

export type Range = "all" | "season" | "through" | "pick";

/** Bulk history includes only aired episodes. Specials require an explicit
 * season or episode selection. TMDB's response order can vary after refresh. */
export function watchSelection(
  episodes: ShowEpisode[],
  today: string,
  seen: Set<string>,
  range: Range,
  season: number,
  through: string,
  picked: Set<string>,
) {
  const includeSpecials = range === "season" || range === "pick";
  const boundary = episodes.find((ep) => ep.id === through);
  return episodes.filter((ep) => {
    if (seen.has(ep.id) || !isAiredEpisode(ep, today, includeSpecials))
      return false;
    if (range === "pick") return picked.has(ep.id);
    if (range === "season") return ep.season === season;
    if (range === "all") return true;
    return (
      boundary &&
      (ep.season < boundary.season ||
        (ep.season === boundary.season && ep.number <= boundary.number))
    );
  });
}
