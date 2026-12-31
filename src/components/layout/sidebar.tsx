"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useCallback, useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react";
import { NAV_SECTIONS, isSectionActive } from "@/lib/navigation";
import { SECTION_ICONS } from "@/components/shortcuts/section-icons";
import { GO_TO, shortcutProps } from "@/lib/shortcuts/shortcuts";
import { SIDEBAR } from "@/lib/preferences";
import { TimerChip } from "@/components/reading/timer-chip";
import { CapAligned } from "@/components/shared/cap-aligned";
import { NotificationCentre } from "./notification-centre";
import { useIsMac } from "@/components/shortcuts/kbd";

/**
 * Only the docked sidebar can collapse. The phone drawer shows labels in
 * both orientations, even before the browser reports its viewport.
 */
export function Sidebar({
  width,
  desktopWidth = width,
  compactWidth = width,
  widthMotionReady = true,
  onWidthChange,
  onToggle,
  onCommandPalette,
  drawer,
  drawerOpen,
  onDrawerClose,
}: {
  width: number;
  desktopWidth?: number;
  compactWidth?: number;
  widthMotionReady?: boolean;
  onWidthChange: (width: number) => void;
  onToggle: () => void;
  onCommandPalette: () => void;
  /** The phone navigation bar opens this drawer */
  drawer: boolean;
  drawerOpen: boolean;
  onDrawerClose: () => void;
}) {
  const pathname = usePathname();
  const mac = useIsMac();
  const isDragging = useRef(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [dragging, setDragging] = useState(false);

  // An icon rail: its icons need names and tooltips. The drawer shows labels.
  const rail = !drawer && width <= SIDEBAR.collapsed;
  const closeOnClick = drawerOpen ? onDrawerClose : undefined;

  // Focus moves into the drawer when it opens
  useEffect(() => {
    if (drawerOpen) closeRef.current?.focus();
  }, [drawerOpen]);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    isDragging.current = true;
    setDragging(true);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDragging.current) return;
      let newWidth = e.clientX;

      // Snap logic
      if (newWidth < SIDEBAR.min) {
        newWidth = SIDEBAR.collapsed;
      } else if (newWidth > SIDEBAR.max) {
        newWidth = SIDEBAR.max;
      }

      onWidthChange(newWidth);
    },
    [onWidthChange],
  );

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    if (!isDragging.current) return;
    isDragging.current = false;
    setDragging(false);
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
  }, []);

  // Prevent text selection while dragging
  useEffect(() => {
    if (dragging) {
      document.body.style.userSelect = "none";
      document.body.style.cursor = "col-resize";
    } else {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    }
    return () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, [dragging]);

  return (
    <aside
      id="app-sidebar"
      ref={sidebarRef}
      aria-label="Main navigation"
      // The drawer shows at once when it opens (so it can take focus) and
      // hides after it slides out
      className={`sidebar-responsive-width bg-bg-secondary docked:glass-bar docked:bg-transparent fixed left-0 top-0 z-50 flex h-dvh w-64 max-w-[85vw] flex-col border-r border-glass-border print:hidden docked:visible docked:z-40 docked:w-(--sidebar-w) docked:max-w-none docked:translate-x-0 ${
        drawerOpen
          ? "visible translate-none transition-[width,translate]"
          : "invisible -translate-x-full transition-[width,translate,visibility]"
      } ${dragging || !widthMotionReady ? "transition-none" : "duration-200"}`}
      style={{ "--sidebar-w-desktop": `${desktopWidth}px`, "--sidebar-w-compact": `${compactWidth}px` } as React.CSSProperties}
    >
      {/* The toggle stays in the same icon column in both desktop states. */}
      <div className="flex h-14 shrink-0 items-center gap-2 overflow-hidden px-5 font-serif text-2xl docked:pl-1.5 docked:pr-3">
        <CapAligned height={44} className="hidden w-11 docked:block">
          <button
            type="button"
            onClick={onToggle}
            aria-label={rail ? "Expand navigation" : "Collapse navigation"}
            aria-expanded={!rail}
            aria-controls="app-sidebar"
            data-tooltip={rail ? "Expand navigation" : "Collapse navigation"}
            data-tooltip-expanded="true"
            data-tooltip-side="right"
            className="inline-flex h-11 w-11 items-center justify-center rounded-sm text-fg-secondary transition-colors duration-150 hover:bg-bg-tertiary/50 hover:text-fg-primary focus-visible:-outline-offset-2"
          >
            {rail ? <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} /> : <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} />}
          </button>
        </CapAligned>
        <div className={`flex min-w-0 flex-1 font-serif text-2xl tracking-tight ${rail ? "docked:invisible" : ""}`}>
          <Link
            href="/"
            onClick={closeOnClick}
            className="text-fg-primary whitespace-nowrap touch-hit"
          >
            Durtal
          </Link>
          <CapAligned height={44} className="-mr-3 ml-auto docked:hidden">
            <button
              ref={closeRef}
              type="button"
              onClick={onDrawerClose}
              aria-label="Close navigation"
              data-tooltip="Close navigation"
              {...shortcutProps("escape")}
              data-tooltip-side="bottom"
              className="inline-flex h-11 w-11 items-center justify-center rounded-sm text-fg-secondary transition-colors duration-150 hover:bg-bg-tertiary/50 hover:text-fg-primary"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </CapAligned>
        </div>
      </div>

      {/* Search trigger. On touch it and the links below are 44 px high, and 44 px wide in the rail (SLN-541) */}
      <div className="shrink-0 overflow-hidden pl-1.5 pr-[5px] pb-2">
        <button
          onClick={onCommandPalette}
          // Collapsed, the button is an icon: its tooltip names it
          aria-label="Search"
          data-tooltip={rail ? "Search" : undefined}
          {...shortcutProps("mod k", mac)}
          data-tooltip-side="right"
          className="flex min-h-11 docked:min-h-0 w-full min-w-11 items-center gap-2.5 rounded-sm border border-glass-border bg-bg-primary/50 px-[13px] text-sm text-fg-secondary transition-colors duration-150 hover:border-fg-muted/20 hover:text-fg-primary focus-visible:-outline-offset-2 docked:h-[38px] docked:pointer-coarse:h-11"
        >
          <CapAligned height={14} className="w-4">
            <Search className="mx-auto h-3.5 w-3.5" strokeWidth={1.5} />
          </CapAligned>
          <span className={`min-w-0 flex-1 text-left [overflow-wrap:anywhere] docked:flex-initial docked:truncate ${rail ? "docked:invisible" : ""}`}>Search...</span>
          {/* A touch screen has no keyboard shortcut, held sideways too (SLN-1149) */}
          <kbd
            className={`ml-auto hidden font-mono text-micro text-fg-secondary ${
              rail ? "" : "docked:any-pointer-fine:inline"
            }`}
          >
            <span className="text-micro">&#8984;</span>K
          </kbd>
        </button>
      </div>

      {/* Navigation: it scrolls when the sections do not fit, in the drawer too. On touch its
          44 px links may not fit, and a finger scrolls it: no scrollbar takes the rail's width */}
      <nav className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pl-1.5 pr-[5px] py-2 scrollbar-hide">
        <ul className="space-y-0.5">
          {NAV_SECTIONS.map(({ href, label }) => {
            const Icon = SECTION_ICONS[href];
            const isActive = isSectionActive(href, pathname);
            const go = GO_TO.find((g) => g.href === href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  onClick={closeOnClick}
                  // Collapsed, the link is an icon: its tooltip names it
                  aria-label={label}
                  aria-current={isActive ? "page" : undefined}
                  data-tooltip={rail ? label : undefined}
                  {...shortcutProps(go ? `g then ${go.key}` : undefined)}
                  data-tooltip-side="right"
                  className={`flex min-h-11 docked:min-h-0 min-w-11 items-center gap-2.5 rounded-sm px-[13px] text-sm transition-colors duration-150 focus-visible:-outline-offset-2 docked:h-[38px] docked:pointer-coarse:h-11 ${
                    isActive
                      ? "bg-selection-bg/80 text-fg-primary border border-accent-primary/10"
                      : "text-fg-secondary border border-transparent hover:bg-bg-tertiary/50 hover:text-fg-primary"
                  }`}
                >
                  <CapAligned height={16} className="w-4">
                    <Icon className="h-4 w-4" strokeWidth={1.5} />
                  </CapAligned>
                  <span className={`min-w-0 flex-1 text-left [overflow-wrap:anywhere] docked:flex-initial docked:truncate ${rail ? "docked:invisible" : ""}`}>
                    {label}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* The running timer (SLN-451): the phone bar carries it in drawer mode. The
          chip is 100px tall itself: a :has() here restyled every page on
          each change (SLN-1249) */}
      {!drawer && (
        <div className="shrink-0" data-sidebar-timer="">
          <TimerChip layout={rail || width < 200 ? "rail" : "expanded"} />
        </div>
      )}

      {/* Footer */}
      <div
        className="flex min-h-11 shrink-0 items-center gap-0.5 docked:overflow-hidden border-t border-glass-border pl-1.5 pr-2 docked:pr-5"
      >
        {/* Notifications sit in the icon column, beside the motto (SLN-567) */}
        <NotificationCentre
          tooltipSide="right"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-sm text-fg-secondary transition-colors duration-150 hover:bg-bg-tertiary/50 hover:text-fg-primary focus-visible:-outline-offset-2"
        />
        <p className={`min-w-0 flex-1 [overflow-wrap:anywhere] docked:truncate font-mono text-micro text-fg-secondary ${rail ? "docked:invisible" : ""}`}>
          catalogue &middot; index &middot; archive
        </p>
      </div>

      {/* Resize handle. Not on touch: it lies over the right edge of the rail's 44 px press areas,
          and resizing by finger is rare */}
      <div
        className="absolute right-0 top-0 z-50 hidden h-full w-1.5 cursor-col-resize select-none hover:bg-selection-bg/30 active:bg-selection-bg/50 transition-colors duration-150 docked:pointer-fine:block"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={onToggle}
      />
    </aside>
  );
}
