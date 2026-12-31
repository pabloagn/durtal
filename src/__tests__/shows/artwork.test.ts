// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  artworkStyle,
  defaultFrame,
  frameTravel,
  panFrame,
} from "@/lib/shows/artwork";
import { ArtPicker } from "@/components/shows/editors";
import { tracked } from "./fixture";

vi.mock("@/components/shows/provider", () => ({
  useShows: () => ({ act: save, busy: false }),
}));
vi.mock("@/components/shows/common", () => ({ displayDate: String }));
vi.mock("@/lib/notifications/toast", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: ReactNode }) => children,
  DialogFooter: ({ children }: { children: ReactNode }) => children,
}));
// Sizing is controlled below. No fixture needs to contact an image server.
vi.mock("@/components/shared/fade-image", () => ({
  FadeImage: ({ style, src }: { style: object; src: string }) =>
    createElement("img", { style, "data-src": src }),
}));

const save = vi.fn();
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  save.mockReset().mockResolvedValue(null);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.querySelector("[data-show-hero]")?.remove();
  container.remove();
  vi.unstubAllGlobals();
});

function button(name: string) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
  if (!button) throw Error("No button " + name);
  return button;
}
function preview(kind: string, width: number, height: number) {
  const box = container.querySelector<HTMLDivElement>(
    '[aria-label="Reposition ' + kind + '"]',
  )!;
  const image = box.querySelector("img")!;
  box.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  box.setPointerCapture = vi.fn();
  Object.defineProperties(image, {
    naturalWidth: { value: kind === "poster" ? 500 : 1280, configurable: true },
    naturalHeight: { value: kind === "poster" ? 750 : 720, configurable: true },
  });
  return {
    box,
    image,
    key(key: string) {
      act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    },
    pointer(type: string, x: number, y: number, pointerType = "mouse") {
      act(() => {
        box.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            isPrimary: true,
            pointerType,
            clientX: x,
            clientY: y,
          }),
        );
      });
    },
  };
}

it("uses the exact available travel, clamps at each edge and leaves unpannable axes alone", () => {
  const travel = frameTravel(640, 180, 1280, 720, 1);
  expect(travel).toEqual({ x: 0, y: 180 });
  expect(panFrame(defaultFrame("backdrop"), travel, -200, -45)).toEqual({
    x: 50,
    y: 37,
    zoom: 1,
  });
  const poster = { ...defaultFrame("poster"), zoom: 1.5 };
  const distance = frameTravel(200, 300, 500, 750, poster.zoom);
  expect(panFrame(poster, distance, -200, 300)).toEqual({
    x: 100,
    y: 0,
    zoom: 1.5,
  });
  expect(panFrame(poster, distance, 200, -300)).toEqual({
    x: 0,
    y: 100,
    zoom: 1.5,
  });
  expect(artworkStyle("poster", { x: 100, y: 0, zoom: 1.5 })).toEqual({
    objectPosition: "100% 0%",
    transformOrigin: "100% 0%",
    transform: "scale(1.5)",
  });
  expect(artworkStyle("backdrop")).toEqual({ objectPosition: "50% 12%" });
});

it("matches the hero ratio and saves mouse and touch adjustments independently across tabs", async () => {
  const hero = document.createElement("div");
  hero.dataset.showHero = "";
  hero.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 250);
  container.before(hero);
  const onClose = vi.fn();
  const show = {
    ...tracked(),
    backdrop: "/sky.jpg",
    defaultBackdrop: "/sky.jpg",
  };
  act(() =>
    root.render(createElement(ArtPicker, { show, initial: "poster", onClose })),
  );
  const poster = preview("poster", 200, 300);
  expect(button("Save artwork").disabled).toBe(true);
  poster.key("+");
  poster.pointer("pointerdown", 100, 150, "touch");
  poster.pointer("pointermove", 95, 150, "touch");
  poster.pointer("pointerup", 95, 150, "touch");
  expect(poster.image.style.transform).toBe("scale(1.05)");
  expect(poster.image.style.objectPosition).toBe("100% 50%");
  act(() => button("Backdrops").click());
  const wide = preview("backdrop", 400, 100);
  expect(Number.parseFloat(wide.box.style.aspectRatio)).toBe(4);
  wide.pointer("pointerdown", 55, 60);
  wide.pointer("pointermove", 100, 10);
  wide.pointer("pointerup", 100, 10);
  expect(wide.image.style.objectPosition).toBe("50% 52%");
  wide.key("ArrowUp");
  expect(wide.image.style.objectPosition).toBe("50% 53.6%");
  act(() => button("Posters").click());
  expect(preview("poster", 200, 300).image.style.objectPosition).toBe(
    "100% 50%",
  );
  await act(async () => button("Save artwork").click());
  expect(save).toHaveBeenCalledWith({
    type: "edit",
    id: 88,
    posterFrame: { x: 100, y: 50, zoom: 1.05 },
    backdropFrame: { x: 50, y: 53.6, zoom: 1 },
  });
  expect(onClose).toHaveBeenCalledOnce();
});

it("resets just the framing, reverts to the real default image, and keeps both drafts after an error", async () => {
  const show = {
    ...tracked(),
    defaultPoster: "/original.jpg",
    poster: "/alternate.jpg",
    customPoster: "/alternate.jpg",
    posterFrame: { x: 25, y: 0, zoom: 1.5 },
  };
  const onClose = vi.fn();
  act(() =>
    root.render(createElement(ArtPicker, { show, initial: "poster", onClose })),
  );
  act(() => button("Reset framing").click());
  expect(preview("poster", 200, 300).image.dataset.src).toContain(
    "/alternate.jpg",
  );
  save.mockRejectedValueOnce(Error("offline"));
  await act(async () => button("Save artwork").click());
  expect(save).toHaveBeenCalledWith({
    type: "edit",
    id: 88,
    posterFrame: null,
  });
  expect(onClose).not.toHaveBeenCalled();
  act(() => button("Use default").click());
  expect(preview("poster", 200, 300).image.dataset.src).toContain(
    "/original.jpg",
  );
  await act(async () => button("Save artwork").click());
  expect(save).toHaveBeenLastCalledWith({
    type: "edit",
    id: 88,
    poster: null,
    posterFrame: null,
  });
});

it("allows the first backdrop to be chosen and replaces the old poster crop when picking an alternative by keyboard", async () => {
  const show = {
    ...tracked(),
    defaultPoster: "/original.jpg",
    defaultBackdrop: null,
    posterFrame: { x: 70, y: 30, zoom: 1.2 },
  };
  act(() =>
    root.render(
      createElement(ArtPicker, { show, initial: "backdrop", onClose: vi.fn() }),
    ),
  );
  act(() => button("Choose backdrop 1").click());
  expect(preview("backdrop", 400, 100).image.dataset.src).toContain("/sky.jpg");
  act(() => button("Posters").click());
  act(() => {
    button("Current poster 1").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
  });
  expect(document.activeElement).toBe(button("Current poster 2"));
  const poster = preview("poster", 200, 300);
  expect(poster.image.dataset.src).toContain("/alternate.jpg");
  expect(poster.image.style.transform).toBe("");
  poster.key("-");
  expect(button("Reset framing").disabled).toBe(true);
  await act(async () => button("Save artwork").click());
  expect(save).toHaveBeenCalledWith({
    type: "edit",
    id: 88,
    poster: "/alternate.jpg",
    posterFrame: null,
    backdrop: "/sky.jpg",
    backdropFrame: null,
  });
});
