"use client";

import { FavouriteToggle } from "@/components/shared/favourite-toggle";
import { useState } from "react";
import Link from "next/link";
import { Copy, Check, Merge, Pencil, ImageIcon, Trash2 } from "lucide-react";
import { toast } from "@/lib/notifications/toast";
import { AuthorEditDialog } from "./author-edit-dialog";
import { AuthorMergeDialog } from "./author-merge-dialog";
import { MediaManagerDialog } from "@/components/media/media-manager-dialog";
import { CoarseImageSource } from "@/components/shared/coarse-image-source";
import { FadeImage } from "@/components/shared/fade-image";
import { Monogram } from "@/components/shared/no-photo";
import { ImageLightbox } from "@/components/shared/image-lightbox";
import { EntityActionMenu } from "@/components/shared/entity-action-menu";
import { useEditActions } from "@/components/shortcuts/shortcuts-provider";
import { EDIT_KEYS, editHint } from "@/lib/shortcuts/shortcuts";
import { exportActionItems } from "@/components/shared/export-menu";
import { DetailControls, DetailEditButton, DetailTitleRow } from "@/components/shared/detail-layout";
import { ProtectedImageWrapper } from "@/components/shared/protected-image";
import { PersonDeleteDialog } from "@/components/authors/person-delete-dialog";
import { nationalityFilterHref } from "@/lib/utils/nationality-param";
import { mediaImageStyle, type MediaCrop } from "@/lib/utils/media-style";
import { deleteAuthorFromPage } from "@/lib/actions/catalogue-client";
import { refusalMessage } from "@/lib/actions/refusal";

type PosterCrop = MediaCrop;

interface AuthorDetailHeaderProps {
  authorId: string;
  name: string;
  firstName?: string | null;
  lastName?: string | null;
  realName?: string | null;
  countryName?: string | null;
  /** Official name from the countries table, shown as the tooltip */
  countryOfficialName?: string | null;
  countryCode?: string | null;
  lifeDates?: string | null;
  posterUrl?: string | null;
  posterFullUrl?: string | null;
  tmdbPersonId?: number;
  posterCrop?: PosterCrop | null;
  workCount: number;
  isFavourite: boolean;
}

export function AuthorDetailHeader({
  authorId,
  name,
  firstName,
  lastName,
  realName,
  countryName,
  countryOfficialName,
  countryCode,
  lifeDates,
  posterUrl,
  posterFullUrl,
  tmdbPersonId,
  posterCrop,
  isFavourite,
}: AuthorDetailHeaderProps) {
  const [editOpen, setEditOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  // A portrait that fails shows what none does: the initials on the
  // person's tint, as their card does
  const [failedPortrait, setFailedPortrait] = useState<string | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // E then P or M: the same dialogs as the menu (SLN-633)
  useEditActions([
    { key: EDIT_KEYS.person, label: "Person", icon: Pencil, run: () => setEditOpen(true) },
    { key: EDIT_KEYS.media, label: "Media", icon: ImageIcon, run: () => setMediaOpen(true) },
  ]);

  async function handleCopyName() {
    const fullName =
      firstName && lastName
        ? `${firstName} ${lastName}`
        : name;
    await navigator.clipboard.writeText(fullName);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function handleDelete() {
    try {
      // On to the list in the action's own response (SLN-1330)
      await deleteAuthorFromPage(authorId);
      toast.success("Person deleted");
    } catch (error) {
      toast.error(refusalMessage(error, "Could not delete the person"));
    }
  }

  const actionItems = [
    {
      label: copied ? "Copied!" : "Copy name",
      icon: copied ? Check : Copy,
      onClick: handleCopyName,
    },
    {
      label: "Merge",
      icon: Merge,
      onClick: () => setMergeOpen(true),
    },
    {
      label: "Edit",
      icon: Pencil,
      onClick: () => setEditOpen(true),
      shortcut: editHint(EDIT_KEYS.person),
    },
    {
      label: "Manage media",
      icon: ImageIcon,
      onClick: () => setMediaOpen(true),
      shortcut: editHint(EDIT_KEYS.media),
    },
    ...exportActionItems("authors", [authorId]),
    {
      label: "Delete",
      icon: Trash2,
      onClick: () => setDeleteOpen(true),
      variant: "destructive" as const,
    },
  ];

  return (
    <>
      <div className="mb-8 flex flex-col gap-6 sm:flex-row sm:gap-8">
        <div className="relative h-64 w-48 shrink-0">
          {posterUrl && posterUrl !== failedPortrait ? (
            <ProtectedImageWrapper
              className="h-64 w-48 flex-shrink-0 overflow-hidden rounded-sm bg-bg-tertiary cursor-pointer"
            >
              <div
                className="relative h-full w-full focus-visible:-outline-offset-1"
                onClick={() => setLightboxOpen(true)}
                role="button"
                aria-label={`View full image: ${name} portrait`}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setLightboxOpen(true);
                  }
                }}
              >
                <picture>
                  <CoarseImageSource src={posterUrl} />
                  <FadeImage
                    src={posterUrl}
                    alt={`${name} portrait`}
                    className="protected-image absolute inset-0 h-full w-full object-cover hover:scale-[1.03]"
                    style={mediaImageStyle(posterCrop)}
                    onError={() => setFailedPortrait(posterUrl)}
                  />
                </picture>
              </div>
            </ProtectedImageWrapper>
          ) : (
            <div className="relative h-64 w-48 flex-shrink-0 overflow-hidden rounded-sm bg-bg-tertiary">
              <Monogram name={name} />
            </div>
          )}

          <button
            type="button"
            aria-label="Edit portrait and background"
            data-tooltip="Edit portrait and background"
            onClick={() => setMediaOpen(true)}
            className="absolute right-2 top-2 inline-flex size-9 items-center justify-center rounded-sm bg-black/75 text-white/90 hover:bg-black/90 pointer-coarse:size-11"
          >
            <ImageIcon className="size-4" aria-hidden strokeWidth={1.5} />
          </button>
        </div>

        <div className="min-w-0 flex-1">
          <DetailTitleRow title={name} controls="wide">
            <DetailControls>
              <FavouriteToggle
                favourite={isFavourite}
                target={{ entity: "author", id: authorId }}
                name={name}
                shortcut
              />
              <DetailEditButton label="Edit person" editKey={EDIT_KEYS.person} onClick={() => setEditOpen(true)} />
              <EntityActionMenu items={actionItems} />
            </DetailControls>
          </DetailTitleRow>
          {realName && realName !== name && (
            <p className="mt-1 text-sm text-fg-secondary italic">
              {realName}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            {countryName &&
              (countryCode ? (
                <Link
                  href={nationalityFilterHref(countryCode)}
                  data-tooltip={
                    countryOfficialName !== countryName
                      ? countryOfficialName ?? undefined
                      : undefined
                  }
                  className="text-fg-primary font-medium transition-colors hover:text-accent-primary touch-hit"
                >
                  {countryName}
                </Link>
              ) : (
                <span className="text-fg-primary font-medium">{countryName}</span>
              ))}
            {lifeDates && (
              <span className="font-mono text-xs text-fg-secondary">
                {lifeDates}
              </span>
            )}
          </div>
        </div>
      </div>

      <AuthorEditDialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        authorId={authorId}
      />

      <MediaManagerDialog
        open={mediaOpen}
        onClose={() => setMediaOpen(false)}
        entityType="author"
        tmdbPersonId={tmdbPersonId}
        entityId={authorId}
        title={name}
      />

      <AuthorMergeDialog
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        targetAuthorId={authorId}
        targetAuthorName={name}
      />

      {deleteOpen && <PersonDeleteDialog
        authorId={authorId}
        name={name}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
      />}

      {posterUrl && (
        <ImageLightbox
          src={posterFullUrl ?? posterUrl}
          alt={`${name} portrait`}
          open={lightboxOpen}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
}
