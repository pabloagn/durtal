"use server";

import { ExpectedActionError } from "@/lib/actions/expected-error";
import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  media,
  authors,
  editions,
  venues,
  commentAttachments,
  imageAdjustments,
} from "@/lib/db/schema";
import { cached, invalidate, CACHE_TAGS } from "@/lib/cache";
import {
  imageSourceIdentity,
  s3ImageSource,
  imageAdjustmentsSchema,
  enforceImagePolicy,
  type StoredImageAdjustments,
} from "@/lib/utils/image-adjustments";
import { updateMediaCropSchema } from "@/lib/validations/media";
import { atomic } from "@/lib/db/atomic";
import { withReadableErrors } from "@/lib/db/errors";
import { resultRows } from "@/lib/harmonization/store";
import { fingerprintSchema } from "@/lib/validations/records";
import {
  assertImageRevision,
  imagePresentationLocks,
  imageRevisionExtras,
  imageRevisionSql,
  STALE_IMAGE_PRESENTATION,
  type ImageSubject,
} from "@/lib/media/presentation-revision";
import { MAX_STRAIGHTEN, NO_CROP, mediaFrameAspect, sameCrop } from "@/lib/media/crop";
import {
  buildDisplayFiles,
  commitDisplay,
  displayFraming,
  editorCrop,
  mediaPolicy,
} from "@/lib/media/display";

/** The stored image behind an editor source. E-book covers have no adjustments. */
async function resolveImage(source: string, saving = false): Promise<{
  assetKey: string;
  sources: string[];
  monochrome: boolean;
  media: typeof media.$inferSelect | null;
  subject: ImageSubject;
  revision: string;
  storedSettings: unknown;
}> {
  const identity = imageSourceIdentity(z.string().max(4096).parse(source));
  if (!identity) throw new Error("This image is not a stored Durtal asset");
  const key = identity.key;
  // An uncropped key remains an alias, but saving requires the current revision.
  const item = await db.query.media.findFirst({
    where: or(
      eq(media.s3Key, key),
      eq(media.thumbnailS3Key, key),
      eq(media.uncroppedS3Key, key),
    ),
    extras: imageRevisionExtras("media"),
  });
  if (item)
    return {
      assetKey: item.s3Key,
      sources: [item.s3Key, item.thumbnailS3Key]
        .filter((k): k is string => !!k)
        .map(s3ImageSource),
      monochrome: !!item.authorId,
      media: item,
      subject: { kind: "media", id: item.id },
      revision: item.revision,
      storedSettings: item.storedSettings,
    };

  // Collection posters and backgrounds are media rows, resolved above.
  const [author, edition, venue, attachment] = await Promise.all([
    db.query.authors.findFirst({
      where: eq(authors.photoS3Key, key),
      columns: { id: true, photoS3Key: true },
      extras: imageRevisionExtras("author"),
    }),
    db.query.editions.findFirst({
      where: or(eq(editions.coverS3Key, key), eq(editions.thumbnailS3Key, key)),
      columns: { id: true, coverS3Key: true, thumbnailS3Key: true },
      extras: imageRevisionExtras("edition"),
    }),
    db.query.venues.findFirst({
      where: or(eq(venues.posterS3Key, key), eq(venues.thumbnailS3Key, key)),
      columns: { id: true, posterS3Key: true, thumbnailS3Key: true },
      extras: imageRevisionExtras("venue"),
    }),
    db.query.commentAttachments.findFirst({
      where: and(
        eq(commentAttachments.s3Key, key),
        eq(commentAttachments.isImage, true),
      ),
      columns: { id: true, s3Key: true },
      extras: imageRevisionExtras("attachment"),
    }),
  ]);
  let keys: (string | null)[];
  if (author) keys = [author.photoS3Key];
  else if (edition) keys = [edition.coverS3Key, edition.thumbnailS3Key];
  else if (venue) keys = [venue.posterS3Key, venue.thumbnailS3Key];
  else if (attachment) keys = [attachment.s3Key];
  else throw new ExpectedActionError(saving ? STALE_IMAGE_PRESENTATION : "Image not found");
  const validKeys = [...new Set(keys.filter((k): k is string => !!k))];
  const found = author ?? edition ?? venue ?? attachment!;
  return {
    assetKey: validKeys[0],
    sources: validKeys.map(s3ImageSource),
    monochrome: !!author,
    media: null,
    subject: {
      kind: author
        ? "author"
        : edition
          ? "edition"
          : venue
            ? "venue"
            : "attachment",
      id: found.id,
    },
    revision: found.revision,
    storedSettings: found.storedSettings,
  };
}

const getStored = cached(
  async () => db.select().from(imageAdjustments),
  ["image-adjustments"],
  [CACHE_TAGS.media],
);
export async function getImageAdjustmentStyles(): Promise<
  StoredImageAdjustments[]
> {
  return getStored();
}

export async function getImagePresentation(source: string) {
  const asset = await resolveImage(source);
  const settings = imageAdjustmentsSchema.parse(
    asset.storedSettings ?? {
      brightness: asset.media?.brightness ?? 100,
      contrast: asset.media?.contrast ?? 100,
    },
  );
  const framed = asset.media && mediaFrameAspect(asset.media.type) ? asset.media : null;
  const crop = framed ? editorCrop(framed) : null;
  // A painting or a perfume is shown whole: it turns and straightens, but
  // has no framing to zoom or move, so it starts and saves centred
  const contained = !!framed && (await mediaPolicy(framed)).fit === "contain";
  const centre = contained ? NO_CROP : crop;
  return {
    assetKey: asset.assetKey,
    source: s3ImageSource(asset.assetKey),
    revision: asset.revision,
    // The editor crops the uncropped image; every other view shows the crop
    preview: s3ImageSource(framed?.uncroppedS3Key ?? asset.assetKey),
    monochrome: asset.monochrome,
    settings: enforceImagePolicy(settings, asset.monochrome),
    crop: crop && centre
      ? { cropX: centre.x, cropY: centre.y, cropZoom: centre.zoom, turn: crop.turn ?? 0, straighten: crop.straighten ?? 0 }
      : null,
    aspect: framed && !contained ? mediaFrameAspect(framed.type) : null,
    contained,
  };
}

const presentationSchema = z
  .object({
    settings: imageAdjustmentsSchema,
    revision: fingerprintSchema,
    crop: updateMediaCropSchema
      .pick({ cropX: true, cropY: true, cropZoom: true })
      .extend({
        // SLN-333: a quarter turn, then a straightening of up to 45 degrees
        turn: z.number().int().min(0).max(270).multipleOf(90).default(0),
        straighten: z.number().int().min(-MAX_STRAIGHTEN).max(MAX_STRAIGHTEN).default(0),
      })
      .optional(),
  })
  .strict();

export async function saveImagePresentation(
  source: string,
  input: z.input<typeof presentationSchema>,
): Promise<StoredImageAdjustments & { revision: string }> {
  const data = presentationSchema.parse(input);
  const asset = await resolveImage(source, true);
  if (data.revision !== asset.revision)
    throw new ExpectedActionError(STALE_IMAGE_PRESENTATION);
  const item = asset.media;
  if (data.crop && (!item || !mediaFrameAspect(item.type)))
    throw new ExpectedActionError("This image does not support framed cropping");
  const settings = enforceImagePolicy(data.settings, asset.monochrome);

  if (!item) {
    const record = {
      assetKey: asset.assetKey,
      sources: asset.sources,
      settings,
      monochrome: asset.monochrome,
    };
    const results = await withReadableErrors(() =>
      atomic((d) => [
        ...imagePresentationLocks(asset.subject, asset.assetKey).map((query) =>
          d.execute(query),
        ),
        d.execute(assertImageRevision(asset.subject, data.revision)),
        d
          .insert(imageAdjustments)
          .values(record)
          .onConflictDoUpdate({
            target: imageAdjustments.assetKey,
            set: { ...record, updatedAt: sql`clock_timestamp()` },
          }),
        d.execute(sql`select ${imageRevisionSql(asset.subject)} as revision`),
      ]),
    );
    const revision = resultRows<{ revision: string }>(results.at(-1))[0]
      .revision;
    invalidateImages();
    return { ...record, revision };
  }

  // A crop is written into new files. The uncropped image is never modified.
  // Turn and straightening are kept only when set, so an upright crop reads as before
  const crop = data.crop && {
    x: data.crop.cropX,
    y: data.crop.cropY,
    zoom: data.crop.cropZoom,
    ...(data.crop.turn ? { turn: data.crop.turn } : {}),
    ...(data.crop.straighten ? { straighten: data.crop.straighten } : {}),
  };
  // A tone-only edit must not bake an old CSS zoom into replacement files.
  const framingChanged = crop && !sameCrop(crop, editorCrop(item));
  const files = framingChanged ? await buildDisplayFiles(item, crop) : null;
  const updated = await commitDisplay(
    item,
    files,
    {
      brightness: settings.brightness,
      contrast: settings.contrast,
      ...(framingChanged && displayFraming(crop)),
    },
    { settings, monochrome: asset.monochrome },
    { revision: data.revision },
  );
  if (!updated?.revision) throw new ExpectedActionError(STALE_IMAGE_PRESENTATION);
  invalidateImages();
  return {
    assetKey: updated.s3Key,
    revision: updated.revision,
    sources: [updated.s3Key, updated.thumbnailS3Key]
      .filter((k): k is string => !!k)
      .map(s3ImageSource),
    settings,
    monochrome: asset.monochrome,
  };
}

function invalidateImages() {
  invalidate(
    CACHE_TAGS.media,
    CACHE_TAGS.works,
    CACHE_TAGS.authors,
    CACHE_TAGS.collections,
    CACHE_TAGS.venues,
  );
}
