"use client";
import { useState, useRef } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionHeading } from "@/components/shared/section-heading";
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
    <section className="space-y-3">
      <SectionHeading title="Your data" />
      <p className="type-caption">
        A backup includes your reviews, lists, artwork choices and viewing
        history. Restoring adds missing shows using TMDB and keeps existing
        shows intact.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={running || !shows.length}
          onClick={() => download(false)}
        >
          <Download strokeWidth={1.5} />
          Back up
        </Button>
        <Button
          size="sm"
          disabled={running || !shows.length}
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
        <summary className="cursor-pointer text-xs text-fg-secondary">
          Importing from another tracker
        </summary>
        <p className="type-caption mt-2">
          Add each show first, then choose a CSV or TSV with columns for show or
          tmdb_id, season, episode and optionally watched_on (YYYY-MM-DD). Leave
          unknown dates blank. Ambiguous titles are skipped.
        </p>
      </details>
      {plan && !running && (
        <div className="space-y-2 text-sm">
          <p>
            {countLabel(plan.steps.length, "show")} ·{" "}
            {countLabel(plan.viewings, "viewing")} · {plan.skipped} already
            saved · {plan.unmatched} unmatched
          </p>
          <p className="type-caption line-clamp-3">
            {plan.steps.map((step) => step.title).join(" · ")}
          </p>
          <div className="flex gap-2">
            {plan.steps.length > 0 && (
              <Button variant="primary" disabled={busy} onClick={apply}>
                Confirm import
              </Button>
            )}
            <Button variant="ghost" onClick={() => setPlan(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {status && (
        <p className="type-caption" role="status">
          {status}
        </p>
      )}
    </section>
  );
}
