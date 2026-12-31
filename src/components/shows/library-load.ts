import type { Show, ShowLibrary } from "@/lib/shows/types";

// "today" belongs to both a single record and a full response. It cannot
// tell us whether the snapshot is safe to use for backups or notifications.
export interface LibrarySnapshot extends ShowLibrary {
  partial: boolean;
  etag: string | null;
}

export const emptyLibrary: LibrarySnapshot = {
  shows: [],
  collections: [],
  today: "",
  partial: true,
  etag: null,
};

function sameSummary(a?: Show, b?: Show) {
  if (!a || !b) return a === b;
  return (
    a.workId === b.workId &&
    a.revision === b.revision &&
    a.updatedAt === b.updatedAt &&
    // Catalogue changes can originate outside Shows without a new revision.
    a.title === b.title &&
    a.slug === b.slug &&
    a.favourite === b.favourite &&
    a.anathema === b.anathema &&
    a.rating === b.rating &&
    a.notes === b.notes &&
    a.archived === b.archived &&
    a.tags.length === b.tags.length &&
    a.collectionIds.length === b.collectionIds.length &&
    a.tags.every((tag, i) => tag === b.tags[i]) &&
    a.collectionIds.every((id, i) => id === b.collectionIds[i])
  );
}

export function replaceShow(
  current: LibrarySnapshot,
  result: ShowLibrary,
  id: number,
  saved = false,
): LibrarySnapshot {
  // Episode projections for different dates must never be mixed.
  if (current.partial || current.today !== result.today)
    return { ...result, partial: true, etag: null };
  const prior = current.shows.find((show) => show.id === id);
  const shows =
    !saved && prior
      ? current.shows.flatMap((show) =>
          show.id === id ? result.shows : [show],
        )
      : [...result.shows, ...current.shows.filter((show) => show.id !== id)];
  return {
    ...result,
    shows,
    partial: false,
    etag:
      !saved &&
      sameSummary(prior, result.shows[0]) &&
      current.collections.length === result.collections.length &&
      result.collections.every(
        ({ id, name }, i) =>
          current.collections[i].id === id &&
          current.collections[i].name === name,
      )
        ? current.etag
        : null,
  };
}

async function read(
  signal: AbortSignal,
  detail: number,
  etag?: string | null,
  single = false,
) {
  const response = await fetch(
    "/api/shows/library?detail=" + detail + (single ? "&only=1" : ""),
    {
      signal,
      cache: "no-store",
      headers: etag ? { "If-None-Match": etag } : undefined,
    },
  );
  signal.throwIfAborted();
  if (etag && response.status === 304) return null;
  if (!response.ok) throw Error("Could not load shows");
  const library: ShowLibrary = await response.json();
  signal.throwIfAborted();
  return { ...library, partial: single, etag: response.headers.get("ETag") };
}

/** A direct URL needs one full show immediately. Keep the rest of the
 * catalogue off its critical path, but hydrate it for cross-show actions. */
export async function loadLibrary(
  current: LibrarySnapshot,
  detail: number,
  navigation: boolean,
  signal: AbortSignal,
  publish: (data: LibrarySnapshot) => void,
) {
  if (detail) {
    const result = await read(signal, detail, null, true);
    if (!result) return;
    current = replaceShow(current, result, detail);
    publish(current);
    if (navigation && !current.partial) return;
  }
  const library = await read(signal, 0, current.partial ? null : current.etag);
  if (!library) return;
  if (detail) {
    const opened = current.shows.find((show) => show.id === detail);
    const i = library.shows.findIndex((show) => show.id === detail);
    if (i >= 0) {
      const summary = library.shows[i];
      if (
        opened &&
        current.today === library.today &&
        opened.workId === summary.workId &&
        opened.revision === summary.revision
      ) {
        // The summary is newer. Keep only the fields it deliberately omits
        // from the open detail, so edits in the shared catalogue survive.
        library.shows[i] = {
          ...summary,
          credits: opened.credits,
          posters: opened.posters,
          backdrops: opened.backdrops,
          providers: opened.providers,
          related: opened.related,
          seasons: opened.seasons,
          episodes: opened.episodes,
        };
      } else {
        // Another tab saved this show (or the date changed) between reads.
        // Re-read one full row, never show the guide using a summary.
        const latest = await read(signal, detail, null, true);
        if (!latest) return;
        const merged = replaceShow(library, latest, detail);
        if (!merged.partial) publish(merged);
        else {
          // If midnight also fell between these reads, get a single snapshot.
          const fresh = await read(signal, detail);
          if (fresh) publish(fresh);
        }
        return;
      }
    }
  }
  publish(library);
}
