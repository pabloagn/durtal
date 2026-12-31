"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { readerUuid as requestUuid } from "@/lib/reader/uuid";
import { toast } from "@/lib/notifications/toast";
import { writeShow, notifyWatch } from "./save";
import {
  emptyLibrary,
  loadLibrary,
  replaceShow,
  type LibrarySnapshot,
} from "./library-load";
import type {
  Show,
  ShowAction,
  ShowLibrary,
  ShowSettings,
} from "@/lib/shows/types";
import type { RequestData } from "@/lib/shows/tracking";
import { ShowPerson } from "./person";
import { ShowAlerts } from "./alerts";
import { PersonArtworkProvider } from "./portrait-provider";
import { ShowsNavigation } from "./back-to-shows";

interface ShowsContext extends ShowLibrary {
  loading: boolean;
  partial: boolean;
  libraryError: string | null;
  busy: boolean;
  error: string | null;
  reload: () => Promise<void>;
  refreshSchedules: (ids: number[]) => Promise<number[]>;
  act: (action: ShowAction) => Promise<Show | null>;
  save: (action: RequestData["action"]) => Promise<Show | null>;
  settings: ShowSettings;
  configure: (patch: Partial<ShowSettings>) => void;
}
const Context = createContext<ShowsContext | null>(null);
export function useShows() {
  const value = useContext(Context);
  if (!value) throw new Error("ShowsProvider is required");
  return value;
}
const key = "durtal.shows.preferences.1";
const defaults: ShowSettings = {
  spoilers: true,
  region: "MX",
  episodes: true,
  premieres: true,
  announcements: true,
  changes: true,
  watchlist: true,
  actors: false,
};
function readSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
    return Object.fromEntries(
      Object.entries(defaults).map(([k, v]) => [
        k,
        typeof v === "boolean"
          ? typeof stored[k] === "boolean"
            ? stored[k]
            : v
          : /^[A-Z]{2}$/.test(stored.region)
            ? stored.region
            : v,
      ]),
    ) as unknown as ShowSettings;
  } catch {
    return defaults;
  }
}

export function ShowsProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState(emptyLibrary),
    [settings, setSettings] = useState(defaults);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  const pathname = usePathname(),
    params = useSearchParams(),
    router = useRouter();
  const detail = Number(pathname.match(/^\/shows\/tmdb-(\d+)/)?.[1] ?? 0);
  const person = Number(params.get("person"));
  const [ready, setReady] = useState(-1);
  const current = useRef(emptyLibrary),
    pending = useRef<AbortController | null>(null),
    writing = useRef(false);
  const latestReload = useRef<() => Promise<void>>(async () => {});
  const update = useCallback((d: LibrarySnapshot) => {
    current.current = d;
    setData(d);
  }, []);
  const load = useCallback(
    async (navigation: boolean) => {
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      try {
        await loadLibrary(
          current.current,
          detail,
          navigation,
          controller.signal,
          (snapshot) => {
            if (controller.signal.aborted) return;
            update(snapshot);
            setError(null);
            setReady(detail);
          },
        );
        // A successful conditional GET leaves the snapshot untouched.
        if (!controller.signal.aborted) setError(null);
      } catch {
        if (!controller.signal.aborted)
          setError("Couldn’t reach your library. Your history is unchanged.");
      } finally {
        if (pending.current === controller) pending.current = null;
      }
    },
    [detail, update],
  );
  const reload = useCallback(() => load(false), [load]);
  useEffect(() => {
    latestReload.current = reload;
    // On return we already have the saved list and any edits made in detail.
    // Explicit refreshes, changes from other tabs and schedule sync still
    // replace the whole snapshot.
    if (!detail && !current.current.partial) {
      setReady(0);
      setError(null);
    } else void load(true);
    const resync = () => {
      if (!document.hidden && !writing.current) void reload();
    };
    // Don't cancel a long download when tab visibility flaps on mobile.
    const visible = () => {
      if (!pending.current) resync();
    };
    window.addEventListener("durtal:shows-changed", resync);
    document.addEventListener("visibilitychange", visible);
    const timer = setInterval(resync, 30 * 60 * 1000);
    return () => {
      pending.current?.abort();
      pending.current = null;
      clearInterval(timer);
      window.removeEventListener("durtal:shows-changed", resync);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [detail, load, reload]);
  useEffect(() => {
    const sync = (event?: StorageEvent) => {
      if (!event?.key || event.key === key) setSettings(readSettings());
    };
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const refreshing = useRef(false);
  const refreshSchedules = useCallback(async (ids: number[]) => {
    const synced: number[] = [];
    if (refreshing.current || writing.current) return synced;
    refreshing.current = true;
    let changed = false;
    try {
      for (const id of new Set(ids.slice(0, 8))) {
        if (document.hidden || writing.current) break;
        const saved = current.current.shows.find((s) => s.id === id);
        if (
          !saved ||
          saved.archived ||
          ["paused", "dropped"].includes(saved.statusLabel)
        )
          continue;
        const result = await fetch("/api/shows/library", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: { type: "sync", id },
            revision: saved.revision,
            requestId: requestUuid(),
          }),
        });
        if (result.ok) synced.push(id);
        if (result.ok || result.status === 409) changed = true;
      }
    } catch {
      /* An offline visit can continue with the saved schedule. */
    } finally {
      refreshing.current = false;
      if (changed) {
        current.current = { ...current.current, etag: null };
        if (!writing.current) await latestReload.current();
      }
    }
    return synced;
  }, []);
  function configure(patch: Partial<ShowSettings>) {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      toast.warning("Settings will last until you close this page.");
    }
  }
  const save = useCallback(
    async function saveAction(
      action: RequestData["action"],
    ): Promise<Show | null> {
      if (writing.current) {
        toast.info("Wait for the current save to finish.");
        throw Error("Busy");
      }
      writing.current = true;
      setBusy(true);
      const start = current.current;
      const old = start.shows.find((s) => s.id === action.id);
      try {
        const { result, requestId } = await writeShow(
          action,
          old?.revision,
          latestReload.current,
        );
        const show = result.shows[0] ?? null;
        pending.current?.abort();
        const next = replaceShow(current.current, result, action.id, true);
        update(next);
        if (latestReload.current !== reload || next.partial)
          void latestReload.current();
        if ((action.type === "watch" || action.type === "watchAll") && show) {
          notifyWatch(
            show,
            requestId,
            old?.revision,
            action.type === "watchAll",
            (undo) => {
              void saveAction(undo).catch(() => {});
            },
          );
        } else if (action.type === "add" && show)
          toast.success(
            show.statusLabel === "planned"
              ? "Added to watchlist"
              : "Added to your shows",
          );
        else if (action.type === "undo")
          toast.success(
            action.quick ? "Watch history restored" : "Viewing removed",
          );
        if (
          [
            "add",
            "watchAll",
            "restore",
            "archive",
            "delete",
            "refresh",
            "collection",
            "edit",
            "import",
          ].includes(action.type) ||
          (action.type === "undo" && action.quick)
        )
          router.refresh();
        return show;
      } catch (e) {
        toast.error(
          e instanceof Error ? e.message : "Couldn’t save this show.",
        );
        throw e;
      } finally {
        writing.current = false;
        setBusy(false);
      }
    },
    [reload, update, router],
  );
  const detailReady = detail > 0 && ready === detail;
  return (
    <Context.Provider
      value={{
        ...data,
        loading: detail ? !detailReady : data.partial,
        busy,
        error: detailReady ? null : error,
        libraryError: detailReady ? error : null,
        settings,
        configure,
        refreshSchedules,
        reload,
        save,
        act: save,
      }}
    >
      <PersonArtworkProvider>
        <ShowsNavigation
          pathname={pathname}
          search={params.toString()}
          ready={!data.partial}
        >
          {children}
        </ShowsNavigation>
        {person > 0 && Number.isSafeInteger(person) && (
          <ShowPerson
            key={person}
            id={person}
            onClose={() => {
              const url = new URL(location.href);
              url.searchParams.delete("person");
              router.replace(url.pathname + url.search, { scroll: false });
            }}
          />
        )}
        {ready === detail && !data.partial && !error && <ShowAlerts />}
      </PersonArtworkProvider>
    </Context.Provider>
  );
}
