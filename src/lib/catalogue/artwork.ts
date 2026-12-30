import { mediaUrl } from "@/lib/s3/media-url";
import { showImage } from "@/lib/shows/image";

/** Shared thumbnail projections carry an S3 key or a TMDB image reference.
 * Only validated relative paths may be resolved against TMDB's image host. */
export function catalogueArtwork(reference: string) {
  return reference.startsWith("tmdb:")
    ? showImage(reference.slice(5), "small")
    : mediaUrl(reference);
}
