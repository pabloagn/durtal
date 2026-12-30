"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { ShowRegion } from "./common";
import { ShowAttribution } from "./attribution";
import { Switch } from "@/components/ui/switch";
import { SectionHeading } from "@/components/shared/section-heading";
import type { ShowSettings } from "@/lib/shows/types";
import { useShows } from "./provider";

const Transfer = dynamic(() =>
  import("./transfer").then((m) => m.ShowTransfer),
);
const alerts = [
  ["episodes", "New episodes"],
  ["premieres", "Series and season premieres"],
  ["announcements", "New season announcements"],
  ["changes", "Renewals, finales and cancellations"],
  ["watchlist", "Include my watchlist"],
  ["actors", "New shows with favourite actors"],
] as const;

function Toggle({
  setting,
  label,
}: {
  setting: Exclude<keyof ShowSettings, "region">;
  label: string;
}) {
  const { settings, configure } = useShows();
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 text-sm">
      <label
        htmlFor={"shows-" + setting}
        className="flex-1 cursor-pointer py-2"
      >
        {label}
      </label>
      <Switch
        id={"shows-" + setting}
        checked={settings[setting]}
        onCheckedChange={(value) => configure({ [setting]: value })}
        aria-label={label}
      />
    </div>
  );
}
export function ShowPreferences() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        aria-label="Show settings"
        size="sm"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal strokeWidth={1.5} />
        Settings
      </Button>
      {open && (
        <Dialog
          open
          title="Show settings"
          onClose={() => setOpen(false)}
          className="max-w-xl"
        >
          <div className="space-y-6">
            <section className="space-y-2">
              <ShowRegion label="Where you watch" />
              <Toggle
                setting="spoilers"
                label="Hide spoilers for unwatched episodes"
              />
            </section>
            <section>
              <SectionHeading title="Notifications" />
              <p className="type-caption mt-1 mb-2">
                Schedules update when you visit Shows. Choose which alerts reach
                your inbox on this device.
              </p>
              <div className="divide-y divide-glass-border">
                {alerts.map(([setting, label]) => (
                  <Toggle key={setting} setting={setting} label={label} />
                ))}
              </div>
            </section>
            <Transfer />
            <section>
              <SectionHeading title="Credits" />
              <ShowAttribution />
            </section>
          </div>
          <DialogFooter>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </>
  );
}
