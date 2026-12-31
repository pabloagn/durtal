"use client";

import Link from "next/link";
import { AuthorCardActionsMenu } from "./author-card-actions-menu";
import { coverToneStyle, mediaImageStyle, type MediaCrop } from "@/lib/utils/media-style";
import { FadeImage } from "@/components/shared/fade-image";
import { CoverFan, Monogram } from "@/components/shared/no-photo";
import { CardHeading } from "@/components/shared/card-heading";
import { FavouriteToggle } from "@/components/shared/favourite-toggle";
import { lifeDates } from "@/lib/utils/format";
import { PersonRoles, WorkCounts } from "@/components/people/person-roles";
import type { PersonRole } from "@/lib/catalogue/person-roles";
import type { WorkKind } from "@/lib/catalogue/kinds";

type PosterCrop = MediaCrop;

interface AuthorCardProps {
  id: string;
  slug: string;
  name: string;
  firstName?: string | null;
  lastName?: string | null;
  nationality?: string | null;
  birthYear?: number | null;
  deathYear?: number | null;
  birthYearIsApproximate?: boolean | null;
  deathYearIsApproximate?: boolean | null;
  photoUrl?: string | null;
  posterCrop?: PosterCrop | null;
  /** The portrait's main color: the frame shows it while the photo loads */
  photoTone?: string | null;
  /** Book covers to show when there is no portrait */
  coverPreviews?: string[];
  /** Works credited per collection: "3 films · 1 perfume" (SLN-1025) */
  workCounts?: Partial<Record<WorkKind, number>>;
  /** Roles with credit counts; the line stays, empty, without them */
  roles?: PersonRole[];
  /** On a collection's list, that collection's roles come first */
  preferKind?: WorkKind | null;
  /** Roles the list is filtered by: they lead the role line */
  preferRoles?: string[] | null;
  /** The favourite star shows when this is given */
  isFavourite?: boolean;
  isSelecting?: boolean;
  isSelected?: boolean;
  onSelect?: (id: string) => void;
}

export function AuthorCard({
  id,
  slug,
  name,
  firstName,
  lastName,
  nationality,
  birthYear,
  deathYear,
  birthYearIsApproximate,
  deathYearIsApproximate,
  photoUrl,
  posterCrop,
  photoTone,
  coverPreviews = [],
  workCounts,
  roles,
  preferKind,
  preferRoles,
  isFavourite,
  isSelecting = false,
  isSelected = false,
  onSelect,
}: AuthorCardProps) {
  const years = lifeDates({ birthYear, deathYear, birthYearIsApproximate, deathYearIsApproximate });


  const href = `/people/${slug}`;

  function handleCardClick(e: React.MouseEvent) {
    if (isSelecting && onSelect) {
      e.preventDefault();
      onSelect(id);
    }
  }

  const selectionRing = isSelected ? "ring-2 ring-accent-primary/50" : "";

  return (
    <div
      data-focus-row=""
      className={`@container catalogue-card group relative rounded-sm border border-glass-border bg-bg-secondary card-interactive ${selectionRing}`}
      onClick={handleCardClick}
    >
      {/* Photo area — relative wrapper so dropdown escapes overflow-hidden */}
      <div className="relative">
        {/* Named here: without a photo, the covers and the monogram are decoration (SLN-536) */}
        <Link
          prefetch={false}
          href={href}
          aria-label={name}
          className={`block ${isSelecting ? "pointer-events-none" : ""}`}
          tabIndex={isSelecting ? -1 : undefined}
        >
          <div className="shadow-[0_2px_16px_rgba(0,0,0,0.55)] ring-1 ring-white/[0.05]">
            {/* While the photo loads, the frame shows its main color */}
            <div
              className="card-cover"
              style={coverToneStyle(photoTone)}
              onContextMenu={(e) => e.preventDefault()}
            >
              {photoUrl ? (
                <FadeImage
                  src={photoUrl}
                  alt={name}
                  loading="lazy"
                  decoding="async"
                  fallback={<CoverFan covers={coverPreviews} fallback={<Monogram name={name} />} />}
                  className="protected-image absolute inset-0 h-full w-full object-cover group-hover:scale-[1.02]"
                  style={mediaImageStyle(posterCrop)}
                />
              ) : (
                // Their covers, fanned; with none, or when every one fails, the initials
                <CoverFan covers={coverPreviews} fallback={<Monogram name={name} />} />
              )}

            </div>
          </div>
        </Link>

        {/* Three-dot menu — outside overflow-hidden, opens upward into poster */}
        {!isSelecting && (
          <div
            className="absolute bottom-1 right-1 z-20 hover-reveal-glass @[180px]:bottom-2 @[180px]:right-2"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
          >
            <AuthorCardActionsMenu authorId={id} slug={slug} name={name} firstName={firstName} lastName={lastName} />
          </div>
        )}
      </div>

      {/* Selection checkbox — top-left, visible in selection mode */}
      {isSelecting && (
        <div className="absolute left-1 top-1 z-10 @[180px]:left-2 @[180px]:top-2">
          <div
            className={`flex h-5 w-5 items-center justify-center rounded-sm border transition-colors ${
              isSelected
                ? "border-accent-primary bg-selection-bg text-fg-primary"
                : "glass-chip text-transparent"
            }`}
          >
            {isSelected && (
              <svg
                className="h-3 w-3"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2 6l3 3 5-5" />
              </svg>
            )}
          </div>
        </div>
      )}

      {/* Meta — navigates on click. The link covers the text, so the
          favourite star can sit above it */}
      <div className="card-details">
        <Link
          prefetch={false}
          href={href}
          aria-label={name}
          className={`absolute inset-0 z-10 ${isSelecting ? "pointer-events-none" : ""}`}
          tabIndex={-1}
        />
        <div className="card-body">
          {/* Names and nationality stay fully readable at every card width */}
          <CardHeading
            title={name}
            subtitle={nationality}
            action={
              isFavourite === undefined ? undefined : (
                <FavouriteToggle
                  favourite={isFavourite}
                  target={{ entity: "author", id }}
                  name={name}
                />
              )
            }
          />
          {/* Roles wrap as needed, with a minimum line when empty */}
          <PersonRoles roles={roles} preferKind={preferKind} preferRoles={preferRoles} className="mt-1" />
          {/* The works of every collection, which wrap whole on a narrow card */}
          <div className="mt-2.5 flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 font-mono text-micro text-fg-secondary">
            {years && <span>{years}</span>}
            <WorkCounts counts={workCounts} className="ml-auto text-right" />
          </div>
        </div>
      </div>
    </div>
  );
}
