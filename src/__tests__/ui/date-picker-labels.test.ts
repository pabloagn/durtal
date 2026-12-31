// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement as h, Fragment, StrictMode } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { DatePicker } from "@/components/ui/date-picker";
import { ReadingDateField } from "@/components/reading/dialogs/fields";

let root: Root | null;
let host: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  root = null;
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  host.remove();
  vi.restoreAllMocks();
});

function render(node: ReturnType<typeof h>) {
  root ??= createRoot(host);
  act(() => root!.render(node));
}

function control(label: string): HTMLButtonElement {
  const element = [...host.querySelectorAll("label")].find(node => node.textContent === label);
  expect(element, label).toBeDefined();
  expect(element!.htmlFor, label).not.toBe("");
  expect(element!.control, label).toBeInstanceOf(HTMLButtonElement);
  expect(element!.control).toBe(document.getElementById(element!.htmlFor));
  return element!.control as HTMLButtonElement;
}

function dates(firstId?: string, value = "2026-10-15") {
  return h(Fragment, null,
    h(DatePicker, { label: "Started", id: firstId, value }),
    h(DatePicker, { label: "Finished", value: "2026-10-16" }),
    h(DatePicker, { label: "Reminder", value: "2026-10-17" }),
  );
}

it("associates multiple automatic labels with distinct buttons and keeps IDs on rerender", () => {
  render(dates());
  const before = ["Started", "Finished", "Reminder"].map(label => control(label).id);
  expect(new Set(before).size).toBe(3);
  render(dates(undefined, "2026-10-18"));
  expect(["Started", "Finished", "Reminder"].map(label => control(label).id)).toEqual(before);
  expect(control("Started").dataset.draftValue).toBe("2026-10-18");
});

it("preserves explicit IDs while keeping the automatic fallback unconditional and stable", () => {
  render(dates());
  const automatic = control("Started").id;
  const sibling = control("Finished").id;
  render(dates("order-date"));
  expect(control("Started").id).toBe("order-date");
  expect(control("Finished").id).toBe(sibling);
  render(dates());
  expect(control("Started").id).toBe(automatic);
  expect(control("Finished").id).toBe(sibling);
});

it("associates the reading dialog's Started and Finished fields without caller IDs", () => {
  render(h(Fragment, null,
    h(ReadingDateField, { label: "Started", value: { date: "2026-10-15", precision: "day" }, onChange: () => {} }),
    h(ReadingDateField, { label: "Finished", value: { date: "2026-10-16", precision: "day" }, onChange: () => {} }),
  ));
  expect(control("Started").id).not.toBe(control("Finished").id);
  expect(control("Started").dataset.draftValue).toBe("2026-10-15");
  expect(control("Finished").dataset.draftValue).toBe("2026-10-16");
});

describe("server rendering and hydration", () => {
  it.each([false, true])("retains associated server IDs and DOM nodes (StrictMode=%s)", async strict => {
    const tree = strict ? h(StrictMode, null, dates("explicit-start")) : dates("explicit-start");
    host.innerHTML = renderToString(tree);
    const labels = ["Started", "Finished", "Reminder"];
    const before = labels.map(label => control(label));
    const ids = before.map(node => node.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe("explicit-start");
    const recovered: unknown[] = [];
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      root = hydrateRoot(host, tree, { onRecoverableError: error => recovered.push(error) });
      await Promise.resolve();
    });
    expect(recovered).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    labels.forEach((label, index) => {
      expect(control(label)).toBe(before[index]);
      expect(control(label).id).toBe(ids[index]);
    });
  });
});
