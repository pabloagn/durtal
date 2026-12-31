// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

const audit = readFileSync("scripts/qa/shows-audit.js", "utf8");

function inspect(markup: string, coarse = false) {
  document.body.innerHTML = `<main><nav aria-label="Shows"></nav>${markup}</main>`;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: coarse && query === "(pointer: coarse)" }));
  for (const el of document.querySelectorAll("[data-box]")) {
    const [x, y, width, height] = el.getAttribute("data-box")!.split(",").map(Number);
    el.getBoundingClientRect = () => new DOMRect(x, y, width, height);
  }
  return (0, eval)(audit) as { counts: { controls: number }; issues: [string, string][] };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("detects the mismatched Diary selects even in an unmarked row", () => {
  const result = inspect(`
    <div>
      <button role="combobox" data-box="18,24,87,20">All years</button>
      <div><button role="combobox" data-box="117,18,256,32">All shows</button></div>
    </div>`);
  expect(result.counts.controls).toBe(2);
  expect(result.issues.map(([kind]) => kind)).toContain("control heights");
  expect(result.issues.map(([kind]) => kind)).toContain("control alignment");
});

it("checks the expanded panel independently of its toolbar and inner search", () => {
  const panel = `
    <div data-show-controls>
      <button data-list-focus="filters" data-box="176,75,112,44">Filter</button>
      <div class="glass" data-filter-panel data-box="16,125,272,420">
        <button aria-expanded="false" data-box="16,125,272,44">Viewing year</button>
        <button aria-expanded="true" data-box="16,169,272,44">Show</button>
        <input type="search" data-box="28,213,248,44">
      </div>
    </div>`;
  const result = inspect(panel, true);
  expect(result.counts.controls).toBe(1);
  expect(result.issues).toEqual([]);
  vi.stubGlobal("innerHeight", 480);
  const broken = inspect(panel.replace("169,272,44", "169,260,32"), true);
  expect(broken.issues.map(([kind]) => kind)).toEqual(["filter below viewport", "filter group alignment"]);
});
