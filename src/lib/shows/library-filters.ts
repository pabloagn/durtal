import { normalizeSearchText, searchTokens } from "@/lib/utils/search-text";
import { languageName, normalizeLanguage } from "@/lib/utils/language";
import { formatAverageRating } from "@/lib/utils/rating";
import { tmdbScore } from "./audience";
import type { Show, ShowData, ShowLibrary, Status } from "./types";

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
  { value: "recent", label: "Last updated" },
  { value: "score", label: "TMDB score" },
  { value: "votes", label: "TMDB votes" },
  { value: "popularity", label: "Popularity" },
  { value: "rating", label: "My rating" },
  { value: "title", label: "Title" },
  { value: "year", label: "Premiere" },
  { value: "next", label: "Next air date" },
  { value: "seasons", label: "Seasons" },
  { value: "aired", label: "Aired episodes" },
] as const;
export type ShowSort = (typeof showSorts)[number]["value"];
export type ShowOrder = "asc" | "desc";

export function showOrder(value: string | null, direction?: string | null) {
  // Keep saved links from the old paired menu options.
  const legacy =
    value === "oldest" ? "year" : value === "reverse" ? "title" : value;
  const sort = showSorts.find((s) => s.value === legacy)?.value ?? "recent";
  const order: ShowOrder =
    direction === "asc" || direction === "desc"
      ? direction
      : value === "oldest" || value === "title" || sort === "next"
        ? "asc"
        : "desc";
  return { sort, order };
}

export const regularSeasons = (s: Pick<Show, "seasons">) =>
  s.seasons.filter((season) => season.number > 0).length;

function sortValue(s: Show, key: ShowSort) {
  switch (key) {
    case "recent":
      return s.updatedAt;
    case "title":
      return s.title;
    case "score":
      return tmdbScore(s);
    case "rating":
      return s.rating;
    case "votes":
      return s.votes;
    case "popularity":
      return s.popularity;
    case "next":
      return s.upcoming?.airDate;
    case "year":
      return s.firstAir || s.year?.toString();
    case "seasons":
      return regularSeasons(s);
    case "aired":
      return s.aired;
  }
}

const bands = {
  score: [
    [9, "9–10"],
    [8, "8–8.9"],
    [7, "7–7.9"],
    [6, "6–6.9"],
    [0, "Below 6"],
  ],
  votes: [
    [1000, "1,000+"],
    [500, "500–999"],
    [100, "100–499"],
    [0, "Under 100"],
  ],
} as const;
export function audienceBand(key: keyof typeof bands, data: ShowData) {
  // Match the one-decimal score printed on cards, sort on full precision.
  const score = tmdbScore(data);
  const value =
    key === "votes" ? data.votes : score && Number(formatAverageRating(score));
  return band(key, value);
}

function band(key: keyof typeof bands, value?: number | null) {
  if (value != null) {
    const match = bands[key].find(([min]) => value >= min);
    if (match) return match[1];
  }
  return key === "score" ? "Unrated" : "Unknown";
}

const marks = { favourite: "Favourites", anathema: "Anathema" };
const filterNames = {
  status: "Status",
  genre: "Genre",
  credit: "People",
  mark: "Mark",
  collection: "List",
  tag: "Tag",
  score: "TMDB score",
  votes: "Votes",
  seriesType: "Format",
  broadcast: "Series status",
  seasons: "Seasons",
  decade: "Decade",
  premiere: "Premiere year",
  network: "Network",
  company: "Production company",
  streaming: "Streaming",
  language: "Original language",
  spoken: "Spoken language",
  country: "Country",
};
export type ShowFilterKey = keyof typeof filterNames;
export type ShowFilters = Record<string, string[]>;
const keys = Object.keys(filterNames) as ShowFilterKey[];
const sections: Partial<Record<ShowFilterKey, string>> = {
  score: "TMDB",
  votes: "TMDB",
  decade: "Premiere",
  premiere: "Premiere",
  seasons: "Series",
  seriesType: "Series",
  broadcast: "Series",
  company: "Series",
  language: "Origin",
  spoken: "Origin",
  country: "Origin",
};

export function showFilterHref(key: ShowFilterKey, value: string) {
  const params = new URLSearchParams({ view: "library" });
  writeFilters(params, { [key]: [value] });
  return "/shows?" + params;
}

export function showFilterLabel(key: ShowFilterKey, value: string) {
  if (key === "streaming") return value.replace(/^([A-Z]{2}):(.+)$/, "$2 · $1");
  return key === "language" || key === "spoken"
    ? languageName(value) || value
    : value;
}

// TMDB can supply English names or just language codes for the same field.
export function spokenLanguages(show: ShowData) {
  return [
    ...new Set(
      show.languages.filter(Boolean).map((v) => normalizeLanguage(v) ?? v),
    ),
  ];
}

function values(s: Show, key: ShowFilterKey, region?: string) {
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
    case "company":
      return s.productionCompanies ?? [];
    case "credit":
      return s.credits.map((credit) => String(credit.id));
    case "streaming": {
      const regions = region
        ? [region]
        : Object.keys(s.streaming ?? s.providers ?? {});
      return regions.flatMap((code) =>
        (s.streaming?.[code] ?? s.providers?.[code]?.stream ?? []).map(
          (name) => code + ":" + name,
        ),
      );
    }
    case "score":
    case "votes":
      return [audienceBand(key, s)];
    case "decade":
      return s.year ? [Math.floor(s.year / 10) * 10 + "s"] : [];
    case "premiere":
      return s.year ? [String(s.year)] : [];
    case "seasons":
      return [String(regularSeasons(s))];
    case "country":
      return s.countries;
    case "language":
      return s.originalLanguage ? [s.originalLanguage] : [];
    case "spoken":
      return spokenLanguages(s);
    case "seriesType":
      return s.seriesType ? [s.seriesType] : [];
    case "broadcast":
      return s.status ? [s.status] : [];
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

// A library can have tens of thousands of credited people. Only index them
// when the People facet is opened or a saved filter needs a display name.
type Option = { value: string; label: string; count: number };
type Group = {
  key: ShowFilterKey;
  label: string;
  section: string;
  options: Option[];
};
const peopleIndexes = new WeakMap<Show[], Map<boolean, Option[]>>();
function peopleOptions(shows: Show[], archived: boolean) {
  const indexes = peopleIndexes.get(shows) ?? new Map<boolean, Option[]>();
  const cached = indexes.get(archived);
  if (cached) return cached;
  const options = new Map<number, Option>();
  const byName = new Map<string, number>();
  const examples = new Map<number, string>();
  for (const show of shows) {
    if (show.archived && !archived) continue;
    const counted = new Set<number>();
    for (const { id, name, job } of show.credits) {
      if (counted.has(id)) continue;
      counted.add(id);
      const option = options.get(id);
      if (option) option.count++;
      else {
        options.set(id, { value: String(id), label: name, count: 1 });
        byName.set(name, (byName.get(name) ?? 0) + 1);
        examples.set(id, job + " · " + show.title);
      }
    }
  }
  // A name alone is ambiguous. Only namesakes need the extra context.
  for (const [id, option] of options) {
    if ((byName.get(option.label) ?? 0) > 1)
      option.label += " · " + examples.get(id);
  }
  const sorted = [...options.values()].sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );
  indexes.set(archived, sorted);
  peopleIndexes.set(shows, indexes);
  return sorted;
}

// Count shows once per option. Keep choices available while other groups narrow the results.
export function showGroups(
  shows: Show[],
  collections: ShowLibrary["collections"],
  watchlist: boolean,
  filters: ShowFilters,
  region = "MX",
) {
  const names: Partial<Record<ShowFilterKey, Record<string, string>>> = {
    status: { ...statusLabels, archived: "Removed" },
    mark: marks,
    collection: Object.fromEntries(collections.map((c) => [c.id, c.name])),
  };
  return keys.flatMap<Group>((key) => {
    if (watchlist && key === "status") return [];
    if (key === "credit") {
      if (!filters.credit?.length && !shows.some((show) => show.credits.length))
        return [];
      return [
        {
          key,
          label: filterNames.credit,
          section: filterNames.credit,
          get options() {
            const all = peopleOptions(
              shows,
              !!filters.status?.includes("archived"),
            );
            const missing = filters.credit?.filter(
              (id) => !all.some((o) => o.value === id),
            );
            return missing?.length
              ? [
                  ...all,
                  ...missing.map((value) => ({
                    value,
                    label: "Unavailable person",
                    count: 0,
                  })),
                ]
              : all;
          },
        },
      ];
    }
    const counts = new Map<string, number>();
    for (const value of Object.keys(names[key] ?? {})) counts.set(value, 0);
    for (const show of shows) {
      if (
        key !== "status" &&
        show.archived &&
        !filters.status?.includes("archived")
      )
        continue;
      const items = values(show, key, region);
      // A link can refer to a different region than the current preference.
      if (key === "streaming") {
        for (const value of filters.streaming ?? []) {
          const code = value.slice(0, 2);
          if (code !== region && values(show, key, code).includes(value))
            items.push(value);
        }
      }
      for (const value of new Set(items))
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
          : showFilterLabel(key, value),
    }));
    if (key === "score" || key === "votes") {
      const order: string[] = [
        ...bands[key].map(([, label]) => label),
        band(key, null),
      ];
      options.sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value));
    } else if (key === "seasons")
      options.sort((a, b) => Number(a.value) - Number(b.value));
    else if (key === "decade" || key === "premiere")
      options.sort((a, b) => b.value.localeCompare(a.value));
    else if (key !== "status" && key !== "mark")
      options.sort((a, b) => a.label.localeCompare(b.label));
    return [
      {
        key,
        label: filterNames[key],
        section: sections[key] ?? filterNames[key],
        options,
      },
    ];
  });
}

// Rows and their credit lists are immutable snapshots. A save only replaces
// the affected row, so keep the other names folded across searches and edits.
const searchableShows = new WeakMap<Show, string>();
const searchableCredits = new WeakMap<Show["credits"], string[]>();

function matchesText(show: Show, tokens: string[]) {
  if (!tokens.length) return true;
  let text = searchableShows.get(show);
  if (text === undefined) {
    text = normalizeSearchText(
      [
        show.title,
        show.originalTitle,
        show.year,
        ...show.networks,
        ...(show.productionCompanies ?? []),
        ...show.countries,
        languageName(show.originalLanguage),
        show.seriesType,
        ...show.tags,
        ...show.genres,
      ].join(" "),
    );
    searchableShows.set(show, text);
  }
  const missing = tokens.filter((token) => !text.includes(token));
  if (!missing.length) return true;
  // A full name must belong to one person. Do not join different cast members.
  let names = searchableCredits.get(show.credits);
  if (!names) {
    names = [...new Set(show.credits.map((credit) => credit.name))].map(
      normalizeSearchText,
    );
    searchableCredits.set(show.credits, names);
  }
  return names.some((name) => missing.every((token) => name.includes(token)));
}

export function filterShows(
  shows: Show[],
  filters: ShowFilters,
  query: string,
  sort: string,
  direction?: ShowOrder,
) {
  const tokens = searchTokens(query);
  const active = keys.filter((key) => filters[key]?.length);
  const credits = new Set(filters.credit);
  const matches = shows.filter((show) => {
    if (!filters.status?.length && show.archived) return false;
    // Any selected value in a group, every selected group together.
    if (
      !active.every((key) =>
        key === "credit"
          ? show.credits.some((credit) => credits.has(String(credit.id)))
          : values(show, key).some((v) => filters[key].includes(v)),
      )
    )
      return false;
    return matchesText(show, tokens);
  });
  const { sort: key, order } = showOrder(sort, direction);
  const sign = order === "asc" ? 1 : -1;
  // Sort the whole filtered library before the UI cuts the first page.
  return matches
    .map((show) => ({ show, value: sortValue(show, key) }))
    .sort(({ show: a, value: x }, { show: b, value: y }) => {
      if (x == null && y != null) return 1;
      if (x != null && y == null) return -1;
      const delta =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : (x ?? "").toString().localeCompare((y ?? "").toString());
      // For an equal score, show the one with more evidence first.
      return (
        sign * delta ||
        (key === "score" ? (b.votes ?? 0) - (a.votes ?? 0) : 0) ||
        a.title.localeCompare(b.title) ||
        a.id - b.id
      );
    })
    .map(({ show }) => show);
}
