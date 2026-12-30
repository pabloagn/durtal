"use client";

import { useEffect } from "react";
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

export function ShowAlerts() {
  const { shows, today, settings, loading, busy, refreshSchedules } =
    useShows();
  useEffect(() => {
    if (loading || busy || !today || document.hidden) return;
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
      const ids = updates
        ? changedSchedules(shows, settings, updates).filter(
            (id) => state.refreshed?.[id] !== today,
          )
        : [];
      if (updates) {
        state.checked = stamp;
        state.refreshed ??= {};
        for (const id of ids) state.refreshed[id] = today;
      }
      write(state);
      if (ids.length) void refreshSchedules(ids);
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
    if (update().checked === stamp || !query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (read().checked === stamp) return;
      try {
        const response = await fetch("/api/shows/alerts?" + query, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (response.ok) {
          const updates: AlertUpdates = await response.json();
          if (!controller.signal.aborted && !document.hidden) update(updates);
        }
      } catch {
        /* The inbox and saved air dates still work offline. */
      }
    }, 500);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [shows, today, settings, loading, busy, refreshSchedules]);
  return null;
}
