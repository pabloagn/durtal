"use client";

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { BackLink } from "@/components/shared/back-link";

const titles = new Map([
  ["library", "library"],
  ["watchlist", "watchlist"],
  ["calendar", "calendar"],
  ["diary", "diary"],
  ["discover", "Discover"],
  ["next", "Up next"],
]);

export function showsOrigin(search: string) {
  const params = new URLSearchParams(search);
  params.delete("person");
  params.delete("focus");
  const view = params.get("view") ?? (params.has("q") ? "discover" : "");
  return {
    href: params.size ? "/shows?" + params : "/shows",
    label: titles.get(view) ?? "shows",
  };
}

const Origin = createContext(showsOrigin(""));

/** The persistent Shows layout owns the last list, so following a chain of
 * related series keeps the original search, sort, page and scroll position. */
export function ShowsNavigation({
  children,
  pathname,
  search,
  ready,
}: {
  children: ReactNode;
  pathname: string;
  search: string;
  ready: boolean;
}) {
  const [lastSearch, setLastSearch] = useState("");
  if (pathname === "/shows" && lastSearch !== search) setLastSearch(search);
  const saved = useRef<{ href: string; top: number } | null>(null);
  useLayoutEffect(() => {
    // The persistent layout spans the viewport. Next can otherwise retain
    // the grid's scroll offset midway down a newly opened series.
    if (pathname.startsWith("/shows/tmdb-") && !location.hash)
      window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);
  useLayoutEffect(() => {
    if (pathname !== "/shows" || !ready) return;
    const next = showsOrigin(search);
    const prior = saved.current;
    saved.current = null;
    const track = (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      const link =
        event.target instanceof Element ? event.target.closest("a") : null;
      if (link?.pathname.startsWith("/shows/tmdb-") && link.target !== "_blank")
        saved.current = { href: next.href, top: window.scrollY };
    };
    document.addEventListener("click", track, true);
    let observer: ResizeObserver | undefined;
    let frame = 0;
    let timer = 0;
    const stop = () => {
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
    if (prior?.href === next.href && prior.top && !location.hash) {
      // Discover results may arrive after the navigation finishes.
      const restore = () => {
        if (
          document.documentElement.scrollHeight <
          prior.top + window.innerHeight
        )
          return;
        window.scrollTo({ top: prior.top, behavior: "instant" });
        stop();
      };
      observer = new ResizeObserver(restore);
      observer.observe(document.body);
      frame = window.requestAnimationFrame(restore);
      timer = window.setTimeout(stop, 3000);
      window.addEventListener("wheel", stop, { passive: true });
      window.addEventListener("touchstart", stop, { passive: true });
      window.addEventListener("keydown", stop);
    }
    return () => {
      stop();
      document.removeEventListener("click", track, true);
    };
  }, [pathname, search, ready]);
  return <Origin.Provider value={showsOrigin(lastSearch)}>{children}</Origin.Provider>;
}

export function BackToShows() {
  const { href, label } = useContext(Origin);
  return <BackLink href={href}>Back to {label}</BackLink>;
}
