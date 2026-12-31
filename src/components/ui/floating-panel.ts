import { placeMenu } from "@/lib/utils/menu-placement";

export function menuViewport() {
  const viewport = window.visualViewport;
  return {
    left: viewport?.offsetLeft ?? 0,
    top: viewport?.offsetTop ?? 0,
    width: viewport?.width ?? window.innerWidth,
    height: viewport?.height ?? window.innerHeight,
  };
}

/** Keep the menu in its parent's focus order while escaping scroll clipping. */
export function observeMenu(trigger: HTMLElement, menu: HTMLElement, position: () => void) {
  menu.showPopover?.();
  position();
  const observer = new ResizeObserver(position);
  observer.observe(trigger);
  observer.observe(menu);
  // Content can grow while the panel is already constrained, without
  // changing its border box (for example a timer title or a queued label).
  const contentObserver = new MutationObserver(position);
  contentObserver.observe(menu, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  const onScroll = (event: Event) => {
    if (event.target instanceof Node && menu.contains(event.target)) return;
    position();
  };
  window.addEventListener("resize", position);
  document.addEventListener("scroll", onScroll, true);
  window.visualViewport?.addEventListener("resize", position);
  window.visualViewport?.addEventListener("scroll", position);
  return () => {
    observer.disconnect();
    contentObserver.disconnect();
    window.removeEventListener("resize", position);
    document.removeEventListener("scroll", onScroll, true);
    window.visualViewport?.removeEventListener("resize", position);
    window.visualViewport?.removeEventListener("scroll", position);
    menu.hidePopover?.();
  };
}

/** Reveal the active row without moving a scrollable dialog or the page. */
export function revealChoice(list: HTMLElement, item: Element) {
  const bounds = list.getBoundingClientRect();
  const option = item.getBoundingClientRect();
  if (option.top < bounds.top) list.scrollTop += option.top - bounds.top;
  else if (option.bottom > bounds.bottom) list.scrollTop += option.bottom - bounds.bottom;
}

/** Constrain a choice list to the visible part of its own dialog or page.
 * Only the list scrolls. Opening or filtering must never move its trigger. */
export function floatChoices(trigger: HTMLElement, panel: HTMLElement, align: "start" | "end") {
  const dialog = trigger.closest("dialog");
  panel.style.left = panel.style.top = "0px";
  return observeMenu(trigger, panel, () => {
    const view = menuViewport();
    const parent = dialog?.getBoundingClientRect();
    const box = trigger.getBoundingClientRect();
    // WebKit can report DOM rects relative to the visual viewport while
    // fixed offsets still use the layout viewport. Measure that difference
    // instead of applying the keyboard/zoom offset twice.
    const rect = panel.getBoundingClientRect();
    const originX = parseFloat(panel.style.left) - rect.left;
    const originY = parseFloat(panel.style.top) - rect.top;
    const x = view.left - originX;
    const y = view.top - originY;
    const pageWidth = document.documentElement.clientWidth || window.innerWidth;
    const left = Math.max(x, parent?.left ?? x) + 8;
    const top = Math.max(y, parent?.top ?? y);
    const right = Math.min(x + view.width, parent?.right ?? pageWidth) - 8;
    const bottom = Math.min(y + view.height, parent?.bottom ?? y + view.height);
    const bounds = { left, top, width: right - left, height: bottom - top };
    panel.style.maxWidth = `${Math.max(0, bounds.width - 16)}px`;
    panel.style.setProperty("--field-width", `${box.width}px`);
    // Prefer a stable side while typing or opening a group. The footer stays
    // visible even when a new set of options needs more room than the last.
    const width = panel.getBoundingClientRect().width;
    const space = placeMenu(box, { width, height: Infinity }, bounds, align, "bottom");
    panel.style.maxHeight = `${space.height}px`;
    const above = space.top < box.top;
    const panelTop = above ? space.top + space.height - panel.getBoundingClientRect().height : space.top;
    panel.style.left = `${space.left + originX}px`;
    panel.style.top = `${panelTop + originY}px`;
  });
}
