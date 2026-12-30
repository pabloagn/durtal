import { expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

// SLN-1149: a phone held sideways (touch on a short screen) shows no key
// hints, uses the same labelled drawer and gets the phone's sort menu. The
// browsers are measured by hand at 844×390; this pins the rules.
const read = (file: string) => readFileSync(path.resolve(__dirname, "../..", file), "utf8");

it("defines one variant for a phone held sideways", () => {
  expect(read("styles/globals.css")).toContain(
    "@custom-variant sideways (@media (pointer: coarse) and (max-height: 600px));",
  );
});

it("shows key hints only where a fine pointer is attached", () => {
  const palette = read("components/layout/command-palette.tsx");
  expect(palette).toMatch(/className="hidden items-center gap-4 border-t [^"]*any-pointer-fine:flex"/);
  expect(palette).toMatch(/<span className="hidden any-pointer-fine:contents">\s*<KeyCombo/);
  expect(read("components/layout/sidebar.tsx")).toContain('rail ? "" : "docked:any-pointer-fine:inline"');
  expect(read("components/ebooks/catalogue-read-action.tsx")).toContain('"hidden sm:any-pointer-fine:group-aria-selected:inline"');
});

it("keeps the phone drawer and page offsets together across rotation", () => {
  const shell = read("components/layout/shell.tsx");
  expect(shell).toContain("(width < 48rem), (pointer: coarse) and (max-height: 600px)");
  expect(shell).toContain("docked:ml-(--sidebar-w) docked:pt-0");
  expect(read("components/layout/mobile-nav-bar.tsx")).toContain("docked:hidden");
  expect(read("styles/globals.css")).toContain(
    "@custom-variant docked (@media (width >= 48rem) and ((height > 600px) or (not (pointer: coarse))));",
  );
});
