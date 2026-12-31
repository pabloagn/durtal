"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FadeImage } from "@/components/shared/fade-image";
import { mediaFrameAspect } from "@/lib/media/crop";
import { showImage } from "@/lib/shows/image";
import {
  artworkStyle,
  defaultFrame,
  frameTravel,
  panFrame,
  sameFrame,
  type ArtKind,
} from "@/lib/shows/artwork";
import type { ArtworkFrame } from "@/lib/shows/types";

// A phone, the desktop sidebar and browser zoom all affect the real hero's
// aspect ratio. Observe it behind the dialog instead of assuming a 16:9 crop.
function useHeroAspect() {
  const [aspect, setAspect] = useState(16 / 9);
  useLayoutEffect(() => {
    const hero = document.querySelector("[data-show-hero]");
    if (!hero) return;
    const measure = () => {
      const { width, height } = hero.getBoundingClientRect();
      if (width && height) setAspect(width / height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(hero);
    return () => observer.disconnect();
  }, []);
  return aspect;
}

function travel(el: HTMLDivElement, zoom: number) {
  const image = el.querySelector("img");
  const { width, height } = el.getBoundingClientRect();
  return frameTravel(
    width,
    height,
    image?.naturalWidth ?? 0,
    image?.naturalHeight ?? 0,
    zoom,
  );
}

export function ArtworkPreview({
  kind,
  path,
  frame,
  onChange,
  disabled,
}: {
  kind: ArtKind;
  path: string;
  frame: ArtworkFrame;
  onChange: (value: ArtworkFrame) => void;
  disabled: boolean;
}) {
  const heroAspect = useHeroAspect();
  const aspect = kind === "poster" ? mediaFrameAspect("poster")! : heroAspect;
  const hint = useId();
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    frame: ArtworkFrame;
    travel: ReturnType<typeof travel>;
  } | null>(null);
  const percent = Math.round(frame.zoom * 100);
  const adjustZoom = (value: number) =>
    onChange({ ...frame, zoom: Math.min(300, Math.max(100, value)) / 100 });
  const reset = () => onChange(defaultFrame(kind));

  return (
    <div className="@container space-y-2">
      <div
        role="group"
        tabIndex={disabled ? -1 : 0}
        aria-label={"Reposition " + kind}
        aria-describedby={hint}
        aria-disabled={disabled}
        className="relative mx-auto touch-none select-none overflow-hidden rounded-sm bg-bg-tertiary cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-primary"
        style={{
          aspectRatio: String(aspect),
          width: `min(100%, ${aspect * 34}dvh, ${aspect * 21}rem)`,
        }}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0 || !event.isPrimary) return;
          const el = event.currentTarget;
          event.preventDefault();
          el.focus({ preventScroll: true });
          el.setPointerCapture(event.pointerId);
          drag.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            frame,
            travel: travel(el, frame.zoom),
          };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || disabled || start.id !== event.pointerId) return;
          onChange(
            panFrame(
              start.frame,
              start.travel,
              event.clientX - start.x,
              event.clientY - start.y,
            ),
          );
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onKeyDown={(event) => {
          if (disabled || event.metaKey || event.ctrlKey || event.altKey)
            return;
          const step = event.shiftKey ? 10 : 2;
          const dx =
            event.key === "ArrowLeft"
              ? -step
              : event.key === "ArrowRight"
                ? step
                : 0;
          const dy =
            event.key === "ArrowUp"
              ? -step
              : event.key === "ArrowDown"
                ? step
                : 0;
          if (dx || dy)
            onChange(
              panFrame(frame, travel(event.currentTarget, frame.zoom), dx, dy),
            );
          else if (event.key === "+" || event.key === "=")
            adjustZoom(percent + 5);
          else if (event.key === "-") adjustZoom(percent - 5);
          else if (event.key === "Home") reset();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <FadeImage
          src={showImage(path, kind === "poster" ? "poster" : "wide")}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 size-full object-cover"
          style={{
            ...artworkStyle(kind, frame),
            transitionProperty: "opacity",
          }}
          fallback={
            <span className="absolute inset-0 grid place-items-center p-2 text-center text-xs text-fg-secondary [overflow-wrap:anywhere]">
              Image unavailable
            </span>
          }
        />
      </div>
      <p id={hint} className="text-center text-xs text-fg-secondary">
        {kind === "poster" && percent === 100
          ? "Zoom in, then drag to reposition."
          : "Drag to reposition."}
        <span className="sr-only">
          {" "}
          Use arrow keys to move, plus and minus to zoom, or Home to reset.
        </span>
      </p>
      <div className="mx-auto flex max-w-lg items-center gap-3">
        <label className="flex min-w-0 flex-1 items-center gap-3 text-xs">
          Zoom
          <input
            type="range"
            min={100}
            max={300}
            step={1}
            disabled={disabled}
            value={percent}
            aria-label="Zoom"
            aria-valuetext={percent + "%"}
            className="crop-range-slider min-w-12 flex-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-primary"
            onChange={(event) => adjustZoom(event.target.valueAsNumber)}
          />
          <span className="w-12 shrink-0 text-right tabular-nums text-fg-secondary">
            {percent}%
          </span>
        </label>
        <Button
          aria-label="Reset framing"
          data-tooltip="Reset framing"
          className="-mr-3"
          variant="ghost"
          disabled={disabled || sameFrame(frame, defaultFrame(kind))}
          onClick={reset}
        >
          <RotateCcw strokeWidth={1.5} />
          <span className="hidden @min-[20rem]:inline">Reset framing</span>
          <span className="@min-[20rem]:hidden">Reset</span>
        </Button>
      </div>
    </div>
  );
}
