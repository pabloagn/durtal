"use client";

import { usePreference, useViewModePreference } from "@/lib/hooks/use-preference";
import { LIST_PREFERENCES } from "@/lib/preferences";
import { ViewModeSwitcher } from "@/components/books/view-mode-switcher";
import { GridSizeSlider } from "@/components/books/grid-size-slider";
import { COL_CLASSES } from "@/components/shared/grid-columns";
import { Mosaic, MosaicImage, mosaicPerRow } from "@/components/shared/mosaic";
import { CoverFan } from "@/components/shared/no-photo";
import { COVER_BLANK, CoverLetter } from "@/components/books/cover-letter";
import { mediaCrop } from "@/lib/utils/media-style";
import { collectionCountLine, EMPTY_COUNT_LINE } from "@/lib/collections/counts";
import { CollectionCard, collectionPoster, type CollectionCardData } from "./collection-card";
import { catalogueArtwork } from "@/lib/catalogue/artwork";
import { mediaUrl } from "@/lib/s3/media-url";

const VIEW = LIST_PREFERENCES.collections.view;
const GRID = LIST_PREFERENCES.collections.grid;

function useCollectionsView() {
  return useViewModePreference(VIEW.key, VIEW.modes, VIEW.fallback);
}

function useCollectionsSize() {
  return usePreference(GRID.key, GRID.fallback);
}

/** The view switch of the collections list (grid or mosaic) and its size slider */
export function CollectionsViewSwitcher() {
  const [view, setView] = useCollectionsView();
  const [size, setSize] = useCollectionsSize();
  return (
    // `data-view`: the view the switch shows, for the phone's card size rules (SLN-1249)
    <div className="flex shrink-0 items-center justify-end gap-3" data-view={view}>
      <ViewModeSwitcher
        value={view}
        onChange={(mode) => {
          const next = VIEW.modes.find((m) => m === mode);
          if (next) setView(next);
        }}
        availableModes={VIEW.modes}
      />
      <GridSizeSlider value={size} onChange={setSize} />
    </div>
  );
}

/** The collections in the saved view: cards, or a mosaic of their posters */
export function CollectionsView({
  collections,
}: {
  /** Each card's icon comes drawn from the server, so the icon set stays off this page */
  collections: { collection: CollectionCardData; covers: string[]; icon?: React.ReactNode }[];
}) {
  const [view] = useCollectionsView();
  const [size] = useCollectionsSize();
  if (view === "mosaic")
    return (
      <Mosaic
        aspect={2 / 3}
        perRow={mosaicPerRow(size)}
        items={collections.map(({ collection, covers }) => {
          const poster = collectionPoster(collection.media);
          return {
            key: collection.id,
            href: `/collections/${collection.id}`,
            title: collection.name,
            subtitle: collection.countLine ?? collectionCountLine(collection) ?? EMPTY_COUNT_LINE,
            aspect: 2 / 3,
            media: (
              <MosaicImage
                src={poster ? mediaUrl(poster.thumbnailS3Key ?? poster.s3Key) : null}
                crop={poster ? mediaCrop(poster) : null}
                fallback={
                  covers.length ? <CoverFan covers={covers.map(catalogueArtwork)} /> : <span className={`absolute inset-0 ${COVER_BLANK}`}><CoverLetter title={collection.name} /></span>
                }
              />
            ),
          };
        })}
      />
    );
  return (
    <div className="@container">
      <div data-catalogue-grid="" data-grid-density={size} className={`grid gap-4 ${COL_CLASSES[size] ?? COL_CLASSES[GRID.fallback]}`}>
        {collections.map(({ collection, covers, icon }) => (
          <CollectionCard key={collection.id} collection={collection} covers={covers} icon={icon} />
        ))}
      </div>
    </div>
  );
}
