import { countLabel } from "@/lib/utils/format";
import type { Show, ShowEpisode } from "./types";

export interface Entry {
  show: Show;
  episode: ShowEpisode;
  date: string | null;
  eventId: string;
  repeat: boolean;
}
export function diary(shows: Show[]): Entry[] {
  return shows
    .flatMap((show) => {
      const es = new Map(show.episodes.map((e) => [e.id, e]));
      const seen = new Set<string>();
      return show.log.events
        .flatMap((event) => {
          const episode = es.get(event.episodeId);
          if (!episode) return [];
          const repeat = seen.has(episode.id);
          seen.add(episode.id);
          return [
            { show, episode, date: event.watchedOn, eventId: event.id, repeat },
          ];
        })
        .reverse();
    })
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}
export function insights(entries: Entry[]) {
  const people = new Map<
    number,
    { name: string; href: string; count: number }
  >();
  const genres = new Map<string, number>();
  const viewed = new Map<Show, Map<string, number>>();
  let runtime = 0,
    unknown = 0,
    repeats = 0;
  for (const { episode, show, repeat } of entries) {
    const episodes = viewed.get(show) ?? new Map<string, number>();
    episodes.set(episode.id, (episodes.get(episode.id) ?? 0) + 1);
    viewed.set(show, episodes);
    if (episode.runtime) runtime += episode.runtime;
    else unknown++;
    if (repeat) repeats++;
    for (const name of show.genres)
      genres.set(name, (genres.get(name) ?? 0) + 1);
  }
  for (const [show, viewings] of viewed) {
    const counted = new Set<string>();
    for (const c of show.credits)
      if (c.job === "Director") {
        for (const ep of c.episodes ?? []) {
          const key = c.id + "-" + ep;
          if (!viewings.has(ep) || counted.has(key)) continue;
          counted.add(key);
          const item = people.get(c.id) ?? {
            name: c.name,
            href: c.href ?? "/shows?view=diary&person=" + c.id,
            count: 0,
          };
          item.count += viewings.get(ep)!;
          people.set(c.id, item);
        }
      }
  }
  const directors = [...people.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map(({ name, href, count }) => ({
      label: name,
      href,
      value: count,
      text: countLabel(count, "viewing"),
    }));
  const byGenre = [...genres]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([label, value]) => ({
      label,
      value,
      text: countLabel(value, "viewing"),
    }));
  return { directors, byGenre, runtime, unknown, repeats, count: viewed.size };
}
