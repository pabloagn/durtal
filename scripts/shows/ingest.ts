/** A local API client. No database connection or raw archive uploads. */
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { crc32 } from "node:zlib";
import { config } from "dotenv";
import { openFileSource } from "@/lib/ebooks/ingest/source";
import { openZip } from "@/lib/ebooks/ingest/zip";
import { InspectorAttemptBudget } from "@/lib/ebooks/upload/inspector-resources";
import {
  retainInspectionText,
  withInspectionBudget,
} from "@/lib/ebooks/ingest/budget";
import {
  readBingers,
  planSeries,
  type BingersTables,
} from "@/lib/shows/bingers";
import type { ShowData, ShowLibrary } from "@/lib/shows/types";
import type { InterchangeDocument } from "@/lib/interchange/format";
import { filmDocument, filmRecord, missingMovies } from "./films";

async function archive(path: string) {
  const source = await openFileSource(path);
  try {
    return await withInspectionBudget(
      new InspectorAttemptBudget(),
      async () => {
        const zip = await openZip(source);
        try {
          const keys = ["library", "watches", "ratings", "lists"] as const;
          if (
            zip.directory?.entries !== keys.length ||
            zip.names.length !== keys.length ||
            !keys.every((key) => zip.entries.has(key + ".csv"))
          )
            throw Error("Expected the four CSV files in a Bingers ZIP.");
          const files = {} as BingersTables;
          for (const key of keys) {
            const name = key + ".csv";
            const meta = zip.entries.get(name)!;
            const bytes = await zip.bytes(name);
            if (
              bytes.length !== meta.uncompressedSize ||
              crc32(bytes) !== meta.crc32
            )
              throw Error("Damaged Bingers file " + name);
            retainInspectionText(bytes.length);
            files[key] = new TextDecoder("utf-8", { fatal: true }).decode(
              bytes,
            );
          }
          return readBingers(files);
        } finally {
          await zip.close();
        }
      },
    );
  } finally {
    await source.close();
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: "string" },
      apply: { type: "boolean" },
      "bulk-dates": { type: "boolean" },
      watching: { type: "boolean" },
    },
  });
  const port = Number(values.port);
  if (
    positionals.length !== 1 ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw Error(
      "Usage: pnpm shows:ingest FILE.zip --port PORT [--apply] [--bulk-dates] [--watching]",
    );
  const options = {
    bulkDates: !!values["bulk-dates"],
    watching: !!values.watching,
  };
  const entries = await archive(positionals[0]);
  const shows = entries.filter((e) => e.type === "show"),
    movies = entries.filter((e) => e.type === "movie");
  const base = "http://127.0.0.1:" + port + "/api/";
  // Auto-load local credentials only for the standard release port.
  if (movies.length && port === 3110)
    config({ path: [".env.local", ".env"], quiet: true });
  const apiToken = process.env.DURTAL_API_TOKEN;
  async function api<T>(route: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (route === "interchange/import") {
      if (!apiToken) throw Error("DURTAL_API_TOKEN is needed for films.");
      headers.Authorization = "Bearer " + apiToken;
    }
    // Retry only read-only GETs. After an ambiguous write, re-plan from what
    // actually reached the server instead of replaying a stale mutation.
    for (let i = 0; ; i++) {
      const r = await fetch(base + route, {
        method: body ? "POST" : "GET",
        body: JSON.stringify(body),
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(150000),
      });
      if (!body && [429, 502, 503, 504].includes(r.status) && i < 2) {
        await r.body?.cancel();
        await delay(3000 * (i + 1));
        continue;
      }
      if (
        r.status === 404 &&
        route === "interchange/export" &&
        (await r.json()).error === "No records to export."
      )
        return { records: [] } as T;
      if (!r.ok)
        throw Error(
          route +
            " returned " +
            r.status +
            ". Check the library and re-run the preview.",
        );
      return (await r.json()) as T;
    }
  }
  const readLibrary = () => api<ShowLibrary>("shows/library");
  const readFilms = async () =>
    movies.length
      ? (
          await api<InterchangeDocument>("interchange/export", {
            domains: ["film"],
          })
        ).records
      : [];
  const before = await readLibrary();
  const saved = new Map(before.shows.map((s) => [s.id, s]));
  const steps = [];
  let existing = 0,
    combined = 0,
    added = 0,
    undated = 0,
    newShows = 0;
  for (const entry of shows) {
    const prior = saved.get(entry.tmdb_id);
    const data =
      prior ?? (await api<ShowData>("shows/preview/" + entry.tmdb_id));
    const plan = planSeries(entry, data, prior, before.today, options);
    if (!prior) newShows++;
    existing += plan.existing;
    combined += plan.combined;
    added += plan.events.length;
    undated += plan.events.filter((e) => !e.watchedOn).length;
    if (plan.request)
      steps.push({ request: plan.request, events: plan.events });
    if (!prior) await delay(150);
    if (plan.request && steps.length % 25 === 0)
      console.log("Validated", steps.length, "series changes");
  }
  const records = [];
  for (const entry of missingMovies(movies, await readFilms())) {
    const token = process.env.TMDB_READ_ACCESS_TOKEN;
    if (!token)
      throw Error("TMDB_READ_ACCESS_TOKEN is needed to verify movies.");
    const r = await fetch(
      "https://api.themoviedb.org/3/movie/" + entry.tmdb_id,
      {
        headers: { Authorization: "Bearer " + token },
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!r.ok) throw Error("Could not check movie " + entry.tmdb_id);
    records.push(filmRecord(entry, await r.json()));
  }
  const document = filmDocument(records);
  async function importFilms(dryRun: boolean) {
    if (!records.length) return;
    const report = await api<{ dryRun: boolean; counts: { created: number } }>(
      "interchange/import",
      { policy: "fail", dryRun, document },
    );
    if (report.dryRun !== dryRun || report.counts.created !== records.length)
      throw Error("Check the film import report before continuing.");
  }
  await importFilms(true);
  console.log({
    shows: shows.length,
    newShows,
    updated: steps.length - newShows,
    newFilms: records.length,
    sourceWatches: shows.reduce((n, s) => n + s.watches.length, 0),
    existing,
    combined,
    added,
    undated,
  });
  if (!values.apply) return;
  let done = 0;
  for (const { request, events } of steps) {
    const id = request.action.id;
    try {
      const result = await api<ShowLibrary>("shows/library", request);
      const show = result.shows.find((s) => s.id === id);
      if (
        !show ||
        !events.every((e) =>
          show.log.events.some(
            (v) =>
              v.id === e.id &&
              v.episodeId === e.episodeId &&
              v.watchedOn === e.watchedOn,
          ),
        )
      )
        throw Error("Missing saved viewing");
    } catch (error) {
      console.error(
        "Stopped at TMDB " +
          id +
          ". Completed " +
          done +
          " series. Re-run to resume.",
      );
      throw error;
    }
    if (++done % 10 === 0) console.log("Verified", done, "of", steps.length);
    await delay(150);
  }
  await importFilms(false);
  const after = await readLibrary();
  for (const entry of shows) {
    const s = after.shows.find((v) => v.id === entry.tmdb_id);
    if (!s || planSeries(entry, s, s, after.today, options).request)
      throw Error("Incomplete import for " + entry.tmdb_id);
  }
  if (missingMovies(movies, await readFilms()).length)
    throw Error("Missing film after import");
  console.log("Verified all entries. No remaining changes.");
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Import failed");
  process.exitCode = 1;
});
