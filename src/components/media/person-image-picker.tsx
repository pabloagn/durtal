"use client";

import { useState } from "react";
import { Check, ImagePlus, SlidersHorizontal } from "lucide-react";
import { FadeImage } from "@/components/shared/fade-image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { useLookup } from "@/hooks/use-show-lookup";
import { showImage } from "@/lib/shows/image";
import type { PersonData, SavedPerson } from "@/lib/shows/types";

type Slot = "poster" | "background";

interface ArtworkChoice {
  personId: number;
  busy: boolean;
  onChoose: (src: string) => void;
}

/** A remote default is not an editable media entry. Only bring the original
 * into the owner's library when they explicitly ask to work with it. */
export function DefaultPortrait({ personId, busy, onChoose }: ArtworkChoice) {
  const { data, error } = useLookup<{ durtal?: SavedPerson }>(
    "/api/shows/person/" + personId + "?art=1",
  );
  if (!data && !error)
    return (
      <p className="py-3 text-sm text-fg-secondary" role="status">
        Loading portrait…
      </p>
    );
  const source = data?.durtal;
  const original = showImage(source?.photo, "original");
  const preview = source?.portrait || showImage(source?.photo, "portrait");
  if (!preview)
    return <p className="py-3 text-sm text-fg-secondary">No saved poster</p>;
  return (
    <div className="flex items-center gap-4">
      <div className="aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-sm bg-bg-tertiary grayscale">
        <FadeImage
          src={preview}
          alt=""
          className="protected-image size-full object-cover"
        />
      </div>
      <div className="min-w-0 space-y-2">
        <p className="text-sm text-fg-secondary">
          {source?.portrait ? "Current portrait" : "Default portrait"}
        </p>
        {!source?.portrait && original && (
          <Button type="button" busy={busy} onClick={() => onChoose(original)}>
            <SlidersHorizontal strokeWidth={1.5} aria-hidden="true" />
            Save and adjust
          </Button>
        )}
      </div>
    </div>
  );
}

function choices(data: PersonData, slot: Slot) {
  if (slot === "poster")
    return (data.portraits ?? []).map(({ path, width, height }, index) => ({
      path,
      label:
        width && height ? width + " × " + height : "Portrait " + (index + 1),
    }));

  // TMDB supplies portraits for a person, and backdrops for the productions
  // they worked on. Never present a film or series as a photo of the person.
  const backdrops = new Map<string, string>();
  for (const { backdrop, title, year } of data.credits) {
    if (backdrop && !backdrops.has(backdrop))
      backdrops.set(backdrop, year ? title + " (" + year + ")" : title);
  }
  return Array.from(backdrops, ([path, label]) => ({ path, label }));
}

export function PersonImagePicker({
  personId,
  slot,
  name,
  busy,
  onChoose,
  onClose,
}: ArtworkChoice & {
  slot: Slot;
  name: string;
  onClose: () => void;
}) {
  const { data, error, retry } = useLookup<PersonData>(
    "/api/shows/person/" + personId,
  );
  const [selection, setSelection] = useState("");
  const [failed, setFailed] = useState(() => new Set<string>());
  const [limit, setLimit] = useState(24);
  const portrait = slot === "poster";
  const options = data ? choices(data, slot) : [];
  const original = showImage(selection, "original");
  const close = () => {
    if (!busy) onClose();
  };
  const unavailable = error || data?.unavailable;
  return (
    <Dialog
      open
      title={portrait ? "Choose a portrait" : "Choose a background"}
      description={portrait ? name : "From the film and TV credits of " + name}
      onClose={close}
      className="max-w-3xl"
    >
      {unavailable ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-fg-secondary">
            {error || "TMDB images are temporarily unavailable."}
          </p>
          <Button onClick={retry}>Try again</Button>
        </div>
      ) : !data ? (
        <p role="status" className="text-sm text-fg-secondary">
          Loading images…
        </p>
      ) : !options.length ? (
        <p className="text-sm text-fg-secondary">
          {portrait
            ? "No portraits are available."
            : "No backgrounds are available for these credits."}{" "}
          You can still upload an image or add one by URL.
        </p>
      ) : (
        <>
          <div
            className={
              portrait
                ? "grid grid-cols-2 items-start gap-3 sm:grid-cols-4"
                : "grid grid-cols-1 items-start gap-3 min-[440px]:grid-cols-2 sm:grid-cols-3"
            }
          >
            {options.slice(0, limit).map(({ path, label }, i) => {
              const selected = selection === path;
              return (
                <button
                  key={path}
                  type="button"
                  className="group min-w-0 rounded-sm text-left"
                  aria-label={
                    portrait && !label.startsWith("Portrait ")
                      ? "Portrait " + (i + 1) + " · " + label
                      : label
                  }
                  aria-pressed={selected}
                  disabled={busy || failed.has(path)}
                  onClick={() => setSelection(path)}
                >
                  <span
                    className={
                      "relative block overflow-hidden rounded-sm bg-bg-tertiary " +
                      (portrait ? "aspect-[2/3] " : "aspect-video ") +
                      (selected
                        ? "ring-2 ring-accent-primary"
                        : "group-hover:ring-1 group-hover:ring-fg-secondary")
                    }
                  >
                    <FadeImage
                      alt=""
                      src={showImage(
                        path,
                        portrait ? "portrait" : "backdropPreview",
                      )}
                      loading="lazy"
                      decoding="async"
                      className="protected-image size-full object-cover grayscale"
                      onError={() => {
                        setFailed((old) => new Set(old).add(path));
                        setSelection((old) => (old === path ? "" : old));
                      }}
                      fallback={
                        <span className="absolute inset-0 grid place-items-center text-xs text-fg-secondary">
                          Unavailable
                        </span>
                      }
                    />
                    {selected && (
                      <span className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-action-fill text-action-fg">
                        <Check
                          className="size-4"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </span>
                    )}
                  </span>
                  <span className="mt-1.5 block text-xs tabular-nums text-fg-secondary [overflow-wrap:anywhere]">
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
          {limit < options.length && (
            <Button
              className="mt-4"
              disabled={busy}
              onClick={() => setLimit((n) => n + 24)}
            >
              Show more
            </Button>
          )}
        </>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
        {!unavailable && options.length > 0 && (
          <Button
            type="button"
            variant="primary"
            disabled={!original}
            busy={busy}
            onClick={() => onChoose(original)}
          >
            <ImagePlus aria-hidden="true" strokeWidth={1.5} />
            {portrait ? "Use as poster" : "Use as background"}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}
