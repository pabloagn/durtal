// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  DefaultPortrait,
  PersonImagePicker,
} from "@/components/media/person-image-picker";
import { PersonArtworkProvider } from "@/components/shows/portrait-provider";
import { Portrait } from "@/components/shows/common";
import type { PersonData } from "@/lib/shows/types";

vi.mock("next/font/google", () => ({ EB_Garamond: () => ({ className: "" }) }));
vi.mock("@/components/shows/provider", () => ({ useShows: () => ({}) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: ReactNode }) => children,
  DialogFooter: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/shared/fade-image", () => ({
  FadeImage: ({
    style,
    src,
    onError,
  }: {
    style: object;
    src: string;
    onError: () => void;
  }) => createElement("img", { style, "data-src": src, onError }),
}));
vi.mock("@/hooks/use-show-lookup", () => ({
  useLookup: (url: string) => ({
    data: url.endsWith("?art=1") ? { durtal: { photo: data.photo } } : data,
    retry: vi.fn(),
  }),
}));

const data: PersonData = {
  id: 57,
  name: "Example",
  photo: "/person.jpg",
  biography: "",
  birthday: null,
  portraits: [
    { path: "/large.jpg", width: 1300, height: 1950 },
    { path: "/other.jpg" },
  ],
  credits: [
    { id: 1, title: "One", year: 2026, poster: null, backdrop: "/wide.jpg" },
    { id: 2, title: "Two", year: 2024, poster: null, backdrop: "/wide.jpg" },
    { id: 3, title: "Three", year: null, poster: null, backdrop: null },
  ],
};
const choose = vi.fn();
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  choose.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function picker(slot: "poster" | "background", busy = false) {
  act(() =>
    root.render(
      createElement(PersonImagePicker, {
        personId: data.id,
        slot,
        name: data.name,
        busy,
        onChoose: choose,
        onClose: vi.fn(),
      }),
    ),
  );
  return {
    options: host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
    save: host.querySelector<HTMLButtonElement>(
      "button[data-variant=primary]",
    )!,
  };
}
it("keeps the default portrait remote until Save and adjust is pressed", () => {
  act(() =>
    root.render(
      createElement(DefaultPortrait, {
        personId: data.id,
        busy: false,
        onChoose: choose,
      }),
    ),
  );
  expect(host.querySelector("img")?.dataset.src).toContain("/h632/person.jpg");
  expect(choose).not.toHaveBeenCalled();
  act(() => host.querySelector("button")!.click());
  expect(choose).toHaveBeenCalledExactlyOnceWith(
    "https://image.tmdb.org/t/p/original/person.jpg",
  );
});
it("previews large portraits, confirms the original exactly once and refuses a broken choice", () => {
  const { options, save } = picker("poster");
  expect(options).toHaveLength(2);
  expect(save.disabled).toBe(true);
  const first = options[0].querySelector("img")!;
  expect(first.dataset.src).toContain("/h632/large.jpg");
  expect(options[0].textContent).toContain("1300 × 1950");
  act(() => options[0].click());
  expect(choose).not.toHaveBeenCalled();
  act(() => {
    first.dispatchEvent(new Event("error"));
  });
  expect(save.disabled).toBe(true);
  expect(options[0].disabled).toBe(true);
  act(() => options[1].click());
  act(() => save.click());
  picker("poster", true);
  act(() => save.click());
  expect(choose).toHaveBeenCalledExactlyOnceWith(
    "https://image.tmdb.org/t/p/original/other.jpg",
  );
});
it("offers only distinct production backdrops with their titles", () => {
  const { options, save } = picker("background");
  expect(options).toHaveLength(1);
  expect(options[0].getAttribute("aria-label")).toBe("One (2026)");
  expect(options[0].querySelector("img")!.dataset.src).toContain(
    "/w780/wide.jpg",
  );
  act(() => options[0].click());
  act(() => save.click());
  expect(choose).toHaveBeenCalledExactlyOnceWith(
    "https://image.tmdb.org/t/p/original/wide.jpg",
  );
});
it("updates every matching portrait and its framing, then returns to the provider on removal", () => {
  act(() =>
    root.render(
      createElement(PersonArtworkProvider, {
        children: [57, 58, 57].map((personId, index) =>
          createElement(Portrait, {
            key: index,
            personId,
            name: "Namesake",
            photo: "/default.jpg",
          }),
        ),
      }),
    ),
  );
  function change(portrait: string | null) {
    act(() => {
      window.dispatchEvent(
        new CustomEvent("durtal:person-art-changed", {
          detail: {
            personId: 57,
            portrait,
            portraitCrop: portrait
              ? { x: 19, y: 73, zoom: 120, contrast: 92 }
              : null,
          },
        }),
      );
    });
    return [...host.querySelectorAll("img")];
  }
  const output = change("/api/s3/read?key=custom");
  expect(output.map((item) => item.dataset.src)).toEqual([
    "/api/s3/read?key=custom",
    expect.stringContaining("/h632/default.jpg"),
    "/api/s3/read?key=custom",
  ]);
  expect(output[0].style.objectPosition).toBe("19% 73%");
  expect(output[2].style.filter).toContain("contrast(92%)");
  expect(
    change(null).every((item) =>
      item.dataset.src?.endsWith("/h632/default.jpg"),
    ),
  ).toBe(true);
});
