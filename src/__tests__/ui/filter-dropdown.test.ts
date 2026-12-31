// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FilterDropdown, type AnyFilterGroup } from "@/components/shared/filter-dropdown";
import { useLazyOptions } from "@/hooks/use-lazy-options";

// Filter options that load on first use, and long option lists

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const click = (el: Element | null) => act(() => (el as HTMLElement).click());
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text)) ?? null;

describe("useLazyOptions", () => {
  function Probe({ load }: { load: () => Promise<string[]> }) {
    const { value, failed, start } = useLazyOptions(load);
    return createElement(
      "div",
      null,
      createElement("button", { onClick: start }, "start"),
      createElement("span", { id: "state" }, failed ? "failed" : value ? value.join(",") : "none"),
    );
  }
  const state = () => host.querySelector("#state")?.textContent;

  it("loads once, however often it is started", async () => {
    let resolve: (v: string[]) => void = () => {};
    const load = vi.fn(() => new Promise<string[]>((r) => (resolve = r)));
    act(() => root.render(createElement(Probe, { load })));
    expect(state()).toBe("none");
    click(button("start"));
    click(button("start"));
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => resolve(["a", "b"]));
    expect(state()).toBe("a,b");
    click(button("start"));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("starts again after a failed load", async () => {
    const load = vi
      .fn<() => Promise<string[]>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(["a"]);
    act(() => root.render(createElement(Probe, { load })));
    click(button("start"));
    await settle();
    expect(state()).toBe("failed");
    click(button("start"));
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(state()).toBe("a");
  });
});

describe("FilterDropdown", () => {
  const people = Array.from({ length: 250 }, (_, i) => ({ value: `p${i}`, label: `Person ${i}` }));
  const groups: AnyFilterGroup[] = [{ key: "cast", label: "Cast", options: people }];
  const render = (props: Partial<Parameters<typeof FilterDropdown>[0]> = {}) =>
    act(() =>
      root.render(
        createElement(FilterDropdown, {
          groups,
          activeFilters: {},
          onFilterChange: () => {},
          onClearAll: () => {},
          ...props,
        }),
      ),
    );
  const rows = () => host.querySelectorAll("label").length;
  const countLine = () =>
    [...host.querySelectorAll("p")].map((p) => p.textContent).find((t) => t?.includes("shown")) ?? null;

  it("anchors a searchable Roles list inside its dialog without scrolling the trigger", () => {
    const dialog = document.createElement("dialog");
    document.body.append(dialog);
    dialog.append(host);
    dialog.getBoundingClientRect = () => new DOMRect(50, 20, 320, 400);
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    try {
      render({ floating: true, triggerLabel: "Roles", groups: [{ key: "job", label: "Roles", options: people }] });
      const trigger = button("Roles")!;
      let top = 340;
      trigger.getBoundingClientRect = () => new DOMRect(240, top, 112, 44);
      click(trigger);
      const panel = host.querySelector<HTMLElement>("[data-filter-panel]")!;
      panel.getBoundingClientRect = () => new DOMRect(
        parseFloat(panel.style.left), parseFloat(panel.style.top) - 6, 272, 200,
      );
      window.dispatchEvent(new Event("resize"));
      expect(panel.id).toBe(trigger.getAttribute("aria-controls"));
      expect(panel.style.maxWidth).toBe("288px");
      expect(panel.style.maxHeight).toBe("308px");
      expect(panel.getBoundingClientRect().bottom).toBe(336);
      expect(panel.querySelector("input[type=search]")).toBeTruthy();
      expect(panel.querySelector("button[aria-expanded]")).toBeNull();
      top = 84;
      window.dispatchEvent(new Event("resize"));
      expect(panel.getBoundingClientRect().top).toBe(132);
      expect(panel.style.maxHeight).toBe("280px");
      click(button("Done"));
      expect(document.activeElement).toBe(trigger);
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      scroll.mockRestore();
      dialog.remove();
    }
  });

  it("keeps Done in view when a group expands without fighting manual scrolling", () => {
    const observed = new Set<Element>();
    let resize!: () => void;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe(element: Element) { observed.add(element); }
      disconnect() { observed.clear(); }
    });
    try {
      render({ groups: [{ key: "year", label: "Year", options: [] }, ...groups] });
      click(button("Filter"));
      const panel = host.querySelector<HTMLElement>("[data-filter-panel]")!;
      expect(observed.has(panel)).toBe(true);
      const scroll = vi.fn();
      panel.scrollIntoView = scroll;
      let height = 100;
      panel.getBoundingClientRect = () => new DOMRect(16, innerHeight - 150, 288, height);
      resize();
      expect(scroll).not.toHaveBeenCalled();
      expect(button("Cast")?.getAttribute("aria-expanded")).toBe("false");
      const group = button("Cast")!.parentElement!;
      const pane = group.parentElement!;
      pane.getBoundingClientRect = () => new DOMRect(16, 100, 288, 200);
      group.getBoundingClientRect = () => new DOMRect(16, 260, 288, 420);
      const measure = vi.spyOn(HTMLLabelElement.prototype, "getBoundingClientRect")
        .mockReturnValue(new DOMRect(16, 352, 288, 44));
      click(button("Cast"));
      measure.mockRestore();
      expect(pane.scrollTop).toBe(160);
      expect(button("Cast")?.getAttribute("aria-expanded")).toBe("true");
      height = 400;
      resize();
      expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
      resize();
      height = 320;
      resize();
      expect(scroll).toHaveBeenCalledTimes(1);
      click(button("Done"));
      expect(observed.has(panel)).toBe(false);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it("lists 200 options of a long group and says how many there are", () => {
    render();
    click(button("Filter"));
    expect(rows()).toBe(200);
    expect(countLine()).toBe("200 of 250 shown. Type to narrow.");
  });

  it("keeps chosen options listed past the limit", () => {
    render({ activeFilters: { cast: ["p240", "p249"] } });
    click(button("Filter"));
    expect(rows()).toBe(202);
    const labels = [...host.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels).toContain("Person 240");
    expect(labels).toContain("Person 249");
    expect(countLine()).toBe("202 of 250 shown. Type to narrow.");
  });

  it("searches a long group's options ignoring accents and case (SLN-881)", () => {
    const names = ["Jean-Luc Godard", "Agnès Varda", "Éric Rohmer", ...people.slice(0, 20).map((p) => p.label)];
    render({ groups: [{ key: "cast", label: "Cast", options: names.map((label, i) => ({ value: `n${i}`, label })) }] });
    click(button("Filter"));
    const search = host.querySelector('input[aria-label="Search cast"]') as HTMLInputElement;
    const typeIn = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const labels = () => [...host.querySelectorAll("label")].map((l) => l.textContent);
    typeIn("ERIC");
    expect(labels()).toEqual(["Éric Rohmer"]);
    typeIn("agnés");
    expect(labels()).toEqual(["Agnès Varda"]);
    typeIn("jean luc");
    expect(labels()).toEqual(["Jean-Luc Godard"]);
  });

  it("announces no matches under a group search and clears the message when matches return", () => {
    render();
    click(button("Filter"));
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search cast"]')!;
    const type = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    type("zzzz-no-match");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("No matches");
    expect(rows()).toBe(0);
    type("Person 1");
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(rows()).toBeGreaterThan(0);
  });

  it("has no count line when every option is listed", () => {
    render({ groups: [{ key: "cast", label: "Cast", options: people.slice(0, 20) }] });
    click(button("Filter"));
    expect(rows()).toBe(20);
    expect(countLine()).toBeNull();
  });

  it("starts the load on the first sign of use, and says it is loading or failed", () => {
    const onIntent = vi.fn();
    render({ groups: [], onIntent, loading: true });
    act(() => {
      button("Filter")!.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    expect(onIntent).toHaveBeenCalledTimes(1);
    click(button("Filter"));
    expect(onIntent).toHaveBeenCalledTimes(2);
    expect(host.querySelector("[role=status]")?.textContent).toBe("Loading filters…");
    render({ groups: [], onIntent, failed: true });
    expect(host.querySelector("[role=alert]")?.textContent).toContain("did not load");
  });
});
