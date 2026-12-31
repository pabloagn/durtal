const imageSizes = {
  small: "w185",
  portrait: "h632",
  backdropPreview: "w780",
  poster: "w500",
  wide: "w1280",
  original: "original",
} as const;

/** TMDB supplies relative image paths. Reject arbitrary origins, queries and traversal. */
export function imagePath(path: string | null | undefined): string | null {
  return path && /^\/[a-zA-Z0-9_-]{1,128}\.(?:jpg|png|webp)$/i.test(path)
    ? path
    : null;
}

export function showImage(
  path: string | null | undefined,
  size: keyof typeof imageSizes = "poster",
): string {
  const value = imagePath(path);
  return value ? "https://image.tmdb.org/t/p/" + imageSizes[size] + value : "";
}
