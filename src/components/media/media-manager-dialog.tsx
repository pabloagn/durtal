"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { CapAligned } from "@/components/shared/cap-aligned";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { ChevronRight, Loader2, X, Check, Trash2, SlidersHorizontal } from "lucide-react";
import { Dialog, UnsavedChangesPrompt } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { UploadZone } from "@/components/media/upload-zone";
import { LogoCardUpload, type LogoSource } from "@/components/media/logo-card-upload";
import { MonochromeControls } from "@/components/media/monochrome-controls";
import { isLogoCard, parseLogoCardOptions } from "@/lib/media/logo-card-options";
import {
  getMediaByType,
} from "@/lib/actions/media";
import {
  ImageAdjustmentEditor,
  ImageAdjustButton,
  type DraftSave,
} from "@/components/media/image-adjustment-editor";
import { ImageDetailsEditor } from "@/components/media/image-details-editor";
import { triggerActivityRefresh } from "@/lib/activity/refresh-event";
import { DeleteConfirmDialog } from "@/app/(catalogue)/library/[slug]/delete-confirm-dialog";
import {
  DEFAULT_MONOCHROME_PARAMS,
  parseProcessingParams,
  type MonochromeParams,
} from "@/lib/validations/media";
import { toast } from "@/lib/notifications/toast";
import { mediaUrl } from "@/lib/s3/media-url";
import { useFocusThroughBusy } from "@/hooks/use-focus-through-busy";
import { setActiveMedia, deleteMedia, bulkDeleteMedia } from "@/lib/actions/catalogue-client";
import { refusalMessage } from "@/lib/actions/refusal";

type TabType = "poster" | "background" | "gallery";

const PersonImagePicker = dynamic(() =>
  import("./person-image-picker").then((m) => m.PersonImagePicker),
);
const DefaultPortrait = dynamic(() =>
  import("./person-image-picker").then((m) => m.DefaultPortrait),
);

interface MediaItem {
  id: string;
  type: string;
  s3Key: string;
  thumbnailS3Key: string | null;
  /** A person's color original, kept for their monochrome image (SLN-316) */
  originalS3Key: string | null;
  originalFilename: string | null;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
  isActive: boolean;
  sortOrder: number;
  caption: string | null;
  altText: string | null;
  credit: string | null;
  license: string | null;
  licenseUrl: string | null;
  sourceUrl: string | null;
  cropX: number;
  cropY: number;
  cropZoom: number;
  /** A logo card's switches, or a person's monochrome settings */
  processingParams: unknown;
  brightness: number;
  contrast: number;
  createdAt: Date;
}

interface MediaManagerDialogProps {
  open: boolean;
  onClose: () => void;
  /**
   * Owner of the images: a work or a person (poster, background, gallery), a
   * collection (poster, background), a perfume formulation (image, gallery)
   * or a publishing house (logo, background)
   */
  entityType?: "work" | "author" | "collection" | "perfume_variant" | "organization";
  entityId: string;
  /** A linked People identity can also choose original TMDB artwork. */
  tmdbPersonId?: number;
  title: string;
  /** Which tab to open on: defaults to "poster" */
  initialTab?: TabType;
  /**
   * The frame of the main image. "square" (perfumes): the whole image is
   * shown, never cropped, and it is called "Image"; such owners use no
   * background.
   */
  slot?: "portrait" | "square";
  /**
   * What the main image is called. A painting's is its image, though it is
   * framed as a poster is; a square frame's is always "image".
   */
  mainImage?: "poster" | "image";
}

const TABS: { key: TabType; label: string }[] = [
  { key: "poster", label: "Poster" },
  { key: "background", label: "Background" },
  { key: "gallery", label: "Gallery" },
];

const COLLECTION_TABS = TABS.filter((tab) => tab.key !== "gallery");

/** A painting: its main image is called an image (SLN-906) */
const IMAGE_TABS = TABS.map((tab) => (tab.key === "poster" ? { ...tab, label: "Image" } : tab));

const SQUARE_TABS: { key: TabType; label: string }[] = [
  { key: "poster", label: "Image" },
  { key: "gallery", label: "Gallery" },
];

/** A publishing house: its logo, shown whole, and a background banner */
const ORGANIZATION_TABS: { key: TabType; label: string }[] = [
  { key: "poster", label: "Logo" },
  { key: "background", label: "Background" },
];

const ASPECT_CLASSES: Record<TabType, string> = {
  poster: "aspect-[2/3]",
  background: "aspect-video",
  gallery: "aspect-square",
};

function thumbnailUrl(item: MediaItem): string {
  const key = item.thumbnailS3Key ?? item.s3Key;
  return mediaUrl(key);
}

export function MediaManagerDialog({
  open,
  onClose,
  entityType = "work",
  entityId,
  tmdbPersonId,
  title,
  initialTab = "poster",
  slot = "portrait",
  mainImage = "poster",
}: MediaManagerDialogProps) {
  const square = slot === "square";
  const calledImage = square || mainImage === "image";
  const tabs =
    entityType === "collection"
      ? COLLECTION_TABS
      : entityType === "organization"
        ? ORGANIZATION_TABS
        : square
          ? SQUARE_TABS
          : calledImage
            ? IMAGE_TABS
            : TABS;
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabType>(initialTab);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [settingActive, setSettingActive] = useState<string | null>(null);
  const [deletingSingle, setDeletingSingle] = useState<string | null>(null);
  // A delete waits for the confirm dialog: one image, or the selection
  const [pendingDelete, setPendingDelete] = useState<
    { kind: "single"; id: string; name: string } | { kind: "bulk"; count: number } | null
  >(null);
  // A person's images are monochrome, made from a kept color original: one
  // with an original can be made again with other settings
  const monochrome = entityType === "author";
  const [tuningId, setTuningId] = useState<string | null>(null);

  // URL paste state
  const [showUrlSection, setShowUrlSection] = useState(false);
  const [url, setUrl] = useState("");
  const [urlLoading, setUrlLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const urlField = useRef<HTMLInputElement>(null);
  useFocusThroughBusy(urlLoading, urlField);

  const [adjustmentVersion, setAdjustmentVersion] = useState(0);
  // An organization's logo tab makes logo cards; a saved card can be adjusted
  const logoCards = entityType === "organization" && activeTab === "poster";
  const [adjusting, setAdjusting] = useState<LogoSource | null>(null);
  // Gallery images have no active one; clicking an image opens its details.
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const isGallery = activeTab === "gallery";
  // What the open tab's images are called: "poster", "logo", or "image" in a square frame
  const noun =
    activeTab !== "poster"
      ? activeTab
      : entityType === "organization"
        ? "logo"
        : calledImage
          ? "image"
          : activeTab;

  // The first load of a tab shows the spinner. A refresh after a change keeps
  // what is shown, so the editors stay open, on their group and their focus
  const fetchItems = useCallback(async (refresh = false) => {
    if (!refresh) setLoading(true);
    try {
      const data = await getMediaByType(entityId, activeTab, entityType);
      setItems(data as MediaItem[]);
    } catch {
      toast.error("Could not load the images");
    } finally {
      if (!refresh) setLoading(false);
    }
  }, [entityId, activeTab, entityType]);
  const refreshItems = useCallback(() => fetchItems(true), [fetchItems]);

  // Unsaved work in the open image's editors (SLN-901): a close, a switch to
  // another image or tab asks first, as an edit dialog does
  const [adjustDraft, setAdjustDraft] = useState<DraftSave>(null);
  const [detailsDraft, setDetailsDraft] = useState<DraftSave>(null);
  const onAdjustDraft = useCallback((save: DraftSave) => setAdjustDraft(() => save), []);
  const onDetailsDraft = useCallback((save: DraftSave) => setDetailsDraft(() => save), []);
  const dirty = !!adjustDraft || !!detailsDraft;
  async function saveDrafts() {
    for (const save of [adjustDraft, detailsDraft]) if (save && !(await save())) return false;
    return true;
  }
  // A switch waiting on the question: Save or Discard, then it happens
  const [leaving, setLeaving] = useState<{ go: () => void; focus: Element | null } | null>(null);
  function unlessUnsaved(go: () => void) {
    if (!dirty) return go();
    setLeaving({ go, focus: document.activeElement });
  }

  // Fetch on open and tab change
  useEffect(() => {
    if (open) {
      fetchItems();
      setSelected(new Set());
      setShowUrlSection(false);
      setUrl("");
      setTuningId(null);
    }
  }, [open, fetchItems]);

  // Reset tab on open with initialTab
  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  function handleClose() {
    if (urlLoading) return;
    setPicking(false);
    setSelected(new Set());
    setShowUrlSection(false);
    setUrl("");
    setUrlLoading(false);
    setTuningId(null);
    onClose();
  }

  function handleTabChange(tab: TabType) {
    setActiveTab(tab);
    setDetailsId(null);
    setSelected(new Set());
    setShowUrlSection(false);
    setUrl("");
    setTuningId(null);
  }

  async function handleSetActive(id: string) {
    // One at a time: a second press while one saves does nothing
    if (isGallery || settingActive) return;
    setSettingActive(id);
    try {
      await setActiveMedia(id);
      await refreshItems();
      router.refresh();
      triggerActivityRefresh();
      toast.success(`Active ${noun} updated`);
    } catch (error) {
      toast.error(refusalMessage(error, `Could not set the active ${noun}`));
    } finally {
      setSettingActive(null);
    }
  }

  async function handleDeleteSingle(id: string) {
    setDeletingSingle(id);
    try {
      await deleteMedia(id);
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (tuningId === id) setTuningId(null);
      await refreshItems();
      router.refresh();
      triggerActivityRefresh();
      toast.success("Image deleted");
    } catch (error) {
      toast.error(refusalMessage(error, "Could not delete the image"));
    } finally {
      setDeletingSingle(null);
    }
  }

  async function handleBulkDelete() {
    if (selected.size === 0) return;
    setDeleting(true);
    try {
      await bulkDeleteMedia(Array.from(selected));
      setSelected(new Set());
      setTuningId(null);
      await refreshItems();
      router.refresh();
      triggerActivityRefresh();
      toast.success(`Deleted ${selected.size} image${selected.size > 1 ? "s" : ""}`);
    } catch (error) {
      toast.error(refusalMessage(error, "Could not delete the selected images"));
    } finally {
      setDeleting(false);
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDelete) return;
    if (pendingDelete.kind === "single") await handleDeleteSingle(pendingDelete.id);
    else await handleBulkDelete();
    setPendingDelete(null);
  }

  function toggleSelection(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function handleUploadComplete() {
    void refreshItems();
    router.refresh();
  }

  async function handleUrlSubmit(e: React.FormEvent) {
    e.preventDefault();
    await addUrl(url.trim());
  }

  async function addUrl(imageUrl: string, fromTmdb = false) {
    if (!imageUrl || urlLoading) return;
    setUrlLoading(true);
    try {
      const res = await fetch("/api/media/from-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType,
          entityId,
          mediaType: activeTab,
          imageUrl,
          ...(fromTmdb ? { attribution: { credit: "TMDB" } } : {}),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Could not add the ${noun} from the URL`);
      }

      if (!fromTmdb) setUrl("");
      toast.success(`${noun.charAt(0).toUpperCase() + noun.slice(1)} added`);
      await refreshItems();
      if (picking) setPicking(false);
      router.refresh();
      triggerActivityRefresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : `Could not add the ${noun} from the URL`,
      );
    } finally {
      setUrlLoading(false);
    }
  }

  async function handleReprocess(params: MonochromeParams) {
    if (!tuningId) return;
    const progress = toast.pending("Reprocessing the image");
    try {
      const res = await fetch("/api/media/reprocess-author", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: tuningId, processingParams: params }),
      });
      if (!res.ok) throw new Error("Reprocessing failed");
      progress.success("Image reprocessed");
      await refreshItems();
      router.refresh();
      triggerActivityRefresh();
    } catch {
      progress.error("Could not reprocess the image");
    }
  }

  const activeItem = !isGallery ? items.find((i) => i.isActive) : null;
  const detailsItem = isGallery ? items.find((i) => i.id === detailsId) : null;
  const tuningItem = tuningId ? items.find((i) => i.id === tuningId) : null;

  const manager = (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Manage media"
      description={title}
      className="max-w-3xl"
      done
      dirty={dirty}
      onSave={() => {
        void saveDrafts().then((saved) => {
          if (saved) handleClose();
        });
      }}
    >
      <div className="space-y-4">
        {/* Which images: one choice of a few, and it says which is chosen
            (SLN-905). Unsaved adjustments ask first (SLN-902) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-glass-border pb-2 max-[360px]:[&_[role=radio]]:px-2">
          <SegmentedControl
            options={tabs.map((tab) => ({ value: tab.key, label: tab.label }))}
            value={activeTab}
            onChange={(key) => {
              if (key !== activeTab) unlessUnsaved(() => handleTabChange(key));
            }}
            ariaLabel="Images"
            disabled={urlLoading}
          />
          {monochrome && tmdbPersonId && !isGallery && (
            <Button
              type="button"
              disabled={loading || urlLoading}
              onClick={() => unlessUnsaved(() => setPicking(true))}
            >
              Choose from TMDB
            </Button>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Spinner />
          </div>
        ) : (
          <>
            {/* Active item section with crop editor (poster/background only) */}
            {!isGallery && (
              <div className="space-y-3">
                {activeItem ? (
                  <>
                    <ImageAdjustmentEditor
                      key={`${activeItem.id}-${adjustmentVersion}`}
                      source={mediaUrl(activeItem.s3Key)}
                      onDraft={onAdjustDraft}
                      onSaved={() => { void refreshItems(); router.refresh(); triggerActivityRefresh(); }}
                    />
                    <ImageDetailsEditor
                      key={activeItem.id}
                      mediaId={activeItem.id}
                      details={activeItem}
                      onDraft={onDetailsDraft}
                      onSaved={() => { void refreshItems(); router.refresh(); }}
                    />
                  </>
                ) : monochrome && tmdbPersonId && activeTab === "poster" && !items.length ? (
                  <DefaultPortrait
                    personId={tmdbPersonId}
                    busy={urlLoading}
                    onChoose={(src) => addUrl(src, true)}
                  />
                ) : (
                  <p className="py-3 text-sm text-fg-secondary">
                    No active {noun}
                  </p>
                )}
              </div>
            )}

            {/* Grid of all items */}
            {items.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-fg-secondary">
                  {isGallery ? "Gallery images" : `All ${noun}s`}
                  <span className="ml-1 font-mono text-fg-secondary">
                    ({items.length})
                  </span>
                </p>
                {/* On a phone's touch screen, two columns (one for backgrounds), so
                    an image's controls are 44px and their areas stay apart */}
                <div
                  className={`grid gap-2 ${
                    isGallery || activeTab === "poster"
                      ? "grid-cols-3 sm:grid-cols-4 max-sm:pointer-coarse:grid-cols-2"
                      : "grid-cols-2 sm:grid-cols-3 max-sm:pointer-coarse:grid-cols-1"
                  }`}
                >
                  {items.map((item, index) => {
                    const isSelected = selected.has(item.id);
                    const isSettingThisActive = settingActive === item.id;
                    const isDeletingThis = deletingSingle === item.id;
                    const isTuning = tuningId === item.id;

                    return (
                      <div key={item.id} className="group relative">
                        {/* On touch the controls are 44px: Select and Adjust on
                            the left, Delete and Monochrome settings on the right */}
                        <ImageAdjustButton source={mediaUrl(item.s3Key)} className="absolute bottom-7 left-1.5 z-10 pointer-coarse:bottom-auto pointer-coarse:top-14 pointer-coarse:size-11" onSaved={() => { setAdjustmentVersion((v) => v + 1); void refreshItems(); router.refresh(); }} />
                        {/* Selection checkbox */}
                        <button
                          aria-label={isSelected ? "Deselect image" : "Select image"}
                          data-tooltip={isSelected ? "Deselect image" : "Select image"}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelection(item.id);
                          }}
                          className={`absolute left-1.5 top-1.5 z-10 flex h-4 w-4 items-center justify-center rounded-sm border transition-all pointer-coarse:size-11 ${
                            isSelected
                              ? "border-accent-primary bg-selection-bg"
                              : "border-glass-border bg-bg-primary/70 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                          }`}
                        >
                          {isSelected && (
                            <Check className="h-3 w-3 text-fg-primary" strokeWidth={2} />
                          )}
                        </button>

                        {/* Monochrome settings, for an image with a color original. Not
                            "Adjust image": that is the crop and light button beside it */}
                        {monochrome && item.originalS3Key && (
                          <button
                            aria-label="Monochrome settings"
                            data-tooltip="Monochrome settings"
                            aria-pressed={isTuning}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTuningId(isTuning ? null : item.id);
                            }}
                            className={`absolute left-7 top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-sm transition-all pointer-coarse:left-auto pointer-coarse:right-1.5 pointer-coarse:top-14 pointer-coarse:size-11 ${
                              isTuning
                                ? "bg-selection-bg text-fg-primary"
                                : "bg-bg-primary/80 text-fg-muted opacity-0 hover:text-accent-primary group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                            }`}
                          >
                            <SlidersHorizontal className="h-3 w-3" strokeWidth={1.5} />
                          </button>
                        )}

                        {/* Delete button */}
                        <button
                          aria-label="Delete image"
                          data-tooltip="Delete image"
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDelete({
                              kind: "single",
                              id: item.id,
                              name: item.caption || item.originalFilename || "Image",
                            });
                          }}
                          disabled={isDeletingThis}
                          className="absolute right-1.5 top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-sm bg-bg-primary/80 text-fg-muted opacity-0 transition-all hover:bg-accent-red/20 hover:text-accent-red group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
                        >
                          {isDeletingThis ? (
                            <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} />
                          ) : (
                            <X className="h-3 w-3" strokeWidth={1.5} />
                          )}
                        </button>

                        {/* Thumbnail */}
                        <button
                          type="button"
                          onClick={() => {
                            if (isGallery) {
                              if (item.id !== detailsId) unlessUnsaved(() => setDetailsId(item.id));
                              else unlessUnsaved(() => setDetailsId(null));
                            } else if (!item.isActive && !settingActive) unlessUnsaved(() => void handleSetActive(item.id));
                          }}
                          // The active image, and every image while one is being
                          // set, read as off but keep the focus (SLN-902): the
                          // pressed thumbnail becomes the active one
                          aria-disabled={(!isGallery && (item.isActive || !!settingActive)) || undefined}
                          aria-busy={isSettingThisActive || undefined}
                          aria-pressed={isGallery ? item.id === detailsId : undefined}
                          // Which one of how many, and whether it is the one shown: "Poster 2 of 3, active"
                          aria-label={
                            isGallery
                              ? `Image details: ${item.altText || item.originalFilename || "gallery image"}`
                              : `${noun.charAt(0).toUpperCase() + noun.slice(1)} ${index + 1} of ${items.length}${item.isActive ? ", active" : ""}`
                          }
                          className={`relative w-full overflow-hidden rounded-sm border transition-all ${square && activeTab === "poster" ? "aspect-square bg-bg-tertiary" : ASPECT_CLASSES[activeTab]} ${
                            (item.isActive && !isGallery) || (isGallery && item.id === detailsId)
                              ? "ring-2 ring-accent-primary border-accent-primary/30"
                              : "border-glass-border hover:border-fg-muted/30"
                          } ${!isGallery && !item.isActive ? "cursor-pointer" : ""}`}
                        >
                          <img
                            src={thumbnailUrl(item)}
                            alt={item.altText || item.caption || item.originalFilename || "Media"}
                            className={`h-full w-full ${square && activeTab === "poster" ? "object-contain" : "object-cover"}`}
                          />
                          {/* Hover overlay for set active */}
                          {!isGallery && !item.isActive && (
                            <div className="absolute inset-0 flex items-center justify-center bg-overlay opacity-0 transition-opacity group-hover:opacity-100 in-focus-visible:opacity-100">
                              {isSettingThisActive ? (
                                <Spinner className="text-fg-primary" />
                              ) : (
                                <span className="text-micro font-medium text-fg-primary">
                                  Set active
                                </span>
                              )}
                            </div>
                          )}
                          {/* Active indicator overlay */}
                          {item.isActive && !isGallery && (
                            <div className="absolute bottom-1 right-1">
                              <Badge variant="accent">Active</Badge>
                            </div>
                          )}
                        </button>

                        {/* Dimensions */}
                        <div className="mt-1 flex flex-col">
                          {item.width && item.height && (
                            <span className="font-mono text-micro text-fg-secondary">
                              {item.width}×{item.height}
                            </span>
                          )}
                          {logoCards && isLogoCard(item.processingParams) && (
                            <button
                              type="button"
                              onClick={() =>
                                setAdjusting({
                                  mediaId: item.id,
                                  options: parseLogoCardOptions(
                                    (item.processingParams as { logoCard?: unknown }).logoCard,
                                  ),
                                })
                              }
                              className="self-start text-xs text-fg-secondary transition-colors hover:text-fg-primary pointer-coarse:min-h-11"
                            >
                              Adjust
                            </button>
                          )}
                          {isGallery && item.caption && (
                            <span className="truncate text-micro text-fg-secondary">
                              {item.caption}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {tuningItem && tuningItem.originalS3Key && (
              <MonochromeControls
                mediaId={tuningItem.id}
                currentParams={
                  parseProcessingParams(tuningItem.processingParams) ??
                  DEFAULT_MONOCHROME_PARAMS
                }
                onApply={handleReprocess}
              />
            )}

            {detailsItem && (
              <ImageDetailsEditor
                key={detailsItem.id}
                mediaId={detailsItem.id}
                details={detailsItem}
                onDraft={onDetailsDraft}
                onSaved={() => { void refreshItems(); router.refresh(); }}
              />
            )}

            {items.length === 0 && !loading && !(monochrome && tmdbPersonId && !isGallery) && (
              <p className="py-4 text-center text-sm text-fg-secondary">
                {noun === "image" ? "No image uploaded yet" : `No ${noun} images uploaded yet`}
              </p>
            )}

            {/* Upload section: an organization's logo becomes its card (SLN-441) */}
            {logoCards ? (
              <div className="border-t border-glass-border pt-4">
                <LogoCardUpload
                  organizationId={entityId}
                  source={adjusting}
                  onSaved={() => {
                    setAdjusting(null);
                    handleUploadComplete();
                  }}
                />
              </div>
            ) : (
            <div className="border-t border-glass-border pt-4">
              <UploadZone
                entityType={entityType}
                entityId={entityId}
                mediaType={activeTab}
                noun={noun}
                multiple={isGallery}
                onUploadComplete={handleUploadComplete}
                processingParams={monochrome ? DEFAULT_MONOCHROME_PARAMS : undefined}
              />

              <button
                type="button"
                onClick={() => setShowUrlSection((v) => !v)}
                className="mt-3 flex items-center gap-1 text-xs text-fg-secondary cursor-pointer hover:text-fg-primary transition-colors pointer-coarse:min-h-11"
              >
                {/* On the label's cap height, not its line box */}
                <CapAligned height={12}>
                  <ChevronRight
                    className={`h-3 w-3 transition-transform ${showUrlSection ? "rotate-90" : ""}`}
                    strokeWidth={1.5}
                  />
                </CapAligned>
                Or paste image URL
              </button>

              {showUrlSection && (
                <form
                  onSubmit={handleUrlSubmit}
                  className="mt-2 flex items-center gap-2"
                >
                  <Input
                    ref={urlField}
                    aria-label="Image URL"
                    placeholder="Paste image URL…"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    disabled={urlLoading}
                    className="flex-1"
                  />
                  {/* ⌘Enter adds the URL, not the dialog's Done */}
                  <button
                    type="submit"
                    data-shortcut="save"
                    disabled={urlLoading || !url.trim()}
                    aria-busy={urlLoading || undefined}
                    className="inline-flex h-8 shrink-0 items-center gap-2 rounded-sm bg-selection-bg px-4 text-sm font-medium text-fg-primary transition-colors hover:bg-accent-underlay disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:h-11"
                  >
                    Add
                  </button>
                </form>
              )}
            </div>
            )}

            {/* Bulk actions bar */}
            {selected.size > 0 && (
              <div className="flex items-center justify-between border-t border-glass-border pt-3">
                <span className="text-xs text-fg-secondary">
                  {selected.size} selected
                </span>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() =>
                    setPendingDelete({ kind: "bulk", count: selected.size })
                  }
                  busy={deleting}
                >
                  <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                  Delete selected
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );

  const manyPending = pendingDelete?.kind === "bulk" && pendingDelete.count > 1;

  // The confirm is a sibling, not a child: React passes a child dialog's
  // cancel (Escape) up to the parent, which would close both.
  return (
    <>
      {manager}
      {open && picking && monochrome && tmdbPersonId && activeTab !== "gallery" && (
        <PersonImagePicker
          personId={tmdbPersonId}
          slot={activeTab}
          name={title}
          busy={urlLoading}
          onChoose={(src) => addUrl(src, true)}
          onClose={() => setPicking(false)}
        />
      )}
      {leaving && (
        <UnsavedChangesPrompt
          prompt={{
            canSave: true,
            question: "Save your changes first?",
            save() {
              const { go } = leaving;
              setLeaving(null);
              void saveDrafts().then((saved) => {
                if (saved) go();
              });
            },
            discard() {
              const { go } = leaving;
              setLeaving(null);
              go();
            },
            keepEditing() {
              const { focus } = leaving;
              setLeaving(null);
              if (focus instanceof HTMLElement) setTimeout(() => focus.focus({ preventScroll: true }), 0);
            },
          }}
        />
      )}
      <DeleteConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        title={manyPending ? "Delete images" : "Delete image"}
        description={
          manyPending
            ? "The images and their files are deleted. This cannot be undone."
            : "The image and its files are deleted. This cannot be undone."
        }
        itemName={
          pendingDelete?.kind === "bulk"
            ? `${pendingDelete.count} image${pendingDelete.count === 1 ? "" : "s"}`
            : (pendingDelete?.name ?? "")
        }
      />
    </>
  );
}
