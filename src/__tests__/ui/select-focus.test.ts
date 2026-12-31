// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Select } from "@/components/ui/select";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it.each([false, true])("returns focus to the trigger after choosing an option (compact: %s)", compact => {
  const onChange = vi.fn();
  act(() => root.render(createElement(Select, {
    ariaLabel: "Format", compact, value: "print", onChange,
    options: [{ value: "print", label: "Print" }, { value: "ebook", label: "eBook" }],
  })));
  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  act(() => trigger.click());
  // Pointer selection need not focus the trigger (notably in WebKit).
  const elsewhere = document.createElement("button");
  host.append(elsewhere);
  elsewhere.focus();
  expect(document.activeElement).toBe(elsewhere);
  const option = [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.startsWith("eBook"))!;
  act(() => option.click());
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange.mock.calls[0][0].target.value).toBe("ebook");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger);
});

it("does not choose a disabled option or close its list", () => {
  const onChange = vi.fn();
  act(() => root.render(createElement(Select, {
    ariaLabel: "Format", value: "print", onChange,
    options: [{ value: "print", label: "Print" }, { value: "ebook", label: "eBook", disabled: true }],
  })));
  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  act(() => trigger.click());
  act(() => host.querySelector<HTMLElement>('[aria-disabled="true"]')!.click());
  expect(onChange).not.toHaveBeenCalled();
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
});

it("scrolls only the floating options when navigating beyond the visible rows", () => {
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  try {
    act(() => root.render(createElement(Select, {
      ariaLabel: "Sort shows", floating: true, value: "recent",
      options: [{ value: "recent", label: "Recent" }, { value: "score", label: "TMDB score" }],
    })));
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    act(() => trigger.click());
    const list = host.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(trigger.getAttribute("aria-controls")).toBe(list.id);
    list.getBoundingClientRect = () => new DOMRect(10, 120, 180, 44);
    const next = list.children[1];
    next.getBoundingClientRect = () => new DOMRect(10, 164, 180, 44);
    act(() => { trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(trigger.getAttribute("aria-activedescendant")).toBe(next.id);
    expect(list.scrollTop).toBe(44);
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    scroll.mockRestore();
  }
});
