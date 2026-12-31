"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { KeyCombo } from "@/components/shortcuts/kbd";
import { noteTooltipKey, resetTooltipKeys, tooltipKeyMovedAt } from "@/lib/ui/tooltip-keys";

/**
 * One tooltip for the whole app, mounted once in the root layout. Any
 * element with `data-tooltip="Label"` gets it: on hover after 300 ms, at
 * once on keyboard focus. It closes on Escape, on a click, on scroll, and
 * when the pointer or the focus leaves. It works in server components too:
 * the attributes are plain HTML.
 *
 * - `data-tooltip-keys`: the control's shortcut as key tokens (see
 *   `keyLabel`): "b", "alt f", or "a then l" for a sequence. Set it with
 *   `shortcutProps`, which adds the same keys as `aria-keyshortcuts`.
 * - `data-tooltip-side`: "top" (default), "bottom", "right" or "left". The
 *   tooltip goes to the other side when it does not fit.
 *
 * Text cut short by `truncate`, `lines-1` or `lines-2` shows its full text
 * on hover, with no attribute, and on keyboard focus of the link or button
 * that holds it or sits in it.
 *
 * An icon-only control keeps its own `aria-label`. A tooltip that says more
 * than the control's name is its description while it shows.
 *
 * A control whose label hides where room is short (an icon button there)
 * marks the label `data-tooltip-label`: its tooltip shows only while the
 * label is hidden.
 *
 * Touch has no hover: a long-press on a control shows its tooltip, and the
 * lift then does not press the control (SLN-1150). It fades on its own.
 */

type Side = "top" | "bottom" | "right" | "left";

interface Tip {
  anchor: HTMLElement;
  text: string;
  keys: string[] | null;
  then: boolean;
  side: Side;
  byKeyboard: boolean;
}

const DELAY = 300;
/** How long a finger rests on a control to show its tooltip, and how long it shows after */
const LONG_PRESS = 500;
const PRESS_SHOWS = 1500;
const GAP = 6;
const EDGE = 8;
const SIDES: Side[] = ["top", "bottom", "right", "left"];
/** The keys that move focus, and how long after one a focus counts as its */
const MOVED_MS = 500;
/** The layers an Escape closes */
const LAYER = 'dialog[open], [popover], [role="dialog"], [role="menu"], [role="listbox"], [cmdk-root]';

/** The control sits in a layer, or one is open beside it (Tab leaves a non-modal panel or the palette) */
function inLayer(anchor: HTMLElement): boolean {
  if (anchor.closest(LAYER)) return true;
  for (const el of document.querySelectorAll<HTMLElement>(LAYER)) {
    // The toasts' layer is always up; it is not one an Escape closes
    if (el.id === "app-tooltip" || el.hasAttribute("data-toast-layer") || (el.hasAttribute("popover") && !el.matches(":popover-open"))) continue;
    if (el.getClientRects().length) return true;
  }
  return false;
}

/** The control's menu or panel is open, and would sit under its tooltip */
function isOpen(anchor: HTMLElement): boolean {
  if (anchor.dataset.tooltipExpanded === "true") return false;
  if (anchor.getAttribute("aria-expanded") === "true") return true;
  const target = (anchor as HTMLButtonElement).popoverTargetElement;
  return !!target?.matches(":popover-open");
}

function tipFor(target: EventTarget | null, byKeyboard: boolean): Tip | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest<HTMLElement>("[data-tooltip]");
  if (anchor) {
    const text = anchor.dataset.tooltip?.trim();
    // No tooltip on a control whose menu is open. A persistent layout
    // toggle can opt in: its expanded state does not cover its tooltip.
    if (!text || isOpen(anchor)) return null;
    // The label it names is on show: the tooltip would only repeat it
    const label = anchor.querySelector("[data-tooltip-label]");
    if (label && label.getBoundingClientRect().width > 1) return null;
    const tokens = anchor.dataset.tooltipKeys?.trim().split(/\s+/) ?? null;
    const side = anchor.dataset.tooltipSide as Side | undefined;
    return {
      anchor,
      text,
      keys: tokens?.filter((t) => t !== "then") ?? null,
      then: tokens?.includes("then") ?? false,
      side: side && SIDES.includes(side) ? side : "top",
      byKeyboard,
    };
  }
  // A toast's cross is drawn by Sonner, which takes no attribute for it:
  // its label is its tooltip (SLN-567)
  const cross = target.closest<HTMLElement>("[data-sonner-toast] [data-close-button]");
  const label = cross?.getAttribute("aria-label");
  if (cross && label) return { anchor: cross, text: label, keys: null, then: false, side: "top", byKeyboard };
  // A focused control anchors the tooltip itself, so it closes when focus leaves
  const cut = cutText(target) ?? (byKeyboard ? cutWithin(target) : null);
  if (!cut) return null;
  const at = byKeyboard && target instanceof HTMLElement ? target : cut;
  return { anchor: at, text: cut.textContent!.trim(), keys: null, then: false, side: "top", byKeyboard };
}

/** Whether a text box hides part of its text */
function isCut(el: HTMLElement) {
  const style = getComputedStyle(el);
  const clamped = style.webkitLineClamp !== "none" && el.scrollHeight > el.clientHeight + 1;
  const ellipsis = style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1;
  return (clamped || ellipsis) && !!el.textContent?.trim();
}

/** The nearest text box (up to three levels) that hides part of its text */
function cutText(target: Element): HTMLElement | null {
  let el: Element | null = target;
  for (let depth = 0; el instanceof HTMLElement && depth < 3; depth++, el = el.parentElement)
    if (isCut(el)) return el;
  return null;
}

/** A cut text box inside a focused link or button (a ranking's title) */
function cutWithin(target: Element): HTMLElement | null {
  for (const el of target.querySelectorAll<HTMLElement>(".truncate, .lines-1, .lines-2"))
    if (isCut(el)) return el;
  return null;
}

/** Where the tooltip goes: the asked side, else the opposite side if that fits */
function place(anchor: DOMRect, tip: DOMRect, side: Side) {
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  const fits: Record<Side, boolean> = {
    top: anchor.top - GAP - tip.height >= EDGE,
    bottom: anchor.bottom + GAP + tip.height <= vh - EDGE,
    left: anchor.left - GAP - tip.width >= EDGE,
    right: anchor.right + GAP + tip.width <= vw - EDGE,
  };
  const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
  const s = fits[side] || !fits[opposite[side]] ? side : opposite[side];
  const clamp = (v: number, max: number) => Math.max(EDGE, Math.min(v, max - EDGE));
  if (s === "top" || s === "bottom")
    return {
      left: clamp(anchor.left + anchor.width / 2 - tip.width / 2, vw - tip.width),
      top: clamp(s === "top" ? anchor.top - GAP - tip.height : anchor.bottom + GAP, vh - tip.height),
    };
  return {
    left: clamp(s === "left" ? anchor.left - GAP - tip.width : anchor.right + GAP, vw - tip.width),
    top: clamp(anchor.top + anchor.height / 2 - tip.height / 2, vh - tip.height),
  };
}

/** The control's own name, to skip a description that repeats it */
function accessibleName(el: HTMLElement) {
  return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
}

export function TooltipLayer() {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const shown = useRef<Tip | null>(null);

  useEffect(() => {
    let timer = 0;
    let pending: HTMLElement | null = null;
    let closedAt = 0;
    // A click closes the tooltip until the pointer leaves that control
    let clicked: HTMLElement | null = null;
    // When Tab or an arrow key last went down (here or in the book's
    // pages): the focus that follows it is the reader's own
    resetTooltipKeys();

    const show = (next: Tip, delay: number) => {
      window.clearTimeout(timer);
      pending = next.anchor;
      timer = window.setTimeout(() => {
        pending = null;
        if (isOpen(next.anchor)) return;
        setTip(next);
      }, delay);
    };
    const hide = () => {
      window.clearTimeout(timer);
      pending = null;
      if (shown.current) closedAt = performance.now();
      setTip(null);
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const next = tipFor(e.target, false);
      const current = shown.current?.anchor ?? pending;
      if (next && (next.anchor === current || next.anchor === clicked)) return;
      clicked = null;
      if (!next) return hide();
      // Moving from one tooltip to the next skips the wait
      show(next, shown.current || performance.now() - closedAt < DELAY ? 0 : DELAY);
    };
    const onPointerOut = (e: PointerEvent) => {
      // A lifted finger leaves the page: a long-press tooltip fades on its own
      if (e.pointerType === "touch") return;
      if (!e.relatedTarget) hide();
    };
    // A long-press on touch: the press waiting for its time, then the
    // control whose tooltip it showed, until the finger lifts
    let press: { x: number; y: number; timer: number } | null = null;
    let pressed: HTMLElement | null = null;
    let fade = 0;
    const endPress = () => {
      if (press) window.clearTimeout(press.timer);
      press = null;
    };
    const interruptPress = () => {
      endPress();
      if (!pressed) return;
      pressed = null;
      hide();
    };
    const onPointerDown = (e: PointerEvent) => {
      clicked = tipFor(e.target, false)?.anchor ?? null;
      hide();
      endPress();
      window.clearTimeout(fade);
      pressed = null;
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      const next = tipFor(e.target, false);
      // A control's own tooltip only: cut text shows its whole self on a long-press already
      if (!next || !(e.target as Element).closest("[data-tooltip]")) return;
      press = {
        x: e.clientX,
        y: e.clientY,
        timer: window.setTimeout(() => {
          press = null;
          pressed = next.anchor;
          clicked = null;
          show(next, 0);
        }, LONG_PRESS),
      };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) endPress();
    };
    // The lift after a long-press presses nothing: the browser sends no click
    const onTouchEnd = (e: TouchEvent) => {
      endPress();
      if (!pressed) return;
      if (e.cancelable) e.preventDefault();
      const anchor = pressed;
      pressed = null;
      fade = window.setTimeout(() => {
        if (shown.current?.anchor === anchor) hide();
      }, PRESS_SHOWS);
    };
    // Nor does the system's own long-press menu open over it
    const onContextMenu = (e: Event) => {
      if (press || pressed) e.preventDefault();
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.matches(":focus-visible")) return;
      // Focus the app moves itself (a dialog's or menu's first control,
      // after the key that opened it) shows no tooltip: only Tab and the
      // arrow keys move the reader's own focus
      if (performance.now() - tooltipKeyMovedAt() > MOVED_MS) {
        if (shown.current?.byKeyboard) hide();
        return;
      }
      const next = tipFor(el, true);
      if (next && next.anchor === el) show(next, 0);
      else if (shown.current?.byKeyboard) hide();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (shown.current?.byKeyboard && shown.current.anchor === e.target) hide();
      // Focus left before the tooltip showed (a dialog moves it from its
      // first button to its first field): the tooltip must not show at all
      else if (pending === e.target) {
        window.clearTimeout(timer);
        pending = null;
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      noteTooltipKey(e);
      if (!(shown.current || pending)) return;
      // Pressing the control (it may open a menu) closes its tooltip
      if (e.key === "Enter" || e.key === " ") return hide();
      if (e.key !== "Escape") return;
      // Escape closes a focus tooltip first; a hover tooltip lets it
      // through. While a dialog, menu or popover is open one Escape closes
      // the tooltip and that layer together.
      if (shown.current?.byKeyboard && !inLayer(shown.current.anchor)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      hide();
    };

    window.addEventListener("pointerover", onPointerOver);
    document.addEventListener("pointerout", onPointerOut);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", endPress);
    window.addEventListener("pointercancel", interruptPress);
    window.addEventListener("touchcancel", interruptPress);
    window.addEventListener("touchend", onTouchEnd, { capture: true, passive: false });
    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("focusout", onFocusOut);
    // A panel opened from the control (the bell's history) closes its
    // tooltip, else the tooltip would take the Escape meant for the panel
    const onToggle = (e: Event) => {
      const tip = shown.current?.anchor ?? pending;
      if (tip && (e as ToggleEvent).newState === "open" && (tip as HTMLButtonElement).popoverTargetElement === e.target) hide();
    };
    // Focusing a link inside cut text nudges that text box (it hides its
    // overflow): that is not a scroll, and must not close the full text
    const onScroll = (e: Event) => {
      if (e.target instanceof HTMLElement && isCut(e.target)) return;
      endPress();
      pressed = null;
      hide();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("toggle", onToggle, true);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", hide);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(fade);
      endPress();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endPress);
      window.removeEventListener("pointercancel", interruptPress);
      window.removeEventListener("touchcancel", interruptPress);
      window.removeEventListener("touchend", onTouchEnd, { capture: true });
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("pointerover", onPointerOver);
      document.removeEventListener("pointerout", onPointerOut);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("toggle", onToggle, true);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", hide);
    };
  }, []);

  // Show in the top layer (above open dialogs), next to the anchor
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const previous = shown.current;
    // Its panel opened before the tooltip rendered: the tooltip stays away
    const next = tip && !isOpen(tip.anchor) ? tip : null;
    shown.current = next;
    if (previous && previous.anchor !== next?.anchor) undescribe(previous.anchor);
    if (el.matches(":popover-open")) el.hidePopover();
    if (!next) return;

    el.showPopover();
    const { left, top } = place(next.anchor.getBoundingClientRect(), el.getBoundingClientRect(), next.side);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    if (!accessibleName(next.anchor).toLowerCase().includes(next.text.toLowerCase()))
      describe(next.anchor, el.id);

    // A control that leaves the page takes its tooltip with it
    const watch = window.setInterval(() => {
      if (!next.anchor.isConnected) setTip(null);
    }, 250);
    return () => window.clearInterval(watch);
  }, [tip]);

  return (
    <div
      ref={ref}
      id="app-tooltip"
      role="tooltip"
      popover="manual"
      className="glass pointer-events-none fixed inset-auto m-0 w-max max-w-[min(20rem,100%_-_1rem)] overflow-visible border-0 bg-transparent px-2.5 py-1 text-xs text-fg-primary transition-opacity duration-150 starting:opacity-0"
    >
      {tip && (
        <span className="flex items-center gap-2">
          <span className="min-w-0 [overflow-wrap:anywhere]">{tip.text}</span>
          {tip.keys && <KeyCombo keys={tip.keys} then={tip.then} />}
        </span>
      )}
    </div>
  );
}

function describe(anchor: HTMLElement, id: string) {
  const ids = (anchor.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  if (!ids.includes(id)) anchor.setAttribute("aria-describedby", [...ids, id].join(" "));
}

function undescribe(anchor: HTMLElement) {
  const ids = (anchor.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((i) => i && i !== "app-tooltip");
  if (ids.length) anchor.setAttribute("aria-describedby", ids.join(" "));
  else anchor.removeAttribute("aria-describedby");
}
