"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getEntries, record } from "@/lib/notifications/history";
import {
  alertCheck,
  changedSchedules,
  emptyAlerts,
  showAlerts,
  type AlertHistory,
  type AlertUpdates,
} from "@/lib/shows/alerts";
import { showHref } from "./common";
import { useShows } from "./provider";

const key = "durtal.shows.alerts.1";
let memory: AlertHistory | undefined;

function read(): AlertHistory {
  if (memory) return memory;
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return emptyAlerts();
  }
  if (!raw) return emptyAlerts();
  try {
    const value: AlertHistory = JSON.parse(raw);
    if (
      Object.values(value.series).every(
        (s) =>
          typeof s.status === "string" &&
          typeof s.savedStatus === "string" &&
          Number.isInteger(s.season) &&
          Array.isArray(s.seen),
      ) &&
      Object.values(value.actors).every(Array.isArray)
    )
      return value;
  } catch {
    /* Discard an unreadable baseline. */
  }
  return emptyAlerts();
}

function write(state: AlertHistory) {
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    memory = state;
  }
}

function subscribeVisibility(notify: () => void) {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}

export function ShowAlerts() {
  const { shows, today, settings, loading, busy, refreshSchedules } =
    useShows();
  // A 304 keeps the original shows array. Foreground visits must still retry
  // an interrupted check, without invalidating the whole library to do it.
  const visible = useSyncExternalStore(
    subscribeVisibility,
    () => !document.hidden,
    () => false,
  );
  useEffect(() => {
    if (loading || busy || !today || !visible || document.hidden) return;
    const query = alertCheck(shows, settings);
    const stamp = today + "?" + query;
    function update(updates?: AlertUpdates) {
      const { state, notices } = showAlerts(
        shows,
        settings,
        today,
        read(),
        updates,
      );
      write(state);
      for (const { id, title, description, showId } of notices) {
        if (!getEntries().some((n) => n.id === id))
          record({
            id,
            title,
            description,
            kind: "info",
            link: { href: showHref({ id: showId }), label: "Open show" },
          });
      }
      return state;
    }
    // Retry on a later visible visit, at most twice a day. A local refresh
    // can re-render this component before the sync promise settles.
    function ready(state: AlertHistory) {
      if (state.checked === stamp) return false;
      const attempt = state.attempt;
      return (
        attempt?.stamp !== stamp ||
        (attempt.count < 3 && attempt.retryAt <= Date.now())
      );
    }
    if (!ready(update()) || !query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const prior = read();
      if (!ready(prior) || document.hidden) return;
      const count =
        prior.attempt?.stamp === stamp ? prior.attempt.count + 1 : 1;
      const attempt = {
        stamp,
        count,
        retryAt: Date.now() + (count === 1 ? 5 : 30) * 60_000,
      };
      try {
        const response = await fetch("/api/shows/alerts?" + query, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Schedule check unavailable");
        const updates: AlertUpdates = await response.json();
        if (controller.signal.aborted || document.hidden || !ready(read()))
          return;
        const state = update(updates);
        const ids = changedSchedules(shows, settings, updates).filter(
          (id) => state.refreshed?.[id] !== today,
        );
        write({ ...state, attempt });
        const synced = ids.length ? await refreshSchedules(ids) : [];
        // Preserve any new observations made by the reload or another tab.
        const latest = read();
        if (latest.attempt?.stamp !== stamp || latest.attempt.count !== count)
          return;
        latest.refreshed ??= {};
        for (const id of synced) latest.refreshed[id] = today;
        if (
          !updates.partial &&
          ids.every((id) => latest.refreshed?.[id] === today)
        ) {
          latest.checked = stamp;
          delete latest.attempt;
        }
        write(latest);
      } catch {
        // Navigating away before receiving a response costs no retry.
        if (!controller.signal.aborted && ready(read()))
          write({ ...read(), attempt });
      }
    }, 500);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [shows, today, settings, loading, busy, refreshSchedules, visible]);
  return null;
}
