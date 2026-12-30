"use client";

import { SEARCH_INPUT_ATTRIBUTES } from "@/lib/ui/input-attributes";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X, ArrowRight } from "lucide-react";
import { toast } from "@/lib/notifications/toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { CapAligned } from "@/components/shared/cap-aligned";
import { triggerActivityRefresh } from "@/lib/activity/refresh-event";
import { useAuthorSearch, type AuthorOption } from "@/hooks/use-author-search";
import { mergeAuthors } from "@/lib/actions/catalogue-client";
import { refusalMessage } from "@/lib/actions/refusal";

interface AuthorMergeDialogProps {
  open: boolean;
  onClose: () => void;
  targetAuthorId: string;
  targetAuthorName: string;
}

export function AuthorMergeDialog({
  open,
  onClose,
  targetAuthorId,
  targetAuthorName,
}: AuthorMergeDialogProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [selectedSources, setSelectedSources] = useState<AuthorOption[]>([]);
  const sourceIds = selectedSources.map((s) => s.id);

  // Author search runs on the server, so every author can be found
  const { results, isSearching } = useAuthorSearch(search, 250, true);
  const filtered = results.filter(
    (a) => a.id !== targetAuthorId && !sourceIds.includes(a.id),
  );

  function addSource(author: AuthorOption) {
    setSelectedSources((prev) => [...prev, author]);
    setSearch("");
    // The picked row leaves the list: focus stays in the search, not on the page
    searchRef.current?.focus();
  }

  function removeSource(id: string) {
    setSelectedSources((prev) => prev.filter((s) => s.id !== id));
  }

  function handleClose() {
    if (isPending) return;
    setSearch("");
    setSelectedSources([]);
    onClose();
  }

  function handleMerge() {
    if (sourceIds.length === 0) return;

    startTransition(async () => {
      try {
        for (const sourceId of sourceIds) {
          await mergeAuthors(sourceId, targetAuthorId);
        }
        const names = selectedSources.map((s) => `"${s.name}"`).join(", ");
        toast.success(
          `Merged ${names} into "${targetAuthorName}"`,
        );
        handleClose();
        router.refresh();
        triggerActivityRefresh();
      } catch (err) {
        toast.error(
          refusalMessage(err, "Could not merge the people"),
        );
      }
    });
  }

  return (
    <Dialog
      draft
      open={open}
      onClose={handleClose}
      title="Merge people"
      description={targetAuthorName}
    >
      <div className="space-y-4">
        {/* Selected sources → Target visual. On a phone the kept person goes
            under the list, so a chip and its 44px cross get the full width */}
        <div className="rounded-sm border border-glass-border bg-bg-primary px-4 py-3">
          <div className="flex items-start gap-3 max-sm:flex-col">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-fg-secondary">
                Will be deleted ({selectedSources.length})
              </p>
              {selectedSources.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {selectedSources.map((s) => (
                    <span
                      key={s.id}
                      className="inline-flex max-w-full gap-1 rounded-sm border border-glass-border bg-bg-secondary px-2 py-0.5 text-xs text-fg-secondary pointer-coarse:py-4"
                    >
                      {/* A long name wraps; the cross stays on its first line (PublisherChip) */}
                      <span className="min-w-0 break-words">{s.name}{s.tvCredit && <span className="block text-xs">{s.tvCredit}</span>}</span>
                      <CapAligned height={12} coarseHeight={44}>
                        <button
                          aria-label={`Remove ${s.name}`}
                          data-tooltip={`Remove ${s.name}`}
                          type="button"
                          onClick={() => removeSource(s.id)}
                          disabled={isPending}
                          className="flex size-3 items-center justify-center text-fg-muted transition-colors hover:text-fg-primary pointer-coarse:size-11"
                        >
                          <X className="h-3 w-3" strokeWidth={1.5} />
                        </button>
                      </CapAligned>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-0.5 text-sm text-fg-secondary">
                  Select duplicates below...
                </p>
              )}
            </div>
            {/* The arrow sits on the label line, so it stays put as names wrap */}
            <CapAligned height={16} className="text-xs max-sm:hidden">
              <ArrowRight className="h-4 w-4 text-fg-muted" strokeWidth={1.5} />
            </CapAligned>
            <div className="min-w-0 sm:flex-shrink-0 sm:text-right">
              <p className="text-xs text-fg-secondary">Will be kept</p>
              <p className="text-sm font-medium text-accent-primary">
                {targetAuthorName}
              </p>
            </div>
          </div>
        </div>

        {/* Search */}
        <input
          ref={searchRef}
          {...SEARCH_INPUT_ATTRIBUTES}
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search for duplicates..."
          className="h-9 pointer-coarse:h-11 w-full rounded-sm border border-glass-border bg-bg-secondary px-3 text-sm text-fg-primary placeholder:text-fg-muted transition-colors focus:border-accent-primary focus:outline-none"
        />

        {/* Results */}
        <div className="max-h-48 overflow-y-auto rounded-sm border border-glass-border">
          {filtered.length > 0 ? (
            filtered.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => addSource(a)}
                className="flex w-full items-center px-3 py-2 pointer-coarse:min-h-11 text-left text-sm text-fg-secondary transition-colors hover:bg-bg-tertiary hover:text-fg-primary"
              >
                <span>{a.name}{a.tvCredit && <span className="block text-xs text-fg-secondary">{a.tvCredit}</span>}</span>
              </button>
            ))
          ) : (
            <p className="px-3 py-4 text-center text-xs text-fg-secondary">
              {!search.trim()
                ? "Type a name to search"
                : isSearching
                  ? "Searching…"
                  : "No people found"}
            </p>
          )}
        </div>

        {/* Warning */}
        {sourceIds.length > 0 && (
          <p className="rounded-sm border border-accent-gold/30 bg-accent-gold/5 px-3 py-2 text-xs text-fg-secondary">
            This will transfer credits across all collections from{" "}
            {selectedSources.length === 1
              ? `"${selectedSources[0].name}"`
              : `${selectedSources.length} people`}{" "}
            into &ldquo;{targetAuthorName}&rdquo;, then permanently delete the{" "}
            {selectedSources.length === 1 ? "duplicate" : "duplicates"}.
            This cannot be undone.
          </p>
        )}

        {/* Under the dialog's body and always in view (SLN-1056) */}
        <DialogFooter>
          <Button data-dismiss=""
            variant="secondary"
            size="sm"
            onClick={handleClose}
            disabled={isPending}
          >
            Cancel
          </Button>
          {/* Merging deletes the duplicates for good: a danger button, which
              Enter and ⌘Enter never press (docs/03, Dialog keys) */}
          <Button
            variant="danger"
            size="sm"
            onClick={handleMerge}
            busy={isPending}
            disabled={sourceIds.length === 0}
          >
            {`Merge ${sourceIds.length > 0 ? sourceIds.length : ""} ${sourceIds.length === 1 ? "person" : sourceIds.length > 1 ? "people" : ""}`.trim()}
          </Button>
        </DialogFooter>
      </div>
    </Dialog>
  );
}
