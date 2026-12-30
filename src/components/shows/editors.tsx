"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { RatingInput, RatingStars } from "@/components/shared/rating";
import { FadeImage } from "@/components/shared/fade-image";
import { SectionHeading } from "@/components/shared/section-heading";
import { toast } from "@/lib/notifications/toast";
import { showImage } from "@/lib/shows/image";
import type { Show } from "@/lib/shows/types";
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
        <RatingInput
          value={rating}
          onChange={setRating}
          size={16}
          label={"Your rating for " + target.label}
        />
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
            <ul className="max-h-52 divide-y divide-glass-border overflow-y-auto">
              {history.map((entry, index) => (
                <li
                  key={index}
                  className="flex items-center justify-between gap-3 py-2 text-xs"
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

export function ArtPicker({
  show,
  onClose,
  initial,
}: EditorProps & { initial: "poster" | "backdrop" }) {
  const { act, busy } = useShows();
  const [kind, setKind] = useState(initial);
  const [picked, setPicked] = useState<string | null>();
  const paths = [
    ...new Set(
      [
        show[kind],
        ...(kind === "poster" ? show.posters : show.backdrops),
      ].filter((p): p is string => !!p && !!showImage(p)),
    ),
  ];
  async function choose(path: string | null) {
    if (busy) return;
    setPicked(path);
    try {
      await act({ type: "edit", id: show.id, [kind]: path });
      toast.success(kind === "poster" ? "Poster changed" : "Backdrop changed");
      onClose();
    } catch {
      setPicked(undefined);
    }
  }
  return (
    <Dialog
      open
      title="Choose artwork"
      description={show.title}
      className="max-w-4xl"
      onClose={onClose}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          options={[
            { value: "poster", label: "Posters" },
            { value: "backdrop", label: "Backdrops" },
          ]}
          value={kind}
          onChange={setKind}
          ariaLabel="Artwork"
          disabled={busy}
        />
        <Button
          variant="ghost"
          busy={busy && picked === null}
          disabled={busy && picked !== null}
          onClick={() => choose(null)}
        >
          <RotateCcw strokeWidth={1.5} />
          Use default
        </Button>
      </div>
      {paths.length ? (
        <div
          className={
            kind === "poster"
              ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,7rem),1fr))] gap-3"
              : "grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3"
          }
        >
          {paths.map((path, i) => {
            const current = path === show[kind];
            const label =
              (current ? "Current " : "Choose ") + kind + " " + (i + 1);
            return (
              <button
                key={path}
                aria-label={label}
                data-tooltip={label}
                aria-pressed={current}
                aria-disabled={busy}
                onClick={() => (current ? onClose() : choose(path))}
                className={
                  "relative overflow-hidden rounded-sm bg-bg-tertiary transition-shadow hover:ring-2 hover:ring-accent-primary " +
                  (kind === "poster" ? "aspect-[2/3]" : "aspect-video") +
                  (current ? " ring-2 ring-action-fill" : "")
                }
              >
                <FadeImage
                  src={showImage(path, kind === "poster" ? "small" : "poster")}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-contain"
                  fallback={<span className="text-xs">Image unavailable</span>}
                />
                {(current || picked === path) && (
                  <span className="glass-chip absolute right-2 top-2 rounded-sm p-1">
                    <Check className="size-4" strokeWidth={1.5} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-fg-secondary">
          TMDB has no {kind} alternatives yet.
        </p>
      )}
    </Dialog>
  );
}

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
          <SectionHeading title="Collections" as="h4" />
          {!!collections.length && (
            <div className="mb-2 max-h-52 overflow-auto">
              {collections.map((c) => (
                <label
                  key={c.id}
                  className="flex min-h-8 cursor-pointer items-center gap-3 text-xs pointer-coarse:min-h-11"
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
                  <span className="[overflow-wrap:anywhere]">{c.name}</span>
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
                  className="row-chip h-auto min-h-7 max-w-full gap-1 py-1 pointer-coarse:h-auto pointer-coarse:min-h-11"
                  onClick={() => setTags(tags.filter((tag) => tag !== t))}
                >
                  <span className="[overflow-wrap:anywhere]">{t}</span>
                  <X className="size-3 shrink-0" strokeWidth={1.5} />
                </button>
              ))}
              {options.map((t) => (
                <button
                  key={t}
                  className="row-chip h-auto min-h-7 max-w-full bg-bg-tertiary/60 py-1 [overflow-wrap:anywhere] pointer-coarse:h-auto pointer-coarse:min-h-11"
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
