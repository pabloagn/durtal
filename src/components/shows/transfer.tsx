"use client";
import { useState, useRef } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { countLabel } from "@/lib/utils/format";
import { downloadBlob } from "@/lib/utils/download-blob";
import {
  exportShows,
  exportViewings,
  planImport,
  type ImportPlan,
} from "@/lib/shows/transfer";
import { useShows } from "./provider";

export function ShowTransfer() {
  const { shows, today, collections, busy, save } = useShows();
  const file = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [status, setStatus] = useState("");
  const [running, setRunning] = useState(false);
  function download(csv: boolean) {
    try {
      const data = csv
        ? exportViewings(shows)
        : exportShows({ shows, collections });
      downloadBlob(
        new Blob([data], {
          type: csv ? "text/csv;charset=utf-8" : "application/json",
        }),
        "durtal-shows-" + today + (csv ? ".csv" : ".json"),
      );
    } catch {
      setStatus("Couldn’t export your library. Reload and try again.");
    }
  }
  async function preview(f: File) {
    setPlan(null);
    setStatus("");
    if (f.size > 16 * 1024 * 1024) {
      setStatus("Choose a file smaller than 16 MB.");
      return;
    }
    try {
      setPlan(planImport(await f.text(), shows, today));
    } catch (e) {
      setStatus(
        e instanceof Error && !(e instanceof SyntaxError)
          ? e.message
          : "This file couldn’t be read. Check the format and try again.",
      );
    }
  }
  async function apply() {
    if (!plan || running) return;
    setRunning(true);
    let completed = 0;
    try {
      for (const step of plan.steps) {
        setStatus(
          "Importing " +
            step.title +
            " (" +
            (completed + 1) +
            " of " +
            plan.steps.length +
            ")",
        );
        await save(step.action);
        completed++;
      }
      setStatus("Imported " + countLabel(completed, "show") + ".");
    } catch {
      setStatus(
        "Stopped at " +
          plan.steps[completed].title +
          ". " +
          countLabel(completed, "show") +
          " saved. Import the file again to continue.",
      );
    } finally {
      setRunning(false);
      setPlan(null);
    }
  }
  return (
    <section className="@container space-y-2">
      <h3 className="type-group-title">Your data</h3>
      <p className="text-xs text-fg-secondary">
        A backup includes your reviews, lists, artwork choices and viewing
        history. Restoring adds missing shows using TMDB and keeps existing
        shows intact.
      </p>
      <div className="grid gap-2 pt-1 @min-[21rem]:grid-cols-3">
        <Button
          size="sm"
          disabled={busy || running || !shows.length}
          onClick={() => download(false)}
        >
          <Download strokeWidth={1.5} />
          Back up
        </Button>
        <Button
          size="sm"
          disabled={busy || running || !shows.length}
          onClick={() => download(true)}
        >
          History CSV
        </Button>
        <Button
          size="sm"
          disabled={running}
          onClick={() => file.current?.click()}
        >
          <Upload strokeWidth={1.5} />
          Import
        </Button>
        <input
          ref={file}
          type="file"
          hidden
          aria-label="Import shows"
          accept=".json,.csv,.tsv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void preview(f);
          }}
        />
      </div>
      <details>
        <summary className="cursor-pointer py-1 text-xs text-fg-secondary hover:text-fg-primary pointer-coarse:py-3">
          Importing from another tracker
        </summary>
        <p className="mt-1 text-xs text-fg-secondary">
          Add each show first, then choose a CSV or TSV with columns for show or
          tmdb_id, season, episode and optionally watched_on (YYYY-MM-DD). Leave
          unknown dates blank. Ambiguous titles are skipped.
        </p>
      </details>
      {plan && !running && (
        <div className="space-y-3 rounded-sm border border-glass-border bg-bg-primary/80 p-3 text-xs">
          <p className="grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums @min-[29rem]:grid-cols-[repeat(4,auto)]">
            <span>{countLabel(plan.steps.length, "show")}</span>
            <span>{countLabel(plan.viewings, "viewing")}</span>
            <span>{plan.skipped} already saved</span>
            <span>{plan.unmatched} unmatched</span>
          </p>
          {plan.steps.length > 0 && (
            <p className="max-h-32 overflow-y-auto text-fg-secondary [overflow-wrap:anywhere]">
              {plan.steps.map((step) => step.title).join(" · ")}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setPlan(null)}>
              Cancel
            </Button>
            {plan.steps.length > 0 && (
              <Button variant="primary" disabled={busy} onClick={apply}>
                Confirm import
              </Button>
            )}
          </div>
        </div>
      )}
      {status && (
        <p
          className="rounded-sm border border-glass-border p-3 text-xs [overflow-wrap:anywhere]"
          role="status"
        >
          {status}
        </p>
      )}
    </section>
  );
}
