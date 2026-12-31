import { pageHref } from "@/lib/utils/pagination";
import type { ShowFilters } from "@/lib/shows/library-filters";
import type { Show } from "@/lib/shows/types";

type Params = Pick<URLSearchParams, "getAll" | "toString">;

// Keep a view's search and selection in the address, including repeated
// values. Changing a criterion always returns to its first page.
export function replaceShowParams(
  change: (params: URLSearchParams) => void,
  page = 1,
) {
  const params = new URLSearchParams(window.location.search);
  change(params);
  window.history.replaceState(null, "", pageHref("/shows", params, page));
}

export function searchShows(
  view: "library" | "watchlist" | "discover",
  q: string,
) {
  replaceShowParams((params) => {
    params.set("view", view);
    if (q) params.set("q", q);
    else params.delete("q");
    params.delete("focus");
  });
}

// The list of available facets is independent of the text being entered,
// the sort direction and the page. Don't recount every facet on each key.
export function filterQuery(params: Params) {
  const filters = new URLSearchParams(params.toString());
  for (const key of [
    "q",
    "sort",
    "order",
    "page",
    "perPage",
    "layout",
    "person",
  ])
    filters.delete(key);
  return filters.toString();
}

export const releaseMonth = (key: string) =>
  new Date(key + "-01T12:00:00Z").toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** Calendar and Diary share one set of show options. Count rows, and tell
 * apart remakes that have the same title without repeating a year on every row. */
export function episodeFilters<T extends { show: Show }>(
  rows: T[],
  key: "year" | "month",
  period: (row: T) => string,
) {
  const periods = new Map<string, number>();
  const series = new Map<number, { show: Show; count: number }>();
  const titles = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    const { show } = row;
    const value = period(row);
    periods.set(value, (periods.get(value) ?? 0) + 1);
    const current = series.get(show.id);
    if (current) current.count++;
    else {
      if (titles.has(show.title)) duplicates.add(show.title);
      titles.add(show.title);
      series.set(show.id, { show, count: 1 });
    }
  }
  return [
    {
      key,
      label: key === "year" ? "Viewing year" : "Release month",
      options: [...periods]
        .sort(([a], [b]) =>
          a === "unknown" ? 1 : b === "unknown" ? -1 : b.localeCompare(a),
        )
        .map(([value, count]) => ({
          value,
          count,
          label:
            key === "month"
              ? releaseMonth(value)
              : value === "unknown"
                ? "Undated"
                : value,
        })),
    },
    {
      key: "show",
      label: "Show",
      options: [...series.values()]
        .map(({ show, count }) => ({
          value: String(show.id),
          count,
          label:
            show.title +
            (duplicates.has(show.title) && show.year
              ? " (" + show.year + ")"
              : "") +
            (show.archived ? " (removed)" : ""),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    },
  ];
}

export function selectedEpisodes(
  params: Params,
  groups: ReturnType<typeof episodeFilters>,
): ShowFilters {
  return Object.fromEntries(
    groups.map(({ key, options }) => {
      const selected = new Set(params.getAll(key));
      // A removed show or an obsolete month must not leave an invisible filter.
      return [
        key,
        options
          .filter(({ value }) => selected.has(value))
          .map(({ value }) => value),
      ];
    }),
  );
}

export function changeEpisodeFilters(next: ShowFilters) {
  replaceShowParams((params) => {
    for (const key of ["month", "year", "show"]) {
      params.delete(key);
      for (const value of next[key] ?? []) params.append(key, value);
    }
  });
}
