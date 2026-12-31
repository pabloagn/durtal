// @vitest-environment happy-dom
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DropdownMenu, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Dialog } from "@/components/ui/dialog";
import { acquireSurface, hasOpenSurface } from "@/lib/ui/surface-state";

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 30)));
const key = (target: Element, name: string) =>
  act(() =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
const trigger = () =>
  host.querySelector('button[aria-haspopup="menu"]')! as HTMLButtonElement;
const items = () =>
  [...host.querySelectorAll('[role="menuitem"]')] as HTMLElement[];

function Menu({ run }: { run: () => void }) {
  return h(DropdownMenu, {
    label: "Actions",
    trigger: h("button", null, "Actions") as Parameters<
      typeof DropdownMenu
    >[0]["trigger"],
    children: [
      h(DropdownMenuItem, {
        key: "disabled",
        disabled: true,
        children: "Unavailable",
      }),
      h(DropdownMenuItem, {
        key: "edit",
        icon: h("svg"),
        shortcut: "E W",
        onClick: run,
        children: "Edit taxonomy",
      }),
      h(DropdownMenuItem, {
        key: "long",
        children: "A long command without an icon or shortcut",
      }),
    ],
  });
}

describe("shared dropdown keyboard and focus", () => {
  it("reopens on the first click when WebKit blurs the focused trigger before clicking", async () => {
    act(() => root.render(h(Menu, { run: () => {} })));
    act(() => trigger().click());
    await settle();
    key(items()[0], "Escape");
    expect(document.activeElement).toBe(trigger());
    act(() => trigger().blur());
    act(() => trigger().click());
    await settle();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(items()[0]);
  });

  it("includes unavailable actions in arrow navigation and returns focus on Escape", async () => {
    const run = vi.fn();
    act(() => root.render(h(Menu, { run })));
    act(() => trigger().click());
    await settle();
    expect(document.activeElement).toBe(items()[0]);
    key(items()[0], "End");
    expect(document.activeElement).toBe(items()[2]);
    key(items()[2], "ArrowDown");
    expect(document.activeElement).toBe(items()[0]);
    key(items()[0], "ArrowUp");
    expect(document.activeElement).toBe(items()[2]);
    key(items()[2], "Escape");
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(run).not.toHaveBeenCalled();
  });
  it("uses one Tab to close and restore its trigger, instead of tabbing through commands", async () => {
    act(() => root.render(h(Menu, { run: () => {} })));
    act(() => trigger().click()); await settle();
    expect(items().every(item => item.tabIndex === -1)).toBe(true);
    expect(hasOpenSurface()).toBe(true);
    key(items()[0], "Tab");
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(hasOpenSurface()).toBe(false);
  });
  it("finds labels by typing without activating an unavailable command", async () => {
    const run = vi.fn();
    act(() => root.render(h(Menu, { run })));
    act(() => trigger().click()); await settle();
    key(items()[0], "e"); expect(document.activeElement).toBe(items()[1]);
    key(items()[1], "d"); expect(document.activeElement).toBe(items()[1]);
    key(items()[1], "Home"); expect(document.activeElement).toBe(items()[0]);
    key(items()[0], "Enter");
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
  it("lets a newer surface own Escape even when focus is inside this menu", async () => {
    const close = vi.fn();
    act(() => root.render(h(Menu, { run: () => {} })));
    act(() => trigger().click()); await settle();
    const newer = acquireSurface(close);
    key(items()[0], "Escape");
    expect(close).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    newer.release();
    act(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });
  it("closes only the menu when focus is on its containing surface", async () => {
    const parentClose = vi.fn();
    const parent = acquireSurface(parentClose);
    try {
      act(() => root.render(h(Menu, { run: () => {} })));
      act(() => trigger().click()); await settle();
      act(() => (document.activeElement as HTMLElement).blur());
      key(document.body, "Escape");
      expect(host.querySelector('[role="menu"]')).toBeNull();
      expect(parentClose).not.toHaveBeenCalled();
      key(document.body, "Escape");
      expect(parentClose).toHaveBeenCalledOnce();
    } finally { parent.release(); }
  });
  it("closes only itself on Escape inside a panel that closes on any Escape (the reader's side panels)", async () => {
    const closePanel = vi.fn();
    const onDocument = vi.fn();
    document.addEventListener("keydown", onDocument);
    act(() =>
      root.render(
        h("div", { onKeyDown: (event: { key: string; defaultPrevented: boolean }) => { if (event.key === "Escape" && !event.defaultPrevented) closePanel(); } }, h(Menu, { run: () => {} })),
      ),
    );
    act(() => trigger().click());
    await settle();
    key(items()[1], "Escape");
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(closePanel).not.toHaveBeenCalled();
    expect(onDocument).not.toHaveBeenCalled();
    // With the menu shut, the next Escape is the panel's
    key(trigger(), "Escape");
    expect(closePanel).toHaveBeenCalledOnce();
    document.removeEventListener("keydown", onDocument);
  });
  it("activates a command once with the keyboard while keeping shortcut text separate", async () => {
    const run = vi.fn();
    act(() => root.render(h(Menu, { run })));
    act(() => trigger().click());
    await settle();
    expect(items()[1].querySelector(".dropdown-label")?.textContent).toBe(
      "Edit taxonomy",
    );
    expect(items()[1].querySelector(".dropdown-shortcut")?.textContent).toBe(
      "E W",
    );
    key(items()[1], "Enter");
    expect(run).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });
  it("returns the focus to its button after an item that acts in place (focus survey, cause 3)", async () => {
    const run = vi.fn();
    act(() => root.render(h(Menu, { run })));
    act(() => trigger().click());
    await settle();
    key(items()[1], "Enter");
    expect(run).toHaveBeenCalledOnce();
    await settle();
    expect(document.activeElement).toBe(trigger());
    // With the mouse too
    act(() => trigger().click());
    await settle();
    act(() => items()[1].click());
    await settle();
    expect(document.activeElement).toBe(trigger());
  });
  it("leaves the focus where an item put it (a field, a dialog)", async () => {
    const field = document.createElement("input");
    document.body.append(field);
    act(() => root.render(h(Menu, { run: () => field.focus() })));
    act(() => trigger().click());
    await settle();
    key(items()[1], "Enter");
    await settle();
    expect(document.activeElement).toBe(field);
    field.remove();
  });
  it("retains the floated menu's trigger ancestry for dialog focus restoration", async () => {
    function Probe() {
      const [open, setOpen] = useState(false);
      return h(
        "div",
        null,
        h(Menu, { run: () => setOpen(true) }),
        h(Dialog, {
          open,
          onClose: () => setOpen(false),
          title: "Edit",
          children: h("input", { "aria-label": "Title" }),
        }),
      );
    }
    act(() => root.render(h(Probe)));
    act(() => trigger().click());
    await settle();
    expect(
      host
        .querySelector('[role="menu"]')
        ?.parentElement?.querySelector("button"),
    ).toBe(trigger());
    key(items()[1], "Enter");
    await settle();
    expect(host.querySelector("dialog")?.hasAttribute("open")).toBe(true);
    act(() =>
      (
        host.querySelector(
          'dialog button[aria-label="Close Edit"]',
        ) as HTMLButtonElement
      ).click(),
    );
    await settle();
    expect(document.activeElement).toBe(trigger());
  });
});

// SLN-1249: the icon column is set by the menu, never found with :has(),
// which made every change to any page restyle it
describe("a menu's icon column", () => {
  const open = (children: ReturnType<typeof h>[]) => {
    act(() =>
      root.render(
        h(DropdownMenu, {
          trigger: h("button", null, "Open") as Parameters<typeof DropdownMenu>[0]["trigger"],
          children,
        }),
      ),
    );
    act(() => trigger().click());
    return host.querySelector(".dropdown-list") as HTMLElement;
  };

  it("is there when an item has an icon, from the first paint", () => {
    const list = open([
      h(DropdownMenuItem, { key: "a", children: "Plain" }),
      h(DropdownMenuItem, { key: "b", icon: h("svg"), children: "With icon" }),
    ]);
    expect(list.hasAttribute("data-icons")).toBe(true);
  });

  it("is not there when no item has one", () => {
    const list = open([h(DropdownMenuItem, { key: "a", children: "Plain" })]);
    expect(list.hasAttribute("data-icons")).toBe(false);
  });

  it("goes when the item with the icon goes", () => {
    function Changing() {
      const [withIcon, setWithIcon] = useState(true);
      return h(DropdownMenu, {
        trigger: h("button", null, "Open") as Parameters<typeof DropdownMenu>[0]["trigger"],
        children: [
          h(DropdownMenuItem, { key: "a", children: "Plain" }),
          withIcon ? h(DropdownMenuItem, { key: "b", icon: h("svg"), children: "With icon" }) : null,
          h("button", { key: "c", type: "button", "data-drop": "", onClick: () => setWithIcon(false) }, "Drop"),
        ],
      });
    }
    act(() => root.render(h(Changing)));
    act(() => trigger().click());
    const list = host.querySelector(".dropdown-list") as HTMLElement;
    expect(list.hasAttribute("data-icons")).toBe(true);
    act(() => (host.querySelector("[data-drop]") as HTMLElement).click());
    expect(list.hasAttribute("data-icons")).toBe(false);
  });

  it("and the sidebar's timer slot and the phone's card size, use no :has() rule", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/styles/globals.css", "utf8");
    const sidebar = readFileSync("src/components/layout/sidebar.tsx", "utf8");
    expect(css).not.toMatch(/:has\(\[data-menu-icon\]\)/);
    expect(sidebar).not.toMatch(/:has\(\[data-timer-chip\]\)/);
    // The phone's card size rules key off the row's data-view, as do the rows that set it
    expect(css).not.toMatch(/:has\(> \[data-catalogue-view/);
    for (const row of ["src/components/shared/entity-filters.tsx", "src/app/(catalogue)/ebooks/ebooks-filters.tsx", "src/components/collections/collections-view.tsx"])
      expect(readFileSync(row, "utf8"), row).toMatch(/data-view=\{/);
  });
});
