import { normalizeSearchText, searchTokens } from "@/lib/utils/search-text";
import type { Show, ShowLibrary, Status } from "./types";

export const statusLabels: Record<Status, string> = {
  planned: "Watchlist",
  watching: "Watching",
  paused: "Paused",
  dropped: "Dropped",
  rewatching: "Rewatching",
  "caught-up": "Caught up",
  finished: "Completed",
};
export const showSorts = [
  { value: "recent", label: "Recent" },
  { value: "title", label: "Title A–Z" },
  { value: "reverse", label: "Title Z–A" },
  { value: "year", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "rating", label: "My rating" },
];

const marks = { favourite: "Favourites", anathema: "Anathema" };
const filterNames = {
  status: "Status",
  genre: "Genre",
  mark: "Mark",
  collection: "List",
  tag: "Tag",
  network: "Network",
};
type Key = keyof typeof filterNames;
export type ShowFilters = Record<string, string[]>;
const keys = Object.keys(filterNames) as Key[];

function values(s: Show, key: Key) {
  switch (key) {
    case "status":
      return [s.archived ? "archived" : s.statusLabel];
    case "mark":
      return [s.favourite && "favourite", s.anathema && "anathema"].filter(
        (v): v is string => !!v,
      );
    case "genre":
      return s.genres;
    case "collection":
      return s.collectionIds;
    case "tag":
      return s.tags;
    case "network":
      return s.networks;
  }
}

export function readFilters(
  params: Pick<URLSearchParams, "getAll" | "get">,
  watchlist: boolean,
) {
  const filters: ShowFilters = {};
  for (const key of keys) filters[key] = params.getAll(key).filter(Boolean);
  // Links from show details and the removed-shows shortcut predate multi-select.
  for (const list of params.getAll("list")) {
    const match = /^(genre|tag|collection):(.+)$/.exec(list);
    if (match) filters[match[1]].push(match[2]);
  }
  const legacy = params.get("filter");
  if (legacy && Object.hasOwn(marks, legacy)) filters.mark.push(legacy);
  if (legacy === "archived" || (legacy && Object.hasOwn(statusLabels, legacy)))
    filters.status.push(legacy);
  if (watchlist) filters.status = [];
  for (const key of keys) filters[key] = [...new Set(filters[key])];
  return filters;
}

export function writeFilters(params: URLSearchParams, filters: ShowFilters) {
  params.delete("list");
  params.delete("filter");
  for (const key of keys) {
    params.delete(key);
    for (const value of filters[key] ?? []) params.append(key, value);
  }
}

// Count shows once per option. Keep choices available while other groups narrow the results.
export function showGroups(
  shows: Show[],
  collections: ShowLibrary["collections"],
  watchlist: boolean,
  filters: ShowFilters,
) {
  const names: Partial<Record<Key, Record<string, string>>> = {
    status: { ...statusLabels, archived: "Removed" },
    mark: marks,
    collection: Object.fromEntries(collections.map((c) => [c.id, c.name])),
  };
  return keys.flatMap((key) => {
    if (watchlist && key === "status") return [];
    const counts = new Map<string, number>();
    for (const value of Object.keys(names[key] ?? {})) counts.set(value, 0);
    for (const show of shows) {
      if (
        key !== "status" &&
        show.archived &&
        !filters.status?.includes("archived")
      )
        continue;
      for (const value of new Set(values(show, key)))
        counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    for (const value of filters[key] ?? [])
      if (!counts.has(value)) counts.set(value, 0);
    if (!counts.size) return [];
    if (
      key === "status" &&
      !counts.get("archived") &&
      !filters.status?.includes("archived")
    )
      counts.delete("archived");
    const options = Array.from(counts, ([value, count]) => ({
      value,
      count,
      label: Object.hasOwn(names[key] ?? {}, value)
        ? names[key]![value]
        : key === "collection"
          ? "Unavailable list"
          : value,
    }));
    if (key !== "status" && key !== "mark")
      options.sort((a, b) => a.label.localeCompare(b.label));
    return [
      { key, label: filterNames[key], section: filterNames[key], options },
    ];
  });
}

export function filterShows(
  shows: Show[],
  filters: ShowFilters,
  query: string,
  sort: string,
) {
  const tokens = searchTokens(query);
  const active = keys.filter((key) => filters[key]?.length);
  const matches = shows.filter((show) => {
    if (!filters.status?.length && show.archived) return false;
    // Any selected value in a group, every selected group together.
    if (
      !active.every((key) =>
        values(show, key).some((v) => filters[key].includes(v)),
      )
    )
      return false;
    if (!tokens.length) return true;
    const text = normalizeSearchText(
      [
        show.title,
        show.originalTitle,
        show.year,
        ...show.networks,
        ...show.tags,
        ...show.genres,
      ].join(" "),
    );
    const missing = tokens.filter((token) => !text.includes(token));
    if (!missing.length) return true;
    // A full name must belong to one credit, even in casts of hundreds.
    return show.credits.some((credit) => {
      const name = normalizeSearchText(credit.name);
      return missing.every((token) => name.includes(token));
    });
  });
  return matches.sort((a, b) => {
    const title = a.title.localeCompare(b.title) || a.id - b.id;
    switch (sort) {
      case "title":
        return title;
      case "reverse":
        return -title;
      case "rating":
        return (b.rating ?? -1) - (a.rating ?? -1) || title;
      case "year":
        return (b.year ?? 0) - (a.year ?? 0) || title;
      case "oldest":
        return (a.year ?? Infinity) - (b.year ?? Infinity) || title;
      default:
        return b.updatedAt.localeCompare(a.updatedAt) || title;
    }
  });
}
