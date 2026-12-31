"use client";

import { memo, useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { RatingInput, RatingStars } from "@/components/shared/rating";
import { CapAligned } from "@/components/shared/cap-aligned";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { FadeImage } from "@/components/shared/fade-image";
import { toast } from "@/lib/notifications/toast";
import { showImage } from "@/lib/shows/image";
import type { ArtworkFrame, Show, ShowAction } from "@/lib/shows/types";
import { defaultFrame, sameFrame, type ArtKind } from "@/lib/shows/artwork";
import { ArtworkPreview } from "./artwork-preview";
import { useShows } from "./provider";
import { displayDate } from "./common";

type EditorProps = { show: Show; onClose: () => void };
export interface ReviewTarget {
  key: string;
  label: string;
}

export function ReviewEditor({
  show,
  target,
  onClose,
}: EditorProps & { target: ReviewTarget }) {
  const { act, busy } = useShows();
  const original = show.reviews[target.key];
  const initialRating =
    target.key === "show" ? show.rating : (original?.rating ?? null);
  const [rating, setRating] = useState(initialRating);
  const [review, setReview] = useState(original?.review ?? "");
  const history = show.ratings.filter((r) => r.key === target.key).reverse();
  const dirty = review !== (original?.review ?? "") || rating !== initialRating;
  async function save() {
    try {
      await act({
        type: "review",
        id: show.id,
        key: target.key,
        rating,
        review: review.trim(),
      });
      onClose();
    } catch {
      /* Keep the draft on error. */
    }
  }
  return (
    <Dialog
      open
      title="Rate and review"
      onClose={onClose}
      description={target.label}
      dirty={dirty}
      onSave={save}
    >
      <div className="space-y-4">
        <div data-autofocus="" className="pointer-coarse:py-2.5">
          <RatingInput
            value={rating}
            onChange={setRating}
            size={16}
            label={"Your rating for " + target.label}
          />
        </div>
        <Textarea
          label="Review"
          rows={5}
          maxLength={10000}
          value={review}
          onChange={(e) => setReview(e.target.value)}
        />
        {history.length > 0 && (
          <details>
            <summary className="cursor-pointer text-xs text-fg-secondary pointer-coarse:py-3">
              Rating history ({history.length})
            </summary>
            <ul className="mt-2 max-h-52 divide-y divide-glass-border overflow-y-auto rounded-sm border border-glass-border">
              {history.map((entry, index) => (
                <li
                  key={index}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-xs"
                >
                  <span>{displayDate(entry.at.slice(0, 10))}</span>
                  {entry.rating === null ? (
                    "Cleared"
                  ) : (
                    <RatingStars value={entry.rating} />
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <DialogFooter>
        <Button data-dismiss variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!dirty} busy={busy} onClick={save}>
          Save review
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

type ArtChoice = { path: string | null; frame: ArtworkFrame };

export function ArtPicker({
  show,
  onClose,
  initial,
}: EditorProps & { initial: ArtKind }) {
  const { act, busy } = useShows();
  const [kind, setKind] = useState(initial);
  const [original] = useState<Record<ArtKind, ArtChoice>>(() => ({
    poster: {
      path: show.customPoster ?? null,
      frame: show.posterFrame ?? defaultFrame("poster"),
    },
    backdrop: {
      path: show.customBackdrop ?? null,
      frame: show.backdropFrame ?? defaultFrame("backdrop"),
    },
  }));
  const [draft, setDraft] = useState(original);
  const fallback =
    kind === "poster" ? show.defaultPoster : show.defaultBackdrop;
  const defaultPath = fallback === undefined ? show[kind] : fallback;
  const current = draft[kind].path ?? defaultPath;
  const changes: Extract<ShowAction, { type: "edit" }> = {
    type: "edit",
    id: show.id,
  };
  let dirty = false;
  for (const field of ["poster", "backdrop"] as const) {
    const { path, frame } = draft[field];
    const changedImage = original[field].path !== path;
    if (changedImage) changes[field] = path;
    if (changedImage || !sameFrame(original[field].frame, frame)) {
      changes[`${field}Frame`] = sameFrame(frame, defaultFrame(field))
        ? null
        : frame;
      dirty = true;
    }
  }
  function update(choice: ArtChoice) {
    setDraft((previous) => ({ ...previous, [kind]: choice }));
  }
  const choose = useCallback(
    (path: string | null) => {
      setDraft((previous) => ({
        ...previous,
        [kind]:
          path === original[kind].path
            ? original[kind]
            : { path, frame: defaultFrame(kind) },
      }));
    },
    [kind, original],
  );
  async function save() {
    if (busy || !dirty) return;
    try {
      await act(changes);
      toast.success("Artwork saved");
      onClose();
    } catch {
      // Leave the draft in place for a retry. The provider explains failures.
    }
  }
  return (
    <Dialog
      open
      title="Choose artwork"
      description={show.title}
      className="max-w-4xl"
      onClose={onClose}
      dirty={dirty}
      onSave={save}
    >
      <div className="@container mb-4 flex items-center justify-between gap-2">
        <SegmentedControl
          options={[
            { value: "poster", label: "Posters" },
            { value: "backdrop", label: "Backdrops" },
          ]}
          value={kind}
          onChange={setKind}
          ariaLabel="Artwork"
          fill
          disabled={busy}
        />
        <Button
          variant="ghost"
          aria-label="Use default"
          data-tooltip="Use default"
          className="-mr-3"
          disabled={
            busy ||
            (draft[kind].path === null &&
              sameFrame(draft[kind].frame, defaultFrame(kind)))
          }
          onClick={() => update({ path: null, frame: defaultFrame(kind) })}
        >
          <RotateCcw strokeWidth={1.5} />
          <span className="hidden @min-[20rem]:inline">Use default</span>
          <span className="@min-[20rem]:hidden">Default</span>
        </Button>
      </div>
      {current && (
        <ArtworkPreview
          key={kind + current}
          path={current}
          kind={kind}
          frame={draft[kind].frame}
          disabled={busy}
          onChange={(frame) => update({ ...draft[kind], frame })}
        />
      )}
      <ArtworkChoices
        key={kind}
        show={show}
        kind={kind}
        current={current}
        defaultPath={defaultPath}
        busy={busy}
        choose={choose}
      />
      <DialogFooter>
        <Button data-dismiss variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!dirty} busy={busy} onClick={save}>
          Save artwork
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// A long-running series can have hundreds of posters. Keep them out of the
// pointer-move and zoom-slider render path.
const ArtworkChoices = memo(function ArtworkChoices({
  show,
  kind,
  current,
  defaultPath,
  busy,
  choose,
}: {
  show: Show;
  kind: ArtKind;
  current: string | null;
  defaultPath: string | null;
  busy: boolean;
  choose: (path: string | null) => void;
}) {
  const paths = [
    ...new Set(
      [
        show[kind],
        defaultPath,
        ...(kind === "poster" ? show.posters : show.backdrops),
      ].filter((p): p is string => !!p && !!showImage(p)),
    ),
  ];
  return paths.length > 0 && (paths.length > 1 || !defaultPath) ? (
    <div className="mt-4">
      <HorizontalCarousel
        title={kind === "poster" ? "Posters" : "Backdrops"}
        count={paths.length}
        as="h3"
      >
        {paths.map((path, i) => {
          const selected = path === current;
          const label =
            (selected ? "Current " : "Choose ") + kind + " " + (i + 1);
          return (
            <button
              key={path}
              aria-label={label}
              data-tooltip={label}
              aria-pressed={selected}
              disabled={busy}
              tabIndex={selected || (!current && i === 0) ? 0 : -1}
              onKeyDown={(event) => {
                const moves: Record<string, number> = {
                  ArrowRight: i + 1,
                  ArrowLeft: i - 1,
                  Home: 0,
                  End: paths.length - 1,
                };
                const next = moves[event.key];
                if (typeof next !== "number") return;
                event.preventDefault();
                const row = event.currentTarget.parentElement;
                const index = (next + paths.length) % paths.length;
                row?.querySelectorAll("button")[index]?.focus();
                if (paths[index] !== current)
                  choose(paths[index] === defaultPath ? null : paths[index]);
              }}
              onClick={() => {
                if (!selected) choose(path === defaultPath ? null : path);
              }}
              className={
                "relative shrink-0 snap-start overflow-hidden rounded-sm bg-bg-tertiary transition-shadow hover:ring-2 hover:ring-accent-primary " +
                (kind === "poster"
                  ? "aspect-[2/3] w-16 sm:w-20"
                  : "aspect-video w-36 sm:w-48") +
                (selected ? " ring-2 ring-action-fill" : "")
              }
            >
              <FadeImage
                src={showImage(path, kind === "poster" ? "small" : "poster")}
                alt=""
                loading="lazy"
                className="h-full w-full object-contain"
                fallback={
                  <span className="block p-2 text-micro text-fg-secondary [overflow-wrap:anywhere]">
                    No image
                  </span>
                }
              />
              {selected && (
                <span className="glass-chip absolute right-1 top-1 rounded-sm p-1">
                  <Check className="size-4" strokeWidth={1.5} />
                </span>
              )}
            </button>
          );
        })}
      </HorizontalCarousel>
    </div>
  ) : (
    !current && (
      <p className="rounded-sm border border-glass-border p-4 text-center text-xs text-fg-secondary">
        No {kind} images available.
      </p>
    )
  );
});

export function Organise({ show, onClose }: EditorProps) {
  const { collections, shows, act, busy } = useShows();
  const [original] = useState(show);
  const [notes, setNotes] = useState(show.notes);
  const [tags, setTags] = useState(show.tags);
  const [newTag, setNewTag] = useState("");
  const [newList, setNewList] = useState("");
  const [ids, setIds] = useState(show.collectionIds);
  const options = [...new Set(shows.flatMap((s) => s.tags))]
    .filter(
      (t) =>
        !tags.includes(t) &&
        t.toLocaleLowerCase().includes(newTag.trim().toLocaleLowerCase()),
    )
    .slice(0, 8);
  const together = (next: string) => [
    ...new Set([
      ...tags,
      ...next
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    ]),
  ];
  const selectionsChanged = (a: string[], b: string[]) =>
    a.length !== b.length || a.some((v) => !b.includes(v));
  const tagsChanged = selectionsChanged(together(newTag), original.tags);
  const listsChanged = selectionsChanged(ids, original.collectionIds);
  const dirty =
    notes !== original.notes || !!newList.trim() || listsChanged || tagsChanged;
  async function save() {
    try {
      await act({
        type: "edit",
        id: show.id,
        notes: notes !== original.notes ? notes.trim() : undefined,
        ...(tagsChanged
          ? { tags: together(newTag), originalTags: original.tags }
          : {}),
        ...(listsChanged
          ? {
              collectionIds: ids,
              originalCollectionIds: original.collectionIds,
            }
          : {}),
        newCollection: newList.trim() || undefined,
      });
      onClose();
    } catch {
      /* Keep the draft on error. */
    }
  }
  return (
    <Dialog
      open
      title="Organise show"
      description={show.title}
      onClose={onClose}
      dirty={dirty}
      onSave={save}
    >
      <div className="space-y-6">
        <section>
          <h3 className="type-label mb-1.5">Collections</h3>
          {!!collections.length && (
            <div
              data-autofocus=""
              className="mb-2 max-h-52 overflow-y-auto rounded-sm border border-glass-border bg-bg-primary/80 p-1"
            >
              {collections.map((c) => (
                <label
                  key={c.id}
                  className="flex min-h-8 cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-xs hover:bg-bg-tertiary focus-within:bg-bg-tertiary has-checked:bg-selection-bg pointer-coarse:min-h-11"
                >
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-accent-primary"
                    checked={ids.includes(c.id)}
                    onChange={(e) =>
                      setIds(
                        e.target.checked
                          ? [...ids, c.id]
                          : ids.filter((id) => id !== c.id),
                      )
                    }
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {c.name}
                  </span>
                </label>
              ))}
            </div>
          )}
          <Input
            aria-label="New collection"
            maxLength={120}
            placeholder="New collection name"
            value={newList}
            onChange={(e) => setNewList(e.target.value)}
          />
        </section>
        <section>
          <div className="flex items-end gap-2">
            <Input
              containerClassName="min-w-0 flex-1"
              label="Tags"
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              maxLength={80}
              placeholder="Type a tag"
              onKeyDown={(e) => {
                if (
                  (e.key === "Enter" || e.key === ",") &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  setTags(together(newTag));
                  setNewTag("");
                }
              }}
            />
            <Button
              disabled={!newTag.trim()}
              onClick={() => {
                setTags(together(newTag));
                setNewTag("");
              }}
            >
              <Plus strokeWidth={1.5} />
              Add
            </Button>
          </div>
          {(tags.length > 0 || options.length > 0) && (
            <div className="mt-2 flex flex-wrap gap-1">
              {tags.map((t) => (
                <button
                  key={t}
                  aria-label={"Remove tag " + t}
                  aria-pressed
                  data-on=""
                  className="row-chip show-chip"
                  onClick={() => setTags(tags.filter((tag) => tag !== t))}
                >
                  <span className="flex min-w-0 items-start gap-1 text-left">
                    <span className="min-w-0">{t}</span>
                    <CapAligned height={12}>
                      <X className="size-3" strokeWidth={1.5} />
                    </CapAligned>
                  </span>
                </button>
              ))}
              {options.map((t) => (
                <button
                  key={t}
                  className="row-chip show-chip"
                  aria-label={"Add tag " + t}
                  onClick={() => {
                    setTags([...tags, t]);
                    setNewTag("");
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </section>
        <Textarea
          label="Private notes"
          rows={4}
          value={notes}
          maxLength={10000}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <DialogFooter>
        <Button data-dismiss variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" busy={busy} disabled={!dirty} onClick={save}>
          Save changes
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export function RemoveShow({ show, onClose }: EditorProps) {
  const { act, busy } = useShows();
  const router = useRouter();
  const permanent = show.archived;
  const [confirmation, setConfirmation] = useState("");
  async function remove() {
    try {
      await act({ type: permanent ? "delete" : "archive", id: show.id });
      onClose();
      router.replace("/shows?view=library");
      if (!permanent)
        toast.success(show.title + " removed", {
          action: {
            label: "Undo",
            onClick: () => {
              void act({ type: "restore", id: show.id }).catch(() => {});
            },
          },
        });
    } catch {
      /* Only navigate on success. */
    }
  }
  return (
    <Dialog
      open
      title={permanent ? "Delete permanently?" : "Remove from library?"}
      onClose={onClose}
      className="max-w-md"
      expandable={false}
    >
      <p className="text-sm [overflow-wrap:anywhere]">
        {permanent
          ? "This permanently deletes your viewing history, reviews, ratings and artwork choices for " +
            show.title +
            "."
          : "You can add " +
            show.title +
            " again at any time. Your history, ratings, notes and artwork will be kept."}
      </p>
      {permanent && (
        <div className="mt-4">
          <Input
            label="Type the show title to confirm"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
        </div>
      )}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="danger"
          busy={busy}
          disabled={permanent && confirmation !== show.title}
          onClick={remove}
        >
          {permanent ? "Delete permanently" : "Remove show"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
