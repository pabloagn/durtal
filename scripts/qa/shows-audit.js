// Run in a rendered Shows page, including while a dialog is open. Measure
// boxes rather than class names. Return only counts and geometry, never titles.
(() => {
  const issues = [];
  const counts = { rows: 0, episodes: 0, controls: 0, portraits: 0, dialogs: 0, links: 0, cards: 0 };
  const box = (el) => el.getBoundingClientRect();
  const visible = (el) => box(el).width > 0 && box(el).height > 0;
  const all = (selector, scope = document) => [...scope.querySelectorAll(selector)].filter(visible);
  const near = (a, b) => Math.abs(a - b) <= 0.5;
  const report = (kind, values) => issues.push([kind, values.map(Math.round).join(" / ") + "px"]);
  const coarse = matchMedia("(pointer: coarse)").matches;
  const inset = matchMedia("(min-width: 40rem)").matches ? 16 : 12;
  if (document.querySelector('[aria-label="Loading shows"]'))
    issues.push(["loading", "Shows did not finish loading"]);

  // Select the guide independently of the class. Its dialogs may contain
  // other ordered lists, including notifications with an Undo action.
  const episodeRow = "#episodes > ol > li";
  for (const row of all(episodeRow + ", .show-inset-row")) {
    const episode = row.matches(episodeRow);
    counts.rows++;
    if (episode) counts.episodes++;
    const outer = box(row);
    const children = [...row.children].filter(visible).map(box);
    if (!children.length) {
      issues.push(["row", "No visible content"]);
      continue;
    }
    const left = Math.min(...children.map((r) => r.left)) - outer.left;
    const right = outer.right - Math.max(...children.map((r) => r.right));
    const top = Math.min(...children.map((r) => r.top)) - outer.top;
    const bottom = outer.bottom - Math.max(...children.map((r) => r.bottom));
    if (Math.min(left, right) < inset - 0.5 || Math.min(top, bottom) < 11.5)
      report("row insets (left, right, top, bottom)", [left, right, top, bottom]);
    if (!episode || children.length < 2) continue;
    const [preview, action] = children;
    if (!near(left, right) || !near(preview.top + preview.height / 2, action.top + action.height / 2))
      report("episode balance", [left, right, preview.top + preview.height / 2, action.top + action.height / 2]);
    if (action.width < 44 || action.height < 44 || action.left - preview.right < 7.5)
      report("watch target and gap", [action.width, action.height, action.left - preview.right]);
  }

  // Include unmarked toolbars on the Shows tabs. The old Diary row had
  // no data-show-controls, so its compact year select went unchecked.
  const tabs = document.querySelector('nav[aria-label="Shows"]')?.closest("main");
  for (const bar of all('nav[aria-label="Shows"], nav[aria-label="Show sections"], [role="radiogroup"][aria-label="Season"]')) {
    const links = all('a, [role="radio"]', bar);
    counts.links += links.length;
    for (const link of links) {
      const field = box(link);
      const first = box(links[0]);
      if (!near(first.top, field.top) || !near(first.height, field.height) || field.height < (coarse ? 44 : 32))
        report("navigation row", [first.top, field.top, first.height, field.height]);
      if (link.scrollWidth > link.clientWidth + 1)
        report("navigation clipping", [link.clientWidth, link.scrollWidth]);
    }
  }
  for (const grid of all('[data-focus-list="shows"]')) {
    const rows = new Map();
    for (const card of all(":scope > article", grid)) {
      const bounds = box(card);
      const cover = card.querySelector(".card-cover");
      if (!cover) continue;
      counts.cards++;
      const art = box(cover);
      const first = rows.get(bounds.top);
      if (first && (!near(first.art.bottom, art.bottom) || !near(first.bounds.bottom, bounds.bottom)))
        report("poster and card bottoms", [first.art.bottom, art.bottom, first.bounds.bottom, bounds.bottom]);
      rows.set(bounds.top, { bounds, art });
      if (card.scrollWidth > card.clientWidth + 1)
        report("card overflow", [card.clientWidth, card.scrollWidth]);
    }
  }
  const groups = new Map();
  const controls = [
    "input[type=search]", "[role=combobox]", "[data-sort-direction]", "[data-list-focus=filters]",
    '[role=radiogroup][aria-label="Discover shows"]', '[data-show-controls] [data-catalogue-view]',
  ].join(", ");
  for (const field of all(controls)) {
    const group = field.closest("[data-show-controls]") ?? (tabs?.contains(field) ? tabs : null);
    if (!group || group.contains(field.closest(".glass, dialog, [role=dialog]"))) continue;
    const owner = group.closest("dialog");
    if (owner && (box(field).left < box(owner).left - 0.5 || box(field).right > box(owner).right + 0.5))
      report("control outside dialog", [box(field).left, box(field).right, box(owner).left, box(owner).right]);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(box(field));
  }
  for (const fields of groups.values()) {
    counts.controls += fields.length;
    for (const [i, field] of fields.entries()) {
      if (field.height < (coarse ? 44 : 32) || !near(field.height, fields[0].height))
        report("control heights", [field.height, fields[0].height]);
      for (const other of fields.slice(i + 1)) {
        if (field.bottom <= other.top || other.bottom <= field.top) continue;
        if (!near(field.top, other.top) || Math.max(other.left - field.right, field.left - other.right) < 7.5)
          report("control alignment", [field.top, other.top, field.right, other.left]);
      }
    }
  }
  // A top-layer panel can overflow its own dialog without changing scrollWidth.
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
  const right = left + Math.min(innerWidth, viewport?.width ?? innerWidth);
  const bottom = top + Math.min(innerHeight, viewport?.height ?? innerHeight);
  for (const panel of all("[data-show-controls] [data-filter-panel], .choice-panel")) {
    const bounds = box(panel);
    if (bounds.bottom > bottom + 0.5) report("filter below viewport", [bounds.bottom, bottom]);
    if (bounds.top < top - 0.5 || bounds.left < left - 0.5 || bounds.right > right + 0.5)
      report("filter outside viewport", [bounds.left, bounds.top, bounds.right, right]);
    const owner = panel.closest("dialog");
    if (owner) {
      const d = box(owner);
      if (bounds.left < d.left - 0.5 || bounds.top < d.top - 0.5 ||
          bounds.right > d.right + 0.5 || bounds.bottom > d.bottom + 0.5)
        report("filter outside dialog", [bounds.left, bounds.top, bounds.right, bounds.bottom]);
    }
    for (const footer of all(":scope > div:last-child:not(:first-child)", panel)) {
      const f = box(footer);
      if (f.top < bounds.top - 0.5 || f.bottom > bounds.bottom + 0.5 || footer.scrollWidth > footer.clientWidth + 1)
        report("filter footer clipped", [f.top, f.bottom, bounds.top, bounds.bottom]);
    }
    const headers = all("button[aria-expanded]", panel).map(box);
    for (const h of headers) {
      const first = headers[0];
      if (h.height < (coarse ? 44 : 32) || !near(h.height, first.height) ||
          !near(h.left, first.left) || !near(h.right, first.right))
        report("filter group alignment", [h.left, h.right, h.height, first.left, first.right, first.height]);
    }
  }
  for (const shelf of all("main .snap-x")) {
    const cards = all(":scope > button[data-tooltip]:has([data-show-portrait])", shelf);
    counts.portraits += cards.length;
    for (const card of cards.slice(1)) {
      for (const selector of ["[data-show-portrait]", ":scope > span:first-of-type", ":scope > span:nth-of-type(2)"]) {
        const first = cards[0].querySelector(selector);
        const next = card.querySelector(selector);
        if (!first || !next) continue;
        const a = box(first), b = box(next);
        if (!near(a.top, b.top) || !near(a.width, b.width) || !near(a.height, b.height))
          report("cast alignment", [a.top, b.top, a.width, b.width, a.height, b.height]);
      }
    }
  }
  for (const dialog of all("dialog[open]")) {
    counts.dialogs++;
    const d = box(dialog);
    if (d.left < -0.5 || d.right > innerWidth + 0.5 || d.top < -0.5 || d.bottom > innerHeight + 0.5)
      report("dialog bounds", [d.left, d.top, d.right, d.bottom]);
    for (const panel of all(":scope > div", dialog)) {
      if (Math.abs(panel.scrollLeft) > 0.5) report("dialog scrolled sideways", [panel.scrollLeft]);
      if (panel.scrollWidth > panel.clientWidth + 1)
        report("dialog overflow", [panel.scrollWidth, panel.clientWidth]);
    }
  }
  return { counts, issues };
})();
