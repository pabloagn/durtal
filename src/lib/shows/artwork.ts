import { mediaImageStyle } from "@/lib/utils/media-style";
import type { ArtworkFrame } from "./types";

export type ArtKind = "poster" | "backdrop";

// A wide hero usually crops away the bottom of a landscape still. Leave some headroom.
export function defaultFrame(kind: ArtKind): ArtworkFrame {
  return { x: 50, y: kind === "poster" ? 50 : 12, zoom: 1 };
}

export function artworkStyle(kind: ArtKind, value?: ArtworkFrame | null) {
  const frame = value ?? defaultFrame(kind);
  return mediaImageStyle({ ...frame, zoom: frame.zoom * 100 });
}

export function sameFrame(a: ArtworkFrame, b: ArtworkFrame) {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

// With object-position and transform-origin sharing a focal point, the distance
// from 0% to 100% is exactly the excess of the zoomed, covering image.
export function frameTravel(
  width: number,
  height: number,
  naturalWidth: number,
  naturalHeight: number,
  zoom: number,
) {
  if (!width || !height || !naturalWidth || !naturalHeight)
    return { x: 0, y: 0 };
  const scale = Math.max(width / naturalWidth, height / naturalHeight) * zoom;
  return {
    x: Math.max(0, naturalWidth * scale - width),
    y: Math.max(0, naturalHeight * scale - height),
  };
}

export function panFrame(
  frame: ArtworkFrame,
  travel: { x: number; y: number },
  dx: number,
  dy: number,
): ArtworkFrame {
  const pan = (position: number, excess: number, delta: number) =>
    excess < 0.5 || !delta
      ? position
      : Math.max(
          0,
          Math.min(
            100,
            Math.round((position - (100 * delta) / excess) * 100) / 100,
          ),
        );
  return {
    x: pan(frame.x, travel.x, dx),
    y: pan(frame.y, travel.y, dy),
    zoom: frame.zoom,
  };
}
