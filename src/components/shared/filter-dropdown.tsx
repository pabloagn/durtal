"use client";

import { SEARCH_INPUT_ATTRIBUTES } from "@/lib/ui/input-attributes";

import { useId, useRef, useState, useEffect, useCallback, useLayoutEffect } from "react";
import { SlidersHorizontal, ChevronDown, Search, Check } from "lucide-react";
import { floatChoices, revealChoice } from "@/components/ui/floating-panel";
import { RangeSlider } from "@/components/ui/range-slider";
import { Button } from "@/components/ui/button";
import { isComposing } from "@/lib/shortcuts/shortcuts";
import { inkOn } from "@/lib/color/color-math";
import { searchScore } from "@/lib/utils/search-text";
import { CapAligned } from "./cap-aligned";

/** Minimum number of options before showing the search box in a filter group */
const SEARCH_THRESHOLD = 8;
/** Most options one group lists at once: a longer list (every actor of a large film catalogue) narrows by its search */
const LIST_LIMIT = 200;
/** The panel keeps this far from the window's edges */
const EDGE = 16;

export interface FilterOption {
  value: string;
  label: string;
  /** How many items have it, shown beside the label */
  count?: number;
  /** A colour group's swatch (CSS colour) */
  swatch?: string;
}

export interface FilterGroup {
  key: string;
  label: string;
  options: FilterOption[];
  /** The panel section the group is under; a panel with sections shows one section at a time */
  section?: string;
  /** Options with a swatch, in two columns: the cover colours */
  swatches?: boolean;
}

export interface RangeFilterGroup {
  type: "range";
  key: string;
  label: string;
  min: number;
  max: number;
  /** Active range, defaults to [min, max] when unset */
  value?: [number, number];
  onChange: (value: [number, number]) => void;
  section?: string;
  /** The range narrows the list: counted in its section */
  active?: boolean;
}

export type AnyFilterGroup = FilterGroup | RangeFilterGroup;

const isRange = (group: AnyFilterGroup): group is RangeFilterGroup => "type" in group && group.type === "range";

interface FilterDropdownProps {
  /** Remain anchored to the trigger, even in a scrolling dialog. */
  floating?: boolean;
  triggerLabel?: string;
  groups: AnyFilterGroup[];
  activeFilters: Record<string, string[]>;
  onFilterChange: (key: string, values: string[]) => void;
  onClearAll: () => void;
  /** Count of active range filters (for badge display) */
  activeRangeCount?: number;
  /** Called when the pointer reaches the button, it takes focus or the panel opens: start loading lazy options */
  onIntent?: () => void;
  /** The groups are still loading */
  loading?: boolean;
  /** The groups did not load; opening the panel again retries */
  failed?: boolean;
  /** The panel's sections in order, when its groups have one (the library, SLN-405) */
  sections?: string[];
}

/** A count badge: a group's or a section's chosen values */
function CountBadge({ count }: { count: number }) {
  return (
    <span className="flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full bg-selection-bg/30 px-1 text-micro font-medium leading-none text-fg-secondary">
      {count}
    </span>
  );
}

/** One option's row: a checkbox, or its swatch, then the label and its count */
function OptionRow({
  option,
  checked,
  swatch,
  onToggle,
}: {
  option: FilterOption;
  checked: boolean;
  swatch: boolean;
  onToggle: () => void;
}) {
  // A colour no cover has stays in its place, but cannot narrow to nothing
  const empty = swatch && option.count === 0 && !checked;
  return (
    // The input is hidden, so the label shows its keyboard focus, inset so
    // the panel's scroller doesn't cut the ring (SLN-870)
    <label
      className={`flex items-center gap-2 rounded-sm px-1.5 py-1 text-xs transition-colors pointer-coarse:min-h-11 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-accent-primary has-[:focus-visible]:-outline-offset-2 ${
        empty
          ? "cursor-default text-fg-muted"
          : "cursor-pointer text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
      }`}
    >
      {/* The box sits on the cap height of the label's first line */}
      <CapAligned height={14}>
        {swatch ? (
          <span
            aria-hidden
            className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border ${
              checked ? "border-fg-primary" : "border-fg-muted/60"
            } ${empty ? "opacity-40" : ""}`}
            style={{ backgroundColor: option.swatch }}
          >
            {checked && (
              <Check
                className={`h-2.5 w-2.5 ${option.swatch && inkOn(option.swatch) === "dark" ? "text-bg-primary" : "text-fg-primary"}`}
                strokeWidth={2.5}
              />
            )}
          </span>
        ) : (
          <span
            aria-hidden
            className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border transition-colors ${
              checked ? "border-selection-bg bg-selection-bg" : "border-glass-border bg-transparent"
            }`}
          >
            {checked && (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" className="text-fg-primary">
                <path d="M2 5L4.5 7.5L8 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
        )}
      </CapAligned>
      <input type="checkbox" checked={checked} disabled={empty} onChange={onToggle} className="sr-only" />
      {/* The label and its count share a baseline */}
      <span className="flex min-w-0 flex-1 items-baseline">
        <span className="min-w-0 flex-1">{option.label}</span>
        {option.count !== undefined && (
          <span className="shrink-0 pl-2 font-mono text-micro leading-none tabular-nums text-fg-secondary">
            {option.count.toLocaleString("en")}
          </span>
        )}
      </span>
    </label>
  );
}

export function FilterDropdown({
  floating = false,
  triggerLabel = "Filter",
  groups,
  activeFilters,
  onFilterChange,
  onClearAll,
  activeRangeCount = 0,
  onIntent,
  loading = false,
  failed = false,
  sections,
}: FilterDropdownProps) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const [groupSearchTerms, setGroupSearchTerms] = useState<Record<string, string>>({});
  const [section, setSection] = useState<string | null>(null);

  // Untouched groups follow their position, including lazy-loaded groups.
  // Store only explicit choices so recomputing the options never moves focus.
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  // On a short screen an expanded group can start just above Done. Scroll
  // only the options pane and keep its heading visible above the choices.
  const openingGroup = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const group = openingGroup.current;
    openingGroup.current = null;
    const pane = group?.parentElement;
    if (!group || !pane) return;
    const first = group.querySelector("label, [role=slider]") ?? group.querySelector("input");
    if (!first) return;
    const viewport = pane.getBoundingClientRect();
    if (first.getBoundingClientRect().bottom > viewport.bottom) {
      pane.scrollTop += Math.max(0, group.getBoundingClientRect().top - viewport.top);
    }
  }, [expandedGroups]);

  const activeCount =
    Object.values(activeFilters).reduce((sum, vals) => sum + vals.length, 0) +
    activeRangeCount;

  const groupActiveCount = (group: AnyFilterGroup) =>
    isRange(group) ? (group.active ? 1 : 0) : (activeFilters[group.key]?.length ?? 0);
  const sectionCount = (name: string) =>
    groups.filter((g) => g.section === name).reduce((sum, g) => sum + groupActiveCount(g), 0);
  // A panel with sections opens on the first section with a chosen value
  const currentSection =
    sections && (section ?? sections.find((s) => sectionCount(s) > 0) ?? sections[0]);

  // A single group already named by its trigger needs no second toggle.
  const singleGroup = floating && !sections && !loading && !failed && groups.length === 1 &&
    groups[0].label === triggerLabel && !isRange(groups[0]) ? groups[0] : null;

  const handleToggleValue = useCallback(
    (groupKey: string, value: string) => {
      const current = activeFilters[groupKey] ?? [];
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      onFilterChange(groupKey, next);
    },
    [activeFilters, onFilterChange],
  );

  // Close on outside click — but only when the click is truly outside the container.
  // We use mousedown so we can check before focus changes happen.
  useEffect(() => {
    if (!open) return;

    function handleMouseDown(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [open]);

  // Tab past the panel's last control (or back past the button) closes it, as
  // a menu does: the next stop is often under it (SLN-870)
  useEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    function handleFocusOut(e: FocusEvent) {
      const next = e.relatedTarget;
      // A pointer press on a label in a modal can focus the dialog itself
      // before the click reaches the checkbox. Outside presses close above.
      if (next && next === container?.closest("dialog")) return;
      if (next instanceof Node && !container?.contains(next)) setOpen(false);
    }
    container?.addEventListener("focusout", handleFocusOut);
    return () => container?.removeEventListener("focusout", handleFocusOut);
  }, [open]);

  // Esc closes the panel, from its search fields too, and focus goes back to
  // the Filter button (SLN-477). The page's search field keeps its own Esc.
  // Enter in the panel presses Done, from an option or a search field; a
  // button, a link or a section tab keeps its own Enter (SLN-641)
  useEffect(() => {
    if (!open) return;
    function handleKey(e: Event) {
      if (!(e instanceof KeyboardEvent) || e.defaultPrevented || isComposing(e)) return;
      const target = e.target instanceof Element ? e.target : null;
      const enter =
        e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey &&
        !!target && !!panelRef.current?.contains(target) && !target.closest("button, a[href], [role=tab]");
      if (e.key !== "Escape" && !enter) return;
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
    // In a dialog, let the panel take Escape before the document's handler
    // dismisses the whole dialog. Page filters keep the document listener.
    const owner = containerRef.current?.closest("dialog") ?? document;
    owner.addEventListener("keydown", handleKey);
    return () => owner.removeEventListener("keydown", handleKey);
  }, [open]);

  // Inline panels hang from the button's right edge. On a narrow window the panel
  // moves sideways to stay EDGE px inside it, and the page scrolls to show
  // all of it when it reaches below the window. An expanded group can
  // push Done off screen even when the button hasn't moved.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const button = containerRef.current;
    if (!open || !panel || !button) return;
    if (floating && triggerRef.current) return floatChoices(triggerRef.current, panel, "end");
    let previousHeight = 0;
    let previousViewport = window.innerHeight;
    const place = () => {
      // The window's width without its scrollbar: 100vw counts a classic scrollbar
      const width = document.documentElement.clientWidth;
      panel.style.translate = "";
      panel.style.maxWidth = `${width - 2 * EDGE}px`;
      const rect = panel.getBoundingClientRect();
      const right = width - EDGE;
      const shift = rect.left < EDGE ? EDGE - rect.left : rect.right > right ? right - rect.right : 0;
      if (shift) panel.style.translate = `${shift}px 0`;
      // Leave manual scrolling alone when the panel shrinks or only moves sideways.
      const needsRoom = rect.height > previousHeight || window.innerHeight < previousViewport;
      previousHeight = rect.height;
      previousViewport = window.innerHeight;
      if (needsRoom && rect.bottom > window.innerHeight) panel.scrollIntoView({ block: "nearest" });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    observer.observe(button);
    if (button.parentElement) observer.observe(button.parentElement);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [open, floating]);

  /** A checkbox or swatch group's rows, with a search when the list is long */
  const renderOptions = (group: FilterGroup) => {
    // Accents, case and punctuation ignored, as every search (SLN-881)
    const searchTerm = groupSearchTerms[group.key] ?? "";
    const filteredOptions = searchTerm
      ? group.options.filter((o) => searchScore(searchTerm, o.label) >= 0)
      : group.options;
    // Past the limit only chosen options stay listed, and a line says how many there are
    const chosen = activeFilters[group.key] ?? [];
    const shown = filteredOptions.filter((o, i) => i < LIST_LIMIT || chosen.includes(o.value));
    return (
      <div className="px-1.5 pb-2">
        {group.options.length >= SEARCH_THRESHOLD && !group.swatches && (
          <div className="relative mb-1 px-1.5">
            <Search className="absolute left-3 top-1/2 h-3 w-3 -translate-y-1/2 text-fg-muted" strokeWidth={1.5} />
            <input
              type="search"
              {...SEARCH_INPUT_ATTRIBUTES}
              aria-label={`Search ${group.label.toLowerCase()}`}
              placeholder={`Search ${group.label.toLowerCase()}...`}
              value={groupSearchTerms[group.key] ?? ""}
              onChange={(e) =>
                setGroupSearchTerms((prev) => ({
                  ...prev,
                  [group.key]: e.target.value,
                }))
              }
              className="w-full rounded-sm border border-glass-border bg-bg-primary py-1 pl-7 pr-2 text-xs pointer-coarse:text-sm pointer-coarse:h-11 text-fg-secondary outline-none placeholder:text-fg-muted focus:border-accent-primary"
            />
          </div>
        )}
        <div className={group.swatches ? "grid grid-cols-2 gap-x-1" : undefined}>
          {shown.map((option) => (
            <OptionRow
              key={option.value}
              option={option}
              checked={chosen.includes(option.value)}
              swatch={!!group.swatches}
              onToggle={() => handleToggleValue(group.key, option.value)}
            />
          ))}
        </div>
        {searchTerm.trim() && filteredOptions.length === 0 && (
          <p role="status" className="px-1.5 py-1 text-xs text-fg-secondary">No matches</p>
        )}
        {shown.length < filteredOptions.length && (
          <p className="px-1.5 py-1 text-xs text-fg-secondary">
            {shown.length} of {filteredOptions.length.toLocaleString("en")} shown. Type to narrow.
          </p>
        )}
      </div>
    );
  };

  const renderRange = (group: RangeFilterGroup) => (
    <div className="px-3 pb-1 pt-0">
      <RangeSlider
        min={group.min}
        max={group.max}
        value={group.value ?? [group.min, group.max]}
        onChange={group.onChange}
      />
    </div>
  );

  const status = (
    <>
      {loading && (
        <p role="status" className="px-3 py-2.5 text-xs text-fg-secondary">
          Loading filters…
        </p>
      )}
      {failed && (
        <p role="alert" className="px-3 py-2.5 text-xs text-fg-secondary">
          The filters did not load. Close the panel and open it again.
        </p>
      )}
    </>
  );

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger button */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          onIntent?.();
          setOpen((prev) => !prev);
        }}
        onPointerEnter={onIntent}
        onFocus={onIntent}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        // Where focus goes when a list loses the control that had it (SLN-838)
        data-list-focus="filters"
        // Outlined like the sort chips and view modes beside it, so a wrapped row starts on the same edge
        className={`flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-xs transition-colors pointer-coarse:h-11 ${
          activeCount > 0
            ? "border-accent-primary/40 bg-selection-bg/20 text-fg-primary"
            : "border-glass-border text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
        }`}
      >
        <SlidersHorizontal className="h-4 w-4" strokeWidth={1.5} />
        {triggerLabel}
        {activeCount > 0 && (
          <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-selection-bg text-micro font-medium leading-none text-fg-primary">
            {activeCount}
          </span>
        )}
      </button>

      {/* Dropdown panel */}
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          data-filter-panel=""
          popover={floating ? "manual" : undefined}
          className={floating ? "glass choice-panel" : `glass absolute right-0 top-full z-50 mt-1.5 ${
            sections ? "w-[34rem] overflow-hidden" : "min-w-56"
          }`}
        >
          {singleGroup ? (
            <div role="group" aria-label={singleGroup.label} className="max-h-96 overflow-y-auto pt-2">
              {renderOptions(singleGroup)}
            </div>
          ) : sections && currentSection ? (
            /* A rail of sections, and the chosen section's groups beside it */
            <div className="flex h-[min(26rem,60vh)]">
              <div
                role="tablist"
                aria-orientation="vertical"
                aria-label="Filter sections"
                className="w-28 shrink-0 overflow-y-auto border-r border-glass-border py-1.5 sm:w-32"
              >
                {sections.map((name, index) => {
                  const selected = name === currentSection;
                  const count = sectionCount(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={`${panelId}-options`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setSection(name)}
                      onKeyDown={(event) => {
                        if (event.ctrlKey || event.metaKey || event.altKey || isComposing(event.nativeEvent)) return;
                        const n = sections.length;
                        let next: number;
                        switch (event.key) {
                          case "ArrowDown": next = (index + 1) % n; break;
                          case "ArrowUp": next = (index + n - 1) % n; break;
                          case "Home": next = 0; break;
                          case "End": next = n - 1; break;
                          default: return;
                        }
                        event.preventDefault();
                        const rail = event.currentTarget.parentElement!;
                        const tab = rail.children[next] as HTMLElement;
                        setSection(sections[next]);
                        tab.focus({ preventScroll: true });
                        revealChoice(rail, tab);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors pointer-coarse:min-h-11 focus-visible:-outline-offset-2 ${
                        selected
                          ? "bg-bg-tertiary text-fg-primary"
                          : "text-fg-secondary hover:bg-bg-tertiary/60 hover:text-fg-primary"
                      }`}
                    >
                      <span className="min-w-0 truncate">{name}</span>
                      {count > 0 && <CountBadge count={count} />}
                    </button>
                  );
                })}
              </div>
              <div key={currentSection} id={`${panelId}-options`} role="tabpanel" aria-label={currentSection} className="min-w-0 flex-1 overflow-y-auto pb-1">
                {status}
                {groups
                  .filter((g) => g.section === currentSection)
                  .map((group) => {
                    const count = groupActiveCount(group);
                    return (
                      <div key={group.key}>
                        <div className="flex items-center gap-1.5 px-3 pb-1 pt-2.5">
                          <span className="type-caption">{group.label}</span>
                          {count > 0 && <CountBadge count={count} />}
                        </div>
                        {isRange(group) ? renderRange(group) : renderOptions(group)}
                      </div>
                    );
                  })}
              </div>
            </div>
          ) : (
            <>
              {status}
              {/* Filter groups */}
              <div className="max-h-96 overflow-y-auto">
                {groups.map((group, groupIdx) => {
                  const isExpanded = expandedGroups[group.key] ?? (groupIdx === 0);
                  // A range's active state shows in the button's count
                  const count = isRange(group) ? 0 : groupActiveCount(group);

                  return (
                    <div
                      key={group.key}
                      className={
                        groupIdx < groups.length - 1
                          ? "border-b border-glass-border"
                          : ""
                      }
                    >
                      {/* Collapsible group header */}
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={(event) => {
                          if (!isExpanded) openingGroup.current = event.currentTarget.parentElement;
                          setExpandedGroups((prev) => ({ ...prev, [group.key]: !isExpanded }));
                        }}
                        className="flex w-full items-center justify-between px-3 pb-1 pt-2.5 text-left pointer-coarse:min-h-11"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="type-caption">
                            {group.label}
                          </span>
                          {count > 0 && <CountBadge count={count} />}
                        </div>
                        <ChevronDown
                          className={`h-3 w-3 shrink-0 text-fg-muted transition-transform duration-150 ${
                            isExpanded ? "rotate-180" : ""
                          }`}
                          strokeWidth={1.5}
                        />
                      </button>

                      {/* Group content */}
                      {isExpanded && (isRange(group) ? renderRange(group) : renderOptions(group))}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* What is chosen, Clear all and Done: each choice applies at once,
              Done closes the panel over the list it filtered (SLN-641) */}
          <div className="flex items-center justify-between gap-3 border-t border-glass-border px-3 py-2">
            <p className="flex min-w-0 items-baseline gap-3 text-xs text-fg-secondary">
              {activeCount > 0 ? (
                <>
                  <span>{activeCount} active</span>
                  {/* Clear all leaves with the last choice: focus stays in the panel, on Done */}
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      doneRef.current?.focus({ preventScroll: true });
                    }}
                    className="text-command text-xs"
                  >
                    Clear all
                  </button>
                </>
              ) : (
                <span>No filters</span>
              )}
            </p>
            <Button
              ref={doneRef}
              type="button"
              variant="primary"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus({ preventScroll: true });
              }}
            >
              Done
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
