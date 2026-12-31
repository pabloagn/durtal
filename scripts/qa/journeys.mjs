/**
 * Collection journeys: drives a headless Chrome through each open collection
 * (perfumes, films, paintings) the way a reader would, against a running
 * server, and fails on the first step that does not hold:
 *
 *   create (the add form) → reload → favourite → edit the title → reload →
 *   find it by search and by the favourites filter → export it → delete it →
 *   its address answers 404 with the not-found view and the export leaves it out.
 *
 *   node scripts/qa/journeys.mjs --disposable [baseUrl] [journey ...]
 *
 * Without a journey name, every journey that needs no seed runs: the three
 * collections, then these (SLN-516). Each makes what it needs and deletes the
 * books, perfumes, films, paintings and collection it made at the end; the
 * people, publisher, series and venues it made stay:
 *
 * - "collect": a perfume, a film and a painting in one collection; reorder,
 *   reload, remove one (it stays in the library), delete the collection.
 * - "books": a publisher, then a book through the add-book wizard with its
 *   series, an edition of that publisher and a bought copy; the series and the
 *   publisher list it; a second edition and its copy from the book's page;
 *   a wanted book hunted in that publisher's edition: add the edition, order
 *   it from the hunt, mark it delivered; the hunt reads received and the book
 *   accessioned.
 * - "kinds": one person writes a book, directs a film, composes a perfume and
 *   paints a painting, and their page lists all four; a sample of one of two
 *   formulations; a director's cut and a performer in two characters; a
 *   museum's original lent to another museum, with a reproduction apart.
 *
 * The "reading" journey (SLN-447) drives the book page's reading tracker on the
 * book that scripts/qa/reading-journey.sql seeds: start mid-book, log, fix a
 * log and undo it, go back, pause, resume, switch edition, log a sitting in the
 * audiobook, finish with a rating and review, undo, finish again and see the
 * next volume, re-read, abandon, undo, resume, log past reads, delete and undo.
 * Then the library (SLN-449): the unread books owned, and the books read this
 * year. Then the reading hub (SLN-448): log from /reading, log "212" from the
 * command palette, filter the journal by year, and add a book that is not in
 * Durtal from the book picker's link, landing on its page with Start reading
 * open. On the way, the timer (SLN-451): start one, reload, pause, resume,
 * stop with a page, Undo, stop again; add and edit a session by hand; and
 * change the day start hour in /settings/reading. Then quotes (SLN-453): add
 * one from Log progress with a thought in bold, find it on /reading/notes by
 * a misspelled word, star it, and see it as the passage of the day. Then
 * goals and the rhythm (SLN-455): set a 30-book goal from the hub's menu,
 * finish a book and see the count go up by one with a neutral line, then set
 * a rhythm of 5 days and see today's mark. Then stats (SLN-456): this year's
 * stats, All time, a pages goal from the stats header, the Year in review from
 * its list, and the review in print (no sidebar, no Print button, white).
 * Then suggestions (SLN-457): empty Up Next and follow "See suggestions", set
 * about 500 pages at hand in Amsterdam, Why this?, Not now, Not for me with a
 * reason, Undo one in the Hidden view, and Pick one for me, started. On the
 * way, a long notes group (SLN-510): Show all draws the rest in place, a
 * note's own address opens its group, and Edit taxonomy shows the book's
 * subject at once and the full list as it loads.
 *
 * The "ebooks" journey (SLN-683) needs the preview's reader seed
 * (--seed-reader): the book page, /ebooks, an eBook's page, Continue reading
 * and the reading hub's Open eBook each open the reader, and its Back lands
 * where its link says.
 *
 * The "import" journey (SLN-450) imports a Goodreads file written here into
 * the books scripts/qa/reading-import-journey.sql seeds: upload it, see the
 * summary and "Book rating 3 kept (the file says 4)", use the file's rating
 * and back, choose a book with the picker, add a missing book and see its row match, commit, check a book
 * page, the journal and the imported review in Edit, see the private note
 * imported on its book page (SLN-453), undo (the note goes too), commit
 * again, and upload the same file again to see nothing left to import. Run the preview
 * with --s3-dir and the list shows the raw file kept; without, "Raw file not
 * kept" (pass --no-s3).
 *
 * "shows" uses preview-local.py --seed-shows and exercises an undoable viewing.
 * It writes and deletes records, so it runs against a disposable database
 * only (scripts/qa/preview-local.py): it refuses to start without
 * --disposable, on any host but this computer, and on port 3100 (the live
 * app). Chrome comes from CHROME, else the Playwright cache
 * (chrome-headless-shell). No dependency: it speaks the DevTools protocol over
 * Node's own WebSocket.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const argv = process.argv.slice(2);
const disposable = argv.includes("--disposable");
const noS3 = argv.includes("--no-s3");
const [baseArg, ...only] = argv.filter((a) => a !== "--disposable" && a !== "--no-s3");
const base = (baseArg ?? "http://127.0.0.1:3410").replace(/\/$/, "");
const target = URL.parse(base);
const refusal = !target
  ? `${base} is not a URL`
  : !disposable
  ? "it writes and deletes records: pass --disposable to confirm the server runs on a disposable database (scripts/qa/preview-local.py)"
  : !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)
    ? `${target.hostname} is not this computer`
    : target.port === "3100"
      ? "port 3100 is the live app"
      : null;
if (refusal) {
  console.error(`Refused: ${refusal}`);
  process.exit(2);
}
const COLLECTIONS = {
  perfumes: { form: "Add perfume", placeholder: "Shalimar", entity: "perfumes", missing: "Perfume not found" },
  films: { form: "Add film", placeholder: "The Thing", entity: "films", missing: "Film not found" },
  paintings: { form: "Add painting", placeholder: "e.g. The Night Watch", entity: "paintings", missing: "Painting not found" },
};
// Without a name, every journey that needs no seed runs
const SEEDLESS = [...Object.keys(COLLECTIONS), "collect", "books", "kinds"];
const JOURNEYS = [...SEEDLESS, "reading", "import", "ebooks", "shows"];
const chosen = only.length ? only : SEEDLESS;

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const cache = join(process.env.HOME ?? "", "Library/Caches/ms-playwright");
  if (!existsSync(cache)) throw new Error("Set CHROME to a Chrome or chrome-headless-shell binary");
  for (const dir of readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell")).sort().reverse())
    for (const sub of readdirSync(join(cache, dir))) {
      const bin = join(cache, dir, sub, "chrome-headless-shell");
      if (existsSync(bin)) return bin;
    }
  throw new Error("No chrome-headless-shell in the Playwright cache: set CHROME");
}

const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(
  findChrome(),
  [`--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "journeys-"))}`, "about:blank"],
  { stdio: "ignore" },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    wsUrl = list.find((t) => t.type === "page")?.webSocketDebuggerUrl;
  } catch {}
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const id = ++seq;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "Page script failed");
  return r.result?.result?.value;
}
async function waitFor(predicate, what, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await evaluate(`(() => { try { return !!(${predicate}); } catch { return false; } })()`)) return;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
async function go(path) {
  await send("Page.navigate", { url: base + path });
  await waitFor("document.readyState === 'complete' && !document.getElementById('S:0')", `${path} to load`);
  await sleep(500);
}
/** Clicks the visible element whose own text (or label) is `text`, inside `scope` */
async function click(text, scope = "document") {
  const ok = await evaluate(`(() => {
    const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const all = [...(${scope}).querySelectorAll('button, a, [role=menuitem], [role=option], div, span')];
    const el = all.find((e) => visible(e) && (e.getAttribute('aria-label') === ${JSON.stringify(text)} || (e.children.length === 0 || e.tagName === 'BUTTON') && e.textContent.trim() === ${JSON.stringify(text)}));
    if (!el) return false;
    (el.closest('button, a, [role=menuitem]') ?? el).click();
    return true;
  })()`);
  if (!ok) throw new Error(`No "${text}" to click`);
  await sleep(400);
}
async function type(selector, text) {
  await evaluate(`(() => { const el = ${selector}; el.focus(); el.select?.(); return true; })()`);
  await send("Input.insertText", { text });
  await sleep(200);
}
/** The whole collection as CSV, through the export the Settings › Data page uses; "" for an empty collection (404) */
const exportCsv = (entity) =>
  evaluate(`fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entity: ${JSON.stringify(entity)}, all: true, format: 'csv' }) })
    .then((r) => { if (r.status === 404) return ''; if (!r.ok) throw new Error('The export answered ' + r.status); return r.text(); })`);
// The last dialog on screen: a closed dialog or a hidden popover (Why this? on every suggestion) draws no box
const DIALOG = "([...document.querySelectorAll('[role=dialog], dialog')].filter((d) => d.getClientRects().length).pop())";
// The open menu, so a menu item is not mistaken for a sidebar link of the same name
const MENU = "document.querySelector('[role=menu]')";
const pageText = () => evaluate("document.querySelector('main')?.innerText ?? ''");
const toastSays = (text) => `[...document.querySelectorAll('[data-sonner-toast]')].some((t) => t.textContent.includes(${JSON.stringify(text)}))`;
/** A field of `scope` by its aria-label, else by its label's text: an input, a textarea or a Select */
const labelled = (text, scope = "document") =>
  `(() => { const s = ${scope}; const t = ${JSON.stringify(text)};
    const named = [...s.querySelectorAll('input, textarea, [role=combobox]')].find((e) => e.getAttribute('aria-label') === t);
    if (named) return named;
    const l = [...s.querySelectorAll('label')].find((e) => e.textContent.trim().replace(/\\s*\\*$/, '') === t);
    return l ? (l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector('input, textarea')) : null; })()`;
/** Types `value` into the field labelled `text`, replacing what it held */
async function fillIn(text, value, scope = "document") {
  if (!(await evaluate(`!!${labelled(text, scope)}`))) throw new Error(`No "${text}" field`);
  await type(labelled(text, scope), value);
}
/** Picks the first option of a Select that starts with `option`, or matches it when a RegExp */
async function pickOption(text, option, scope = "document") {
  const box = labelled(text, scope);
  if (!(await evaluate(`!!${box}`))) throw new Error(`No "${text}" list`);
  await evaluate(`${box}.click(), true`);
  await waitFor(`${box}.parentElement.querySelector('[role=listbox]')`, `the ${text} list`);
  const test = option instanceof RegExp ? `new RegExp(${JSON.stringify(option.source)}).test(t)` : `t.startsWith(${JSON.stringify(option)})`;
  const ok = await evaluate(`(() => { const o = [...${box}.parentElement.querySelectorAll('[role=option]')].find((e) => { const t = e.textContent.trim().replace(/^✓\\s*/, ''); return ${test}; }); if (!o) return false; o.click(); return true; })()`);
  if (!ok) throw new Error(`No "${option}" in ${text}`);
  await sleep(250);
}
/** In an open search picker labelled `label`, finds `name` and picks it, or creates it */
async function searchPick(label, name, scope = "document") {
  const input = `${scope}.querySelector('input[aria-label=${JSON.stringify(label)}]')`;
  await waitFor(input, `the ${label} search`);
  await type(input, name);
  const choice = `[...${input}.parentElement.querySelectorAll('button')].find((b) => !b.disabled && (b.textContent.trim().split(' · ')[0] === ${JSON.stringify(name)} || b.textContent.trim() === ${JSON.stringify(`Create “${name}”`)}))`;
  await waitFor(choice, `"${name}" in the ${label} search`);
  await evaluate(`${choice}.click(), true`);
  await waitFor(`!${input}`, `the ${label} search to close`);
  await sleep(300);
}
/** Adds a perfume, film or painting through its add form, titled `title`; resolves to its page */
async function addRecord(name, title) {
  const c = COLLECTIONS[name];
  await go(`/${name}/new`);
  await type(`document.querySelector('input[placeholder=${JSON.stringify(c.placeholder)}]')`, title);
  return submitRecord(name);
}
async function submitRecord(name) {
  await click(COLLECTIONS[name].form, "document.querySelector('main')");
  await waitFor(`location.pathname !== '/${name}/new' && location.pathname.startsWith('/${name}/')`, "the new record's page");
  return evaluate("location.pathname");
}
/** Deletes the record on `path` from its Actions menu */
async function deleteRecord(name, path) {
  await go(path);
  await click("Actions", "document.querySelector('main')");
  await click("Delete", MENU);
  await waitFor(DIALOG, "the delete dialog");
  await click("Delete", DIALOG);
  await waitFor(`location.pathname === '/${name}'`, "the collection home after the delete");
}
/** Deletes the book on `path` from its title row's Actions menu */
async function deleteBook(path) {
  await go(path);
  await click("Actions", "document.querySelector('main')");
  await click("Delete work", MENU);
  await waitFor(DIALOG, "the delete dialog");
  await click("Delete", DIALOG);
  await waitFor("location.pathname === '/library'", "the library after the delete");
}
/** Sets the status of the order for `title` from its panel in the pipeline */
async function orderStatus(title, status) {
  await go("/provenance");
  const card = `[...document.querySelectorAll('main button')].find((b) => b.textContent.includes(${JSON.stringify(title)}))`;
  await waitFor(card, "the order in the pipeline");
  await evaluate(`${card}.click(), true`);
  await waitFor("document.querySelector('[aria-label=\"Change status\"]')", "the order's panel");
  await evaluate("document.querySelector('[aria-label=\"Change status\"]').click(), true");
  await sleep(300);
  await click(status, "document.querySelector('[aria-label=\"Change status\"]').parentElement");
  await waitFor(toastSays(`Status updated to ${status}`), `the order to be ${status}`);
}
/** A valid ISBN-13 of the 979 range, from a number */
function isbn13(n) {
  const body = `979${String(n % 1e9).padStart(9, "0")}`;
  const sum = [...body].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}

async function journey(name) {
  const c = COLLECTIONS[name];
  const stamp = Date.now().toString(36);
  const title = `Journey ${name} ${stamp}`;
  const renamed = `${title} renamed`;
  const steps = [];
  const step = async (label, fn) => {
    await fn();
    steps.push(label);
  };
  try {
    let path = "";
    await step("create", async () => {
      path = await addRecord(name, title);
    });
    await step("reload", async () => {
      await go(path);
      if (!(await pageText()).includes(title)) throw new Error("The page does not show the title");
    });
    await step("favourite", async () => {
      await click("Add to favourites");
      await waitFor("document.querySelector('[aria-label=\"Remove from favourites\"]')", "the favourite to save");
      await go(path);
      await waitFor("document.querySelector('[aria-label=\"Remove from favourites\"]')", "the favourite after a reload");
    });
    await step("edit", async () => {
      await click("Actions", "document.querySelector('main')");
      await click("Edit");
      await waitFor(`${DIALOG}?.querySelector('input[placeholder=${JSON.stringify(c.placeholder)}]')`, "the edit form");
      await type(`${DIALOG}.querySelector('input[placeholder=${JSON.stringify(c.placeholder)}]')`, renamed);
      await click("Save", DIALOG);
      await waitFor(`!${DIALOG} || !${DIALOG}.open && !document.querySelector('[role=dialog]')`, "the edit form to close", 20000).catch(() => {});
      await go(path);
      if (!(await pageText()).includes(renamed)) throw new Error("The new title did not save");
    });
    await step("search", async () => {
      await go(`/${name}?q=${encodeURIComponent(renamed)}`);
      await waitFor(`document.querySelector('main').innerText.includes(${JSON.stringify(renamed)})`, "the record in the search");
    });
    await step("favourites filter", async () => {
      await go(`/${name}?favourite=1`);
      await waitFor(`document.querySelector('main').innerText.includes(${JSON.stringify(renamed)})`, "the record in favourites");
    });
    await step("export", async () => {
      const csv = await exportCsv(c.entity);
      if (!csv.includes(renamed)) throw new Error("The export does not hold the record");
    });
    await step("delete", async () => {
      await deleteRecord(name, path);
      // Its old address answers 404, as a deleted book's does (0286, SLN-546), and shows the not-found view
      const status = await evaluate(`fetch(${JSON.stringify(path)}, { headers: { Accept: 'text/html' } }).then((r) => r.status)`);
      if (status !== 404) throw new Error(`The deleted record's address answered ${status}, not 404`);
      await go(path);
      await waitFor(`document.querySelector('main').innerText.includes(${JSON.stringify(c.missing)})`, `"${c.missing}"`);
      const csv = await exportCsv(c.entity);
      if (csv.includes(renamed)) throw new Error("The export still holds the deleted record");
    });
    console.log(`ok    ${name}: ${steps.join(" → ")}`);
    return true;
  } catch (error) {
    console.log(`FAIL  ${name}: ${steps.join(" → ")}${steps.length ? " → " : ""}✗ ${error.message}`);
    return false;
  }
}

/** The reading journey on /library/journey-reading (seed: scripts/qa/reading-journey.sql) */
async function readingJourney() {
  const path = "/library/journey-reading";
  const steps = [];
  const step = async (label, fn) => {
    await fn();
    steps.push(label);
  };
  const control = "[...document.querySelectorAll('main button')].find((b) => /^(Start reading|Reading ·|Paused at|Read|Abandoned at)/.test(b.textContent.trim()))";
  const label = () => evaluate(`${control}?.textContent.trim() ?? ''`);
  const expectLabel = (pattern) => waitFor(`/${pattern}/.test(${control}?.textContent ?? '')`, `the control to read ${pattern}`);
  const menu = async (item) => {
    await evaluate(`${control}.click()`);
    await waitFor("document.querySelector('[role=menu]')", "the reading menu");
    await click(item, "[...document.querySelectorAll('[role=menu]')].pop()");
  };
  /** A field of the open dialog by its label's text */
  const field = (text) =>
    `(() => { const byAria = ${DIALOG}.querySelector('input[aria-label=' + ${JSON.stringify(JSON.stringify(text))} + ']'); if (byAria) return byAria; const l = [...${DIALOG}.querySelectorAll('label')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)})); return document.getElementById(l.htmlFor); })()`;
  const fill = async (text, value) => {
    await evaluate(`(() => { const el = ${field(text)}; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(200);
  };
  /** Picks an option of a custom Select, found by its label or aria-label, in that Select's own list */
  const choose = async (text, option) => {
    const box = `(${DIALOG}.querySelector('[role=combobox][aria-label=' + ${JSON.stringify(JSON.stringify(text))} + ']') ?? ${field(text)})`;
    await evaluate(`${box}.click(), true`);
    await waitFor(`${box}.parentElement.querySelector('[role=listbox]')`, `the ${text} list`);
    const ok = await evaluate(`(() => { const o = [...${box}.parentElement.querySelectorAll('[role=option]')].find((e) => e.textContent.trim().replace(/^✓\\s*/, '').startsWith(${JSON.stringify(option)})); if (!o) return false; o.click(); return true; })()`);
    if (!ok) throw new Error(`No "${option}" in ${text}`);
    await sleep(250);
  };
  const save = async (text) => {
    await click(text, DIALOG);
    await waitFor(`!document.querySelector('dialog[open]')`, "the dialog to close").catch(() => {});
    await sleep(600);
  };
  /** Clicks Undo on the toast that says `message` */
  const undo = async (message) => {
    const button = `[...document.querySelectorAll('[data-sonner-toast]')].find((t) => t.textContent.includes(${JSON.stringify(message)}))?.querySelector('button[data-button], button:not([aria-label])')`;
    await waitFor(button, `the Undo of "${message}"`);
    await evaluate(`${button}.click()`);
    await sleep(1000);
  };
  const log = async (value, choice) => {
    await menu("Log progress");
    await waitFor(`${DIALOG}?.querySelector('form')`, "Log progress");
    await fill("Where are you?", value);
    if (choice) await evaluate(`${DIALOG}.querySelector('input[value=${choice}]').click()`);
    await save("Log");
  };
  try {
    await step("start at p. 150", async () => {
      await go(path);
      await menu("Start reading");
      await waitFor(`${DIALOG}?.textContent.includes("I'm at")`, "the Start dialog");
      await choose("I'm at", "Amsterdam");
      await fill("Already at", "150");
      await waitFor(`${DIALOG}.textContent.includes('Starting at p. 150 of 600 · 25%')`, "the start line");
      await save("Start reading");
      await expectLabel("Reading · p\\. 150 of 600 · 25%");
    });
    await step("log 212, +20", async () => {
      await log("212");
      await expectLabel("p\\. 212 of 600");
      await log("+20");
      await expectLabel("p\\. 232 of 600");
    });
    await step("fix a log and undo; go back", async () => {
      await log("200", "fix_last_log");
      await expectLabel("p\\. 200 of 600");
      await undo("Logged p. 200");
      await go(path);
      await expectLabel("p\\. 232 of 600");
      await log("200", "went_back");
      await expectLabel("p\\. 200 of 600");
    });
    await step("pause, resume, switch edition", async () => {
      await menu("Pause");
      await expectLabel("Paused at 33%");
      await menu("Resume");
      await expectLabel("Reading ·");
      await menu("Edit reading");
      await choose("Edition", "English · Journey Reading, pocket, 2010 · 480 p.");
      await waitFor(`${DIALOG}.textContent.includes('p. 200 of 600 becomes p. 160 of 480')`, "the remap line");
      await save("Save");
      await expectLabel("p\\. 160 of 480");
    });
    await step("a sitting in the audiobook", async () => {
      await menu("Log progress");
      await click("Read in another edition or format", DIALOG);
      await choose("Read in another edition or format", "English · Journey Reading, audio, 2015");
      await fill("Where are you?", "50%");
      await waitFor(`${DIALOG}.textContent.includes('the reading moves to p. 240 of 480')`, "the move line");
      await save("Log");
      await expectLabel("p\\. 240 of 480 · 50%");
    });
    await step("finish with 4.5 and a review; undo; finish again", async () => {
      const finish = async (review) => {
        await menu("Finish");
        await waitFor(`${DIALOG}?.querySelector('[role=slider]')`, "the Finish dialog");
        // One key at a time: the slider renders between keys, as when typed
        for (const key of ["4", "ArrowRight"]) {
          await evaluate(`(() => { const s = ${DIALOG}.querySelector('[role=slider]'); s.focus(); s.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })); return true; })()`);
          await sleep(200);
        }
        await waitFor(`${DIALOG}.querySelector('[role=slider]').getAttribute('aria-valuetext') === '4.5 stars'`, "the rating 4.5");
        if (review) {
          await evaluate(`(() => { window.prompt = () => 'https://example.com/watt'; const area = ${DIALOG}.querySelector('[contenteditable=true]'); area.focus(); return true; })()`);
          await send("Input.insertText", { text: "A strange comedy" });
          await evaluate(`(() => { const sel = getSelection(); sel.selectAllChildren(${DIALOG}.querySelector('[contenteditable=true]')); return true; })()`);
          await click("Bold", DIALOG);
          await click("Link", DIALOG);
        }
        await click("Finish", DIALOG);
        await waitFor(`document.querySelector('[data-next-volume]') || !document.querySelector('dialog[open]')`, "the finish to save");
        await sleep(600);
      };
      await finish(true);
      await undo("Finished Journey Reading");
      await click("Close", "document");
      await go(path);
      await expectLabel("Reading · p\\. 240 of 480");
      if (await evaluate("!!document.querySelector('main [role=img][aria-label^=\"Rated\"]')")) throw new Error("The book's rating did not come back");
      // The review was kept through the Undo
      await finish(false);
      await waitFor("document.querySelector('[data-next-volume]')?.textContent.includes('on your shelf in Amsterdam')", "the next volume panel");
      await click("Close", "document");
      await go(path);
      await expectLabel("Read · ");
      await waitFor("document.querySelector('main [role=img][aria-label=\"Rated 4.5 out of 5\"]')", "the book's rating");
      await waitFor("document.querySelector('#reading strong') && document.querySelector('#reading a[href=\"https://example.com/watt\"]')", "the review's bold and link");
    });
    await step("re-read, abandon, undo, abandon, resume", async () => {
      await menu("Start a re-read");
      await waitFor(`${DIALOG}?.textContent.includes("I'm at")`, "the Start dialog");
      await save("Start reading");
      await expectLabel("Reading ·");
      const abandon = async () => {
        await menu("Abandon");
        await choose("Why", "The prose");
        await save("Abandon");
        await expectLabel("Abandoned at");
      };
      await abandon();
      await undo("Abandoned Journey Reading");
      await go(path);
      await expectLabel("Reading ·");
      await abandon();
      await menu("Resume this reading");
      await expectLabel("Reading ·");
    });
    /** Presses keys as the keyboard does: "r", then "l" opens Log a past read */
    const press = async (...keys) => {
      await evaluate("document.activeElement?.blur(), true");
      for (const key of keys) {
        await send("Input.dispatchKeyEvent", { type: "keyDown", key, text: key, code: `Key${key.toUpperCase()}` });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key, code: `Key${key.toUpperCase()}` });
        await sleep(300);
      }
    };
    await step("past reads in 2009 and Apr 2019", async () => {
      // While a reading is open, Log a past read is on the R menu
      await press("r", "l");
      await choose("Finished: how precise", "Year");
      await fill("Finished: year", "2009");
      await save("Log read");
      await press("r", "l");
      await choose("Started: how precise", "Day");
      await fill("Started: year", "2019");
      await choose("Started: month", "April");
      await fill("Started: day", "14");
      await choose("Finished: how precise", "Month");
      await fill("Finished: year", "2019");
      await choose("Finished: month", "April");
      await click("Log read", DIALOG);
      await waitFor("!document.querySelector('dialog[open]')", "the second past read to save", 8000);
      await go(path);
      await waitFor("document.getElementById('reading')?.innerText.includes('Finished 2009')", "the 2009 read");
      await waitFor("document.getElementById('reading')?.innerText.includes('14 Apr 2019 to Apr 2019')", "the April 2019 read");
    });
    await step("delete a reading and undo", async () => {
      const count = () => evaluate("document.querySelectorAll('#reading [data-reading]').length");
      const before = await count();
      await evaluate("document.querySelector('#reading [data-reading=history] [data-reading-menu]').click()");
      await sleep(300);
      await click("Delete");
      await waitFor(DIALOG, "the delete dialog");
      await click("Delete", DIALOG);
      await waitFor(`document.querySelectorAll('#reading [data-reading]').length === ${before - 1}`, "the reading to go");
      await undo("Reading deleted");
      await go(path);
      if ((await count()) !== before) throw new Error("The reading did not come back");
    });
    // The reading hub (SLN-448): the reading is open again
    const card = "[...document.querySelectorAll('[data-hub-card]')].find((c) => c.textContent.includes('Journey Reading'))";
    await step("log from the hub", async () => {
      await go("/reading");
      await waitFor(card, "the hub's card");
      await evaluate(`${card}.querySelector('[data-hub-log]').click()`);
      await waitFor(`${DIALOG}?.querySelector('form')`, "Log progress");
      await fill("Where are you?", "200");
      // Behind the last log: say it was a mistyped one
      await evaluate(`${DIALOG}.querySelector('input[value=fix_last_log]')?.click(), true`);
      await save("Log");
      await waitFor(`${card}.querySelector('[data-hub-position]').textContent.startsWith('p. 200 of')`, "the card at p. 200");
    });
    await step('log "212" from the palette', async () => {
      // Cmd+K on a Mac, Ctrl+K elsewhere: the palette refuses both at once
      await evaluate("(() => { const mac = /Mac|iPhone|iPad/.test(navigator.platform); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', metaKey: mac, ctrlKey: !mac, bubbles: true })); return true; })()");
      await waitFor("document.querySelector('[cmdk-input]')", "the palette");
      const item = "[...document.querySelectorAll('[cmdk-item]')].find((e) => e.textContent.includes('Log p. 212 · Journey Reading'))";
      await evaluate("(() => { const i = document.querySelector('[cmdk-input]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '212'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
      await waitFor(item, "Log p. 212 in the palette");
      await evaluate(`${item}.click()`);
      await waitFor(`${DIALOG}?.querySelector('form') && ${field("Where are you?")}.value === '212'`, "Log progress with 212");
      await save("Log");
      await waitFor(`${card}.querySelector('[data-hub-position]').textContent.startsWith('p. 212 of')`, "the card at p. 212");
    });
    // The reading timer and sessions by hand (SLN-451), on the book page
    const chip = "[...document.querySelectorAll('[data-timer-chip]')].find((c) => c.getClientRects().length)";
    const stopTo = async (page) => {
      await evaluate("document.querySelector('[data-reading-timer]').click()");
      await waitFor(`${DIALOG}?.textContent.includes('Stop the timer')`, "stop mode");
      await fill("Where are you?", page);
      await save("Stop timer");
    };
    await step("start a timer, reload, see it run", async () => {
      await go(path);
      await waitFor("document.querySelector('[data-reading-timer]')", "Start timer");
      await evaluate("document.querySelector('[data-reading-timer]').click()");
      await waitFor(chip, "the timer chip");
      await go(path);
      await waitFor(`/^\\d+:\\d\\d$/.test(${chip}?.querySelector('.tabular-nums')?.textContent.trim() ?? '')`, "the running timer after a reload");
    });
    await step("pause, resume", async () => {
      const pause = `${chip}.querySelector('[data-timer-pause]')`;
      await evaluate(`${pause}.click()`);
      await waitFor(`${pause}?.getAttribute('aria-label') === 'Resume timer'`, "the paused timer");
      await evaluate(`${pause}.click()`);
      await waitFor(`${pause}?.getAttribute('aria-label') === 'Pause timer'`, "the running timer");
    });
    await step("stop at p. 230, undo, stop again", async () => {
      await stopTo("230");
      await waitFor(`!${chip}`, "the chip to go");
      await expectLabel("p\\. 230 of");
      await undo("Saved");
      await waitFor(chip, "the timer running again");
      await go(path);
      await expectLabel("p\\. 212 of");
      await stopTo("230");
      await waitFor(`!${chip}`, "the chip to go");
      await expectLabel("p\\. 230 of");
    });
    await step("add and edit a session by hand", async () => {
      await go(path);
      await evaluate("document.querySelector('[data-reading=current] [data-session-add]').click()");
      await waitFor(`${DIALOG}?.querySelector('[data-session-from]')?.textContent === 'From p. 230, where the session before ended'`, "Add a session from p. 230");
      await fill("Where did it end?", "240");
      await fill("Minutes", "25");
      await save("Add session");
      await expectLabel("p\\. 240 of");
      await evaluate("document.querySelector('[data-reading=current] [data-sessions-toggle]').click()");
      const added = "[...document.querySelectorAll('[data-reading=current] [data-session]')].find((r) => r.textContent.includes('25 min · 10 p.'))";
      await waitFor(added, "the added session in the list");
      await evaluate(`${added}.querySelector('[data-session-menu]').click()`);
      await sleep(300);
      await click("Edit", "[...document.querySelectorAll('[role=menu]')].pop()");
      await waitFor(`${DIALOG}?.textContent.includes('Edit session')`, "Edit session");
      await fill("Where did it end?", "245");
      await save("Save");
      await expectLabel("p\\. 245 of");
    });
    await step("change the day start hour", async () => {
      const box = "document.getElementById('reading-day-start-hour')";
      const pick = async (option) => {
        await evaluate(`${box}.click(), true`);
        await waitFor(`${box}.parentElement.querySelector('[role=listbox]')`, "the hour list");
        await evaluate(`[...${box}.parentElement.querySelectorAll('[role=option]')].find((o) => o.textContent.trim().replace(/^✓\\s*/, '') === ${JSON.stringify(option)}).click(), true`);
        await sleep(800);
      };
      await go("/settings/reading");
      await waitFor(box, "the reading settings");
      await pick("02:00");
      await go("/settings/reading");
      await waitFor(`${box}.textContent.includes('02:00')`, "02:00 after a reload");
      await pick("04:00");
      await go("/settings/reading");
      await waitFor(`${box}.textContent.includes('04:00')`, "04:00 back");
    });
    // Up Next (SLN-452): three books from the library, reordered by keyboard, the top one started
    const queueOrder = "[...document.querySelectorAll('[data-queue-row]')].map((r) => r.querySelector('a').textContent.trim())";
    await step("add three books to Up Next from the library", async () => {
      await go("/library?q=queue+journey&sort=title");
      await waitFor("[...document.querySelectorAll('main h3')].filter((h) => h.textContent.startsWith('Queue Journey')).length === 3", "the three books");
      await click("Select", "document.querySelector('main')");
      await evaluate("[...document.querySelectorAll('main h3')].filter((h) => h.textContent.startsWith('Queue Journey')).forEach((h) => h.click()), true");
      await waitFor("document.querySelector('[data-bulk-queue]')", "the bulk toolbar");
      await evaluate("document.querySelector('[data-bulk-queue]').click()");
      await waitFor("[...document.querySelectorAll('[data-sonner-toast]')].some((t) => t.textContent.includes('Added 3'))", "Added 3");
      await go("/reading/next");
      await waitFor(`${queueOrder}.join() === 'Queue Journey One,Queue Journey Three,Queue Journey Two'`, "the three in Up Next, in the library's order");
    });
    await step("reorder Up Next by keyboard", async () => {
      // Lift the third with Space, two up, drop with Space
      await evaluate("[...document.querySelectorAll('[data-queue-handle]')][2].focus(), true");
      for (const key of [" ", "ArrowUp", "ArrowUp", " "]) {
        const code = key === " " ? "Space" : key;
        await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: key === " " ? 32 : 38 });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: key === " " ? 32 : 38 });
        await sleep(400);
      }
      await waitFor(`${queueOrder}[0] === 'Queue Journey Two'`, "Queue Journey Two at the top");
      await go("/reading/next");
      await waitFor(`${queueOrder}.join() === 'Queue Journey Two,Queue Journey One,Queue Journey Three'`, "the new order after a reload");
    });
    await step("start the top book; it leaves Up Next", async () => {
      await evaluate("document.querySelector('[data-queue-start]').click()");
      await waitFor(`${DIALOG}?.textContent.includes("I'm at")`, "Start reading");
      await save("Start reading");
      await waitFor("[...document.querySelectorAll('[data-sonner-toast]')].some((t) => t.textContent.includes('Started Queue Journey Two · removed from Up Next'))", "the toast");
      await go("/reading/next");
      await waitFor(`${queueOrder}.join() === 'Queue Journey One,Queue Journey Three'`, "Up Next without the started book");
    });
    // Quotes and notes (SLN-453)
    const PASSAGE = "La beauté sera convulsive ou ne sera pas";
    const passageItem = `[...document.querySelectorAll('[data-note]')].find((n) => n.textContent.includes(${JSON.stringify(PASSAGE)}))`;
    await step("add a quote from Log progress, with a thought in bold", async () => {
      await go(path);
      await menu("Log progress");
      await waitFor(`${DIALOG}?.querySelector('[data-log-quote]')`, "Log progress");
      await fill("Where are you?", "250");
      await evaluate(`${DIALOG}.querySelector('[data-log-quote]').click()`);
      await waitFor(`${DIALOG}?.querySelector('[data-note-dialog]') && ${DIALOG}.querySelector('[data-note-position]').value === '250'`, "the note dialog at p. 250");
      await evaluate(`(() => { const t = ${DIALOG}.querySelector('[data-note-body]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(PASSAGE)}); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      await waitFor(`${DIALOG}.querySelector('.tiptap-content[contenteditable=true]')`, "the thought's editor");
      await evaluate(`${DIALOG}.querySelector('.tiptap-content').focus(), true`);
      await evaluate(`${DIALOG}.querySelector('button[aria-label=Bold]').click(), true`);
      await send("Input.insertText", { text: "The last line" });
      await sleep(300);
      await click("Add", DIALOG);
      // Closing the quote goes back to Log progress, with what was typed there
      await waitFor(`${DIALOG}?.querySelector('form') && ${field("Where are you?")}.value === '250'`, "Log progress again, with 250");
      await evaluate(`[...${DIALOG}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel').click(), true`);
      await go(path);
      await waitFor(`${passageItem}?.closest('[data-notes-section]') && ${passageItem}.querySelector('[data-note-thought] strong')?.textContent === 'The last line'`, "the quote and its bold thought on the book page");
      if (!(await evaluate(`${passageItem}.querySelector('[data-note-meta]').textContent.includes('p. 250')`))) throw new Error("The quote is not at p. 250");
    });
    await step("find it on /reading/notes by a misspelled word, and star it", async () => {
      await go("/reading/notes?q=convulsivo");
      await waitFor(passageItem, "the quote found by a misspelled word");
      await evaluate(`${passageItem}.querySelector('button[aria-pressed]').click()`);
      await waitFor(`${passageItem}.querySelector('button[aria-pressed=true]')`, "the star on");
      await sleep(800);
      await go("/reading/notes?fav=1");
      await waitFor(`${passageItem}?.querySelector('button[aria-pressed=true]')`, "the quote among the favourites");
    });
    await step("see it as the passage of the day", async () => {
      await go("/reading");
      await waitFor(`document.querySelector('[data-hub-passage]')?.textContent.includes(${JSON.stringify(PASSAGE)})`, "the passage of the day");
    });
    // A long notes group, and the edit dialogs' lists (SLN-510)
    const notesPath = "/library/journey-notes";
    const drawn = "document.querySelectorAll('[data-notes-section] [data-note]').length";
    await step("open a long notes group with Show all, in place", async () => {
      await go(notesPath);
      await waitFor(`${drawn} === 10 && document.querySelector('[data-notes-show-all]')?.textContent === 'Show all 14'`, "the group at its first 10 notes");
      await evaluate("document.querySelector('[data-notes-show-all]').scrollIntoView({ block: 'center' }), true");
      await sleep(300);
      const before = await evaluate("({ y: scrollY, top: document.querySelector('[data-notes-show-all]').parentElement.getBoundingClientRect().top })");
      await evaluate("document.querySelector('[data-notes-show-all]').click(), true");
      await waitFor(`${drawn} === 14 && !document.querySelector('[data-notes-show-all]')`, "all 14 notes");
      const after = await evaluate("({ y: scrollY, top: document.activeElement.getBoundingClientRect().top, note: document.activeElement.querySelector('[data-note]')?.textContent ?? '' })");
      if (after.y !== before.y) throw new Error(`The page moved from ${before.y} to ${after.y}`);
      if (Math.abs(after.top - before.top) > 0.5) throw new Error(`The 11th note is at ${after.top}, the button was at ${before.top}`);
      if (!after.note.includes("Journey note 11")) throw new Error(`The focus is on "${after.note.slice(0, 40)}", not the 11th note`);
    });
    await step("a note's own address opens its group", async () => {
      const id = await evaluate("document.querySelectorAll('[data-notes-section] li')[12].id");
      await go("/reading");
      await go(`${notesPath}#${id}`);
      await waitFor(`${drawn} === 14 && (() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()`, "the 13th note in view");
    });
    await step("edit the taxonomy: the book's subject at once, the full list as it loads", async () => {
      await go(notesPath);
      await click("Actions", "document.querySelector('main')");
      await click("Edit Taxonomy");
      const subject = (name) => `[...${DIALOG}.querySelectorAll('label')].find((l) => l.textContent.trim() === ${JSON.stringify(name)})?.querySelector('input')`;
      await waitFor(`${subject("Journey Decadence")}?.checked`, "the book's subject, checked");
      await waitFor(`${subject("Journey Symbolism")} && !${DIALOG}.querySelector('[data-options-loading], [data-options-failed]')`, "the full list of subjects");
      await evaluate(`${subject("Journey Symbolism")}.click(), true`);
      await save("Save");
      await go(notesPath);
      await click("Actions", "document.querySelector('main')");
      await click("Edit Taxonomy");
      await waitFor(`${subject("Journey Decadence")}?.checked && ${subject("Journey Symbolism")}?.checked`, "both subjects saved");
      await click("Cancel", DIALOG);
    });
    // Goals and the rhythm (SLN-455)
    const goalCount = "Number(document.querySelector('[data-goal-card=books] [data-goal-title]')?.textContent.split(' ')[0].replace(/,/g, ''))";
    let before = 0;
    await step("set a 30-book goal from the hub's menu", async () => {
      await go("/reading");
      await evaluate("document.querySelector('[data-hub-menu-open]').click()");
      await waitFor("document.querySelector('[role=menu]')", "the hub's menu");
      await click("Set a reading goal", "[...document.querySelectorAll('[role=menu]')].pop()");
      await waitFor(`${DIALOG}?.querySelector('[data-goal-dialog]')`, "the goal dialog");
      await fill("Books", "30");
      await save("Save");
      await waitFor("/ of 30 books$/.test(document.querySelector('[data-goal-card=books] [data-goal-title]')?.textContent ?? '')", "the books goal card");
      before = await evaluate(goalCount);
    });
    await step("finish a book and see the goal count it, neutrally", async () => {
      const card = "[...document.querySelectorAll('[data-hub-card]')].find((c) => c.textContent.includes('Queue Journey Two'))";
      await waitFor(card, "Queue Journey Two's card");
      await evaluate(`${card}.querySelector('[data-hub-menu]').click()`);
      await waitFor("document.querySelector('[role=menu]')", "the card's menu");
      await click("Finish", "[...document.querySelectorAll('[role=menu]')].pop()");
      await waitFor(`${DIALOG}?.textContent.includes('Finish')`, "the Finish dialog");
      await save("Finish");
      await go("/reading");
      await waitFor(`${goalCount} === ${before + 1}`, `${before + 1} of 30 books`);
      const line = await evaluate("document.querySelector('[data-goal-card=books] [data-goal-line]').textContent");
      if (!line || /behind|streak|lost|fail/i.test(line)) throw new Error(`The goal line reads "${line}"`);
    });
    await step("set a rhythm of 5 days and see today's mark", async () => {
      const box = "document.getElementById('reading-rhythm-days')";
      await go("/settings/reading");
      await waitFor(box, "the rhythm setting");
      await evaluate(`${box}.click(), true`);
      await waitFor(`${box}.parentElement.querySelector('[role=listbox]')`, "the rhythm list");
      await evaluate(`[...${box}.parentElement.querySelectorAll('[role=option]')].find((o) => o.textContent.trim().replace(/^✓\\s*/, '') === '5 days a week').click(), true`);
      await sleep(800);
      await go("/reading");
      await waitFor("document.querySelector('[data-hub-rhythm] [data-today][data-read]') && /of 5 days this week/.test(document.querySelector('[data-rhythm-week]').textContent)", "today marked as a reading day, of 5");
    });
    // Stats and the Year in review (SLN-456)
    const thisYear = new Date().getFullYear();
    await step("open this year's stats and switch to All time", async () => {
      await go("/reading/stats");
      await waitFor(`document.querySelector('[data-stats-years] [aria-current=page]')?.textContent === '${thisYear}' && document.querySelector('[data-stats-section=numbers]')`, "this year's numbers");
      await waitFor("document.querySelector('[data-chart-frame][tabindex=\"0\"] svg[role=img]')", "a chart");
      await click("All time", "document.querySelector('[data-stats-years]')");
      await waitFor("location.search === '?year=all' && document.querySelector('[data-stats-section=numbers] h2')?.textContent === 'All time in numbers'", "all time's numbers");
    });
    await step("set a pages goal from the stats header", async () => {
      await go("/reading/stats");
      await evaluate("document.querySelector('[data-goal-open]').click()");
      await waitFor(`${DIALOG}?.querySelector('[data-goal-dialog]')`, "the goal dialog");
      await fill("Pages", "5000");
      await save("Save");
      await go("/reading/stats");
      await waitFor("/ of 5,000 pages$/.test(document.querySelector('[data-stats-section=numbers] [data-goal-card=pages] [data-goal-title]')?.textContent ?? '')", "the pages goal on the stats page");
    });
    await step("open the Year in review from its list", async () => {
      await go("/reading/year");
      await waitFor(`document.querySelector('[data-review-year="${thisYear}"]')`, `${thisYear} in the list`);
      await evaluate(`document.querySelector('[data-review-year="${thisYear}"]').click()`);
      await waitFor(`location.pathname === '/reading/year/${thisYear}' && document.querySelector('h1')?.textContent === '${thisYear} in review' && document.querySelector('[data-review-wall] a')`, `the ${thisYear} review with its covers`);
    });
    await step("print the Year in review without the app around it", async () => {
      await send("Emulation.setEmulatedMedia", { media: "print" });
      try {
        // Print sits in a print:hidden box: it draws no box on paper
        await waitFor("getComputedStyle(document.getElementById('app-sidebar')).display === 'none' && document.querySelector('[data-print]').getClientRects().length === 0", "the sidebar and Print hidden on paper");
        await waitFor("getComputedStyle(document.querySelector('main')).marginLeft === '0px' && getComputedStyle(document.documentElement).backgroundColor === 'rgb(255, 255, 255)'", "the page at full width on white");
      } finally {
        await send("Emulation.setEmulatedMedia", { media: "" });
      }
    });
    // Suggestions (SLN-457)
    const firstRow = "document.querySelector('[data-suggestion]')";
    await step("empty Up Next and follow See suggestions", async () => {
      await go("/reading/next");
      for (let i = 0; i < 20 && (await evaluate("!!document.querySelector('[data-queue-row]')")); i++) {
        await evaluate("document.querySelector('[data-queue-menu]').click()");
        await waitFor("document.querySelector('[role=menu]')", "the row's menu");
        await click("Remove from Up Next", "[...document.querySelectorAll('[role=menu]')].pop()");
        await sleep(1000);
      }
      await waitFor("document.querySelector('[data-queue-suggestions]')", "See suggestions in the empty Up Next");
      await evaluate("document.querySelector('[data-queue-suggestions]').click()");
      await waitFor("location.pathname === '/reading/suggestions' && location.search === '?scope=owned' && document.querySelector('[data-suggestion-constraints]')", "the owned suggestions");
    });
    await step("set about 500 pages, owned, at hand in Amsterdam", async () => {
      await type("document.querySelector('[data-suggestion-about]')", "500");
      await evaluate("document.querySelector('[data-suggestion-about]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), true");
      await waitFor("new URLSearchParams(location.search).get('about') === '500' && new URLSearchParams(location.search).get('length') === 'about'", "about 500 pages in the URL");
      await click("Filter");
      await click("At hand in");
      // A filter option is a label around its checkbox
      await waitFor("[...document.querySelectorAll('[data-suggestion-constraints] label')].some((l) => l.textContent.trim() === 'Amsterdam')", "Amsterdam under At hand in");
      await evaluate("[...document.querySelectorAll('[data-suggestion-constraints] label')].find((l) => l.textContent.trim() === 'Amsterdam').click(), true");
      await waitFor("new URLSearchParams(location.search).get('home') && new URLSearchParams(location.search).get('about') === '500'", "at hand in Amsterdam, about 500 pages");
      await waitFor("document.querySelector('[data-suggestion-list]') || document.body.innerText.includes('Nothing matches these constraints')", "the constrained list");
      // The actions below run on all owned books
      await go("/reading/suggestions");
      await waitFor(firstRow, "a suggestion");
    });
    let notNow = "";
    await step("open Why this? and say Not now", async () => {
      await evaluate(`${firstRow}.querySelector('[data-why-open]').click()`);
      await waitFor("document.querySelector('[data-why-popover]:popover-open [data-why-part]')", "Why this?");
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      notNow = await evaluate(`${firstRow}.dataset.suggestion`);
      await evaluate(`${firstRow}.querySelector('[data-suggestion-not-now]').click()`);
      await waitFor(`!document.querySelector('[data-suggestion="${notNow}"]')`, "the book gone after Not now");
    });
    await step("say Not for me with a reason", async () => {
      await waitFor(firstRow, "the next suggestion");
      const id = await evaluate(`${firstRow}.dataset.suggestion`);
      await evaluate(`${firstRow}.querySelector('[data-suggestion-menu]').click()`);
      await waitFor("document.querySelector('[role=menu]')", "the suggestion's menu");
      await click("Not for me because…", "[...document.querySelectorAll('[role=menu]')].pop()");
      await waitFor(`${DIALOG}?.querySelector('[data-not-for-me]')`, "Not for me");
      await evaluate(`${DIALOG}.querySelector('[data-reason=too_long]').click(), true`);
      await save("Hide it");
      await waitFor(`!document.querySelector('[data-suggestion="${id}"]')`, "the book gone after Not for me");
    });
    await step("open the Hidden view and Undo one", async () => {
      await go("/reading/suggestions?view=hidden");
      await waitFor("document.querySelectorAll('[data-hidden]').length >= 2 && document.body.innerText.includes('Not for me: Too long')", "Not now and Not for me in the Hidden view");
      const before = await evaluate("document.querySelectorAll('[data-hidden]').length");
      await evaluate(`document.querySelector('[data-hidden-undo="${notNow}"]').click()`);
      await waitFor(`document.querySelectorAll('[data-hidden]').length === ${before - 1}`, "one fewer hidden book");
    });
    await step("Pick one for me and start it", async () => {
      await go("/reading/suggestions");
      await evaluate("document.querySelector('[data-pick-open]').click()");
      await waitFor(`${DIALOG}?.querySelector('[data-pick] [data-pick-reasons] li')`, "a pick with its reasons");
      await evaluate(`${DIALOG}.querySelector('[data-pick-another]')?.click(), true`);
      await sleep(400);
      await evaluate(`${DIALOG}.querySelector('[data-pick-start]').click()`);
      await waitFor(`${DIALOG}?.open && ${DIALOG}.textContent.includes("I'm at")`, "Start reading on the pick");
      await click("Cancel", DIALOG);
    });
    await step("filter the journal by year", async () => {
      await go("/reading/journal?yearMin=2009&yearMax=2009");
      await waitFor("document.querySelector('[data-journal-summary]')", "the journal");
      const rows = await evaluate("[...document.querySelectorAll('[data-journal-row]')].map((r) => r.textContent)");
      const groups = await evaluate("[...document.querySelectorAll('#list-start h3')].map((h) => h.textContent)");
      if (!rows.length || !rows.every((r) => r.includes('2009')) || groups.join() !== "2009")
        throw new Error(`The 2009 filter shows ${rows.length} rows in ${groups.join(", ")}`);
      if (!rows.some((r) => r.includes("Journey Reading"))) throw new Error("The 2009 read of Journey Reading is not in the journal");
    });
    // Reading across the library (SLN-449)
    const titles = "[...document.querySelectorAll('main h3')].map((h) => h.textContent.trim())";
    await step("the library's unread books I own", async () => {
      await go("/library?q=journey&reading=unread&holding=owned");
      await waitFor(`${titles}.includes('Journey Sequel')`, "Journey Sequel among the unread books owned");
      if ((await evaluate(titles)).includes("Journey Reading")) throw new Error("Journey Reading is read, yet listed as unread");
    });
    await step("the library's books read this year", async () => {
      const year = new Date().getFullYear();
      await go(`/library?q=journey&readFrom=${year}&readTo=${year}`);
      await waitFor(`${titles}.includes('Journey Reading')`, "Journey Reading among the books read this year");
      if ((await evaluate(titles)).includes("Journey Sequel")) throw new Error("Journey Sequel is unread, yet listed as read this year");
    });
    await step("add a book from the picker and start it", async () => {
      const title = `Journey Loan ${Date.now() % 100000}`;
      await go("/reading");
      await evaluate("document.querySelector('[data-hub-start]').click()");
      await waitFor(`${DIALOG}?.querySelector('input[aria-label="Search books"]')`, "the book picker");
      await fill("Search books", title);
      await waitFor(`${DIALOG}.querySelector('[data-picker-empty] [data-picker-add]')`, "Not in Durtal? Add");
      await evaluate(`${DIALOG}.querySelector('[data-picker-empty] [data-picker-add]').click()`);
      await waitFor(`location.pathname === '/library/new' && document.querySelector('input[placeholder^="Search by title"]')?.value === ${JSON.stringify(title)}`, "the add page searching the title");
      await click("Enter details manually");
      await waitFor("document.getElementById('title')", "the details step");
      await type("document.getElementById('title')", title);
      await type("document.getElementById('author')", "Journey Author");
      await click("Fast Track");
      await waitFor(`location.pathname.startsWith('/library/journey-loan') && !location.search.includes('then')`, "the new book's page");
      await waitFor(`${DIALOG}?.open && ${DIALOG}.textContent.includes("I'm at")`, "Start reading on the new book");
    });
    console.log(`ok    reading: ${steps.join(" → ")}`);
    return true;
  } catch (error) {
    const toastText = await evaluate("[...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ')").catch(() => "");
    const dialogText = await evaluate(`${DIALOG}?.open ? ${DIALOG}.innerText.replace(/\\s+/g, ' ').slice(0, 300) : ''`).catch(() => "");
    console.log(`FAIL  reading: ${steps.join(" → ")}${steps.length ? " → " : ""}✗ ${error.message} (control: ${await label().catch(() => "?")})${toastText ? ` [toasts: ${toastText}]` : ""}${dialogText ? ` [dialog: ${dialogText}]` : ""}`);
    return false;
  }
}

/** The import journey (seed: scripts/qa/reading-import-journey.sql) */
async function importJourney() {
  const steps = [];
  const step = async (label, fn) => {
    await fn();
    steps.push(label);
  };
  const header = ["Book Id", "Title", "Author", "Author l-f", "Additional Authors", "ISBN", "ISBN13", "My Rating", "Average Rating", "Publisher", "Binding", "Number of Pages", "Year Published", "Original Publication Year", "Date Read", "Date Added", "Bookshelves", "Bookshelves with positions", "Exclusive Shelf", "My Review", "Spoiler", "Private Notes", "Read Count", "Owned Copies"];
  const rows = [
    { "Book Id": "9000001", Title: "Import Journey Reread", Author: "Journey Author", "My Rating": "5", "Date Read": "2020/03/14", "Exclusive Shelf": "read", "My Review": "<b>Bold</b> review", "Read Count": "2" },
    { "Book Id": "9000002", Title: "Import Journey Rated", Author: "Journey Author", ISBN13: '="9780000000019"', "My Rating": "4", "Date Read": "2021/05/05", "Exclusive Shelf": "read", "Read Count": "1", "Private Notes": "Lent to Ana<br/>Read it twice" },
    { "Book Id": "9000003", Title: "Import Journey Current", Author: "Journey Author", "Date Read": "2018/08/08", "Exclusive Shelf": "currently-reading", "Read Count": "1" },
    { "Book Id": "9000004", Title: "Import Journey Dropped", Author: "Journey Author", "Date Read": "2022/02/02", Bookshelves: "dnf", "Exclusive Shelf": "read", "Read Count": "1" },
    { "Book Id": "9000005", Title: "Import Journey Twin", Author: "Someone Else", "Exclusive Shelf": "read", "Read Count": "1" },
    { "Book Id": "9000006", Title: "Import Journey Missing", Author: "Journey Newcomer", "Date Read": "2023/07/01", "Exclusive Shelf": "read", "Read Count": "1" },
    { "Book Id": "9000007", Title: "Import Journey Shelf", Author: "Journey Author", "Exclusive Shelf": "to-read", "Date Added": "2024/01/02", "Read Count": "0" },
    { "Book Id": "9000008", Title: "Import Journey Wanted Too", Author: "Journey Stranger", "Exclusive Shelf": "to-read", "Read Count": "0" },
  ];
  const cell = (v) => (/[",\n]/.test(v) && !v.startsWith("=") ? `"${v.replace(/"/g, '""')}"` : v);
  const file = join(mkdtempSync(join(tmpdir(), "import-journey-")), "goodreads_library_export.csv");
  writeFileSync(file, [header.join(","), ...rows.map((r) => header.map((h) => cell(r[h] ?? "")).join(","))].join("\n") + "\n");
  const row = (n) => `document.querySelector('[data-import-row="${n}"]')`;
  const toast = (text) => `[...document.querySelectorAll('[data-sonner-toast]')].some((t) => t.textContent.includes(${JSON.stringify(text)}))`;
  let importId = "";
  const upload = async () => {
    await go("/reading/import");
    await waitFor("document.querySelector('[data-import-file]')", "the upload area");
    const { result } = await send("DOM.getDocument", { depth: 0 });
    const { result: input } = await send("DOM.querySelector", { nodeId: result.root.nodeId, selector: "[data-import-file]" });
    await send("DOM.setFileInputFiles", { nodeId: input.nodeId, files: [file] });
    await waitFor("/^\\/reading\\/import\\/[0-9a-f-]{36}$/.test(location.pathname) && document.querySelector('[data-import-summary]')", "the preview", 60000);
    importId = await evaluate("location.pathname.split('/').pop()");
  };
  try {
    await step("upload a Goodreads file", upload);
    await step("see the summary and the rating kept", async () => {
      const summary = await evaluate("document.querySelector('[data-import-summary]').textContent");
      if (summary !== "8 rows · 4 exact · 1 to choose · 2 not in Durtal · 2 want to read · 1 book rating differs") throw new Error(`The summary reads "${summary}"`);
      await waitFor(`${row(2)}?.textContent.includes('Book rating 3 kept (the file says 4)')`, "the kept rating");
      await waitFor(`${row(1)}?.textContent.includes('+1 earlier read, date unknown') && ${row(1)}.textContent.includes('Book rating set to 5')`, "the re-read's line");
      await waitFor("document.querySelector('[data-import-commit]').textContent === 'Import 6 readings and 1 note, and add 1 book to Up Next'", "Import 6 readings and 1 note, and add 1 book to Up Next");
      // The private note waits in its own section, to import with its exact row (SLN-453)
      await waitFor(`document.querySelector('[data-import-note="2"] [data-import-note-decide=import][aria-pressed=true]') && document.querySelector('[data-import-note="2"]').textContent.includes('Read it twice')`, "the private note, to import");
      // The to-read book is in the Want to read section, to go to Up Next (SLN-452)
      await waitFor(`${row(7)}?.closest('[data-import-section]')?.dataset.importSection === 'to_read' && ${row(7)}.textContent.includes('Goes to the bottom of Up Next')`, "the to-read row");
    });
    await step("use the file's rating, then keep the book's", async () => {
      const box = `${row(2)}.querySelector('[data-import-rating] input')`;
      await evaluate(`${box}.click(), true`);
      await waitFor(`${row(2)}.textContent.includes('Book rating 3 replaced by 4') && ${box}.checked`, "the rating replaced");
      await evaluate(`${box}.click(), true`);
      await waitFor(`${row(2)}.textContent.includes('Book rating 3 kept (the file says 4)') && !${box}.checked`, "the rating kept again");
    });
    await step("choose a book with the picker", async () => {
      await evaluate(`${row(5)}.querySelector('[data-import-pick]').click()`);
      await waitFor(`${DIALOG}?.querySelector('[data-picker-results] button')`, "the picker's books");
      const ok = await evaluate(`(() => { const b = [...${DIALOG}.querySelectorAll('[data-picker-results] button')].find((e) => e.textContent.includes('Import Journey Twin') && e.textContent.includes('Journey Author')); if (!b) return false; b.click(); return true; })()`);
      if (!ok) throw new Error("No Import Journey Twin by Journey Author in the picker");
      await waitFor(`${row(5)}?.textContent.includes('Chosen by you') && ${row(5)}.querySelector('[data-import-decide=import][aria-pressed=true]')`, "the chosen book, to import");
    });
    await step("add a missing book and see its row match", async () => {
      const href = await evaluate(`${row(6)}.querySelector('[data-import-add]').getAttribute('href')`);
      if (href !== "/library/new?q=Import+Journey+Missing+Journey+Newcomer") throw new Error(`Add this book links to ${href}`);
      await evaluate(`sessionStorage.setItem('durtal-import-added', ${JSON.stringify(importId)}), true`);
      await go(href);
      await click("Enter details manually");
      await waitFor("document.getElementById('title')", "the details step");
      await type("document.getElementById('title')", "Import Journey Missing");
      await type("document.getElementById('author')", "Journey Newcomer");
      await click("Fast Track");
      await waitFor("location.pathname.startsWith('/library/import-journey-missing')", "the new book's page", 90000);
      await go(`/reading/import/${importId}`);
      await waitFor(`${row(6)}?.querySelector('[data-import-book]')`, "the row matched to the new book", 90000);
      await evaluate(`${row(6)}.querySelector('[data-import-decide=import]').click()`);
      await waitFor("document.querySelector('[data-import-commit]').textContent === 'Import 8 readings and 1 note, and add 1 book to Up Next'", "Import 8 readings and 1 note, and add 1 book to Up Next");
    });
    await step("commit", async () => {
      await evaluate("document.querySelector('[data-import-commit]').click()");
      await waitFor(toast("8 readings written · 1 book added to Up Next · 1 note imported"), "8 readings written · 1 book added to Up Next · 1 note imported", 60000);
      await waitFor(`${row(1)}?.querySelector('[data-import-outcome]')?.textContent.includes('Written (2)')`, "the re-read's outcome");
    });
    const shelfInUpNext = "[...document.querySelectorAll('[data-queue-row]')].some((r) => r.textContent.includes('Import Journey Shelf'))";
    await step("see the to-read book in Up Next", async () => {
      await go("/reading/next");
      await waitFor(shelfInUpNext, "Import Journey Shelf in Up Next");
    });
    await step("check the book page and the journal", async () => {
      await go("/library/import-journey-reread");
      await waitFor("document.getElementById('reading')?.innerText.includes('14 Mar 2020')", "the 2020 read on the book page");
      await go("/reading/journal?q=Import+Journey");
      await waitFor("document.querySelectorAll('[data-journal-row]').length === 8", "8 imported readings in the journal");
    });
    const importedNote = "[...document.querySelectorAll('[data-notes-section] [data-note]')].some((n) => n.textContent.includes('Lent to Ana'))";
    await step("see the private note on its book page", async () => {
      await go("/library/import-journey-rated");
      await waitFor(importedNote, "the imported note on Import Journey Rated");
    });
    await step("open the imported review in Edit", async () => {
      await go("/reading/journal?q=Import+Journey");
      await waitFor("document.querySelectorAll('[data-journal-row]').length === 8", "the journal");
      const menu = "[...document.querySelectorAll('[data-journal-row]')].find((r) => r.textContent.includes('Import Journey Reread') && r.textContent.includes('2020'))?.querySelector('[data-journal-menu]')";
      await evaluate(`${menu}.click()`);
      await waitFor("document.querySelector('[role=menu]')", "the row's menu");
      await click("Edit", "[...document.querySelectorAll('[role=menu]')].pop()");
      await waitFor(`${DIALOG}?.querySelector('form strong')?.textContent === 'Bold'`, "the review's bold text in Edit");
      await evaluate(`${DIALOG}.querySelector('button[data-variant=ghost]')?.click(), true`);
      await sleep(500);
    });
    await step("undo", async () => {
      await go(`/reading/import/${importId}`);
      await evaluate(`document.querySelector('[data-import-undo="${importId}"]').click()`);
      await waitFor("document.querySelector('[data-import-undo-confirm]')", "the undo question");
      await evaluate("document.querySelector('[data-import-undo-confirm]').click()");
      await waitFor(toast("8 readings removed · 1 book taken off Up Next · 1 note removed"), "8 readings removed · 1 book taken off Up Next · 1 note removed", 60000);
      await go("/reading/next");
      await waitFor(`!(${shelfInUpNext})`, "Up Next without the imported book");
      await go("/library/import-journey-rated");
      // The book has no reading left, so its Reading section is gone too: wait for the title
      await waitFor(`document.querySelector('main h1')?.textContent.includes('Import Journey Rated') && !(${importedNote})`, "the book page without the imported note");
      await go(`/reading/import/${importId}`);
    });
    await step("commit again", async () => {
      await waitFor("document.querySelector('[data-import-commit]')?.textContent === 'Import 8 readings and 1 note, and add 1 book to Up Next'", "Import 8 readings and 1 note, and add 1 book to Up Next again");
      await evaluate("document.querySelector('[data-import-commit]').click()");
      await waitFor(toast("8 readings written"), "8 readings written again", 60000);
    });
    await step("upload the same file again: nothing to import", async () => {
      await upload();
      const summary = await evaluate("document.querySelector('[data-import-summary]').textContent");
      if (summary !== "8 rows · 1 not in Durtal · 2 want to read · 6 already in Durtal") throw new Error(`The second upload's summary reads "${summary}"`);
      await waitFor("document.querySelector('[data-import-commit]').disabled && document.querySelector('[data-import-commit]').textContent === 'Nothing to import'", "Nothing to import");
      await waitFor(`document.querySelector('[data-import-note="2"] [data-import-note-state=present]')?.textContent === 'Already in Durtal (Same source)'`, "the note already in Durtal");
    });
    await step(noS3 ? "the list says Raw file not kept" : "the list shows the raw file kept", async () => {
      await go("/reading/import");
      const text = await evaluate(`document.querySelector('[data-import-item="${importId}"]')?.textContent ?? ''`);
      if (!text) throw new Error("The import is not in the list");
      if (noS3 !== text.includes("Raw file not kept")) throw new Error(`The list reads "${text}"`);
    });
    console.log(`ok    import: ${steps.join(" → ")}`);
    return true;
  } catch (error) {
    const toastText = await evaluate("[...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ')").catch(() => "");
    console.log(`FAIL  import: ${steps.join(" → ")}${steps.length ? " → " : ""}✗ ${error.message}${toastText ? ` [toasts: ${toastText}]` : ""}`);
    return false;
  }
}

/** Runs `steps` as one journey: each is [label, fn]; prints the steps that held and the one that did not */
async function run(name, steps) {
  const done = [];
  try {
    for (const [label, fn] of steps) {
      await fn();
      done.push(label);
    }
    console.log(`ok    ${name}: ${done.join(" → ")}`);
    return true;
  } catch (error) {
    const toastText = await evaluate("[...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ')").catch(() => "");
    const where = await evaluate("location.pathname").catch(() => "?");
    console.log(`FAIL  ${name}: ${done.join(" → ")}${done.length ? " → " : ""}✗ ${error.message} (on ${where})${toastText ? ` [toasts: ${toastText}]` : ""}`);
    return false;
  }
}

/**
 * The collect journey (SLN-362): a perfume, a film and a painting in one
 * collection, reordered, reloaded, one removed and kept in the library
 */
async function collectJourney() {
  const stamp = Date.now().toString(36);
  const shelf = `Journey shelf ${stamp}`;
  const titles = { perfumes: `Journey scent ${stamp}`, films: `Journey reel ${stamp}`, paintings: `Journey panel ${stamp}` };
  const paths = {};
  let collection = "";
  // The members in the collection's order, by their Move … earlier buttons
  const order = "[...document.querySelectorAll('main button[aria-label$=\" earlier\"]')].map((b) => b.getAttribute('aria-label').replace(/^Move /, '').replace(/ earlier$/, '')).join(' | ')";
  const expectOrder = (...names) => waitFor(`${order} === ${JSON.stringify(names.join(" | "))}`, `the order ${names.join(", ")}`);
  const openCollections = async (path) => {
    await go(path);
    await click("Actions", "document.querySelector('main')");
    await click("Collections", MENU);
    await waitFor(`${DIALOG}?.querySelector('input[aria-label="Find or create a collection"]')`, "the collections dialog");
    await type(`${DIALOG}.querySelector('input[aria-label="Find or create a collection"]')`, shelf);
  };
  return run("collect", [
    ["add a perfume, a film and a painting", async () => {
      for (const name of Object.keys(titles)) paths[name] = await addRecord(name, titles[name]);
    }],
    ["collect the perfume into a new collection", async () => {
      await openCollections(paths.perfumes);
      await click("Create & add", DIALOG);
      await waitFor(toastSays("Collection created"), "the collection to be created");
    }],
    ["add the film and the painting to it", async () => {
      for (const name of ["films", "paintings"]) {
        await openCollections(paths[name]);
        await waitFor(`[...${DIALOG}.querySelectorAll('button[type=submit]')].some((b) => b.textContent.trim() === 'Add' && !b.disabled)`, "Add, the collection found");
        await click("Add", DIALOG);
        await waitFor(toastSays("Added to collection"), `the ${name.slice(0, -1)} to be added`);
      }
    }],
    ["open it: the three in the order added", async () => {
      await go(`/collections?q=${encodeURIComponent(shelf)}`);
      const href = await evaluate(`document.querySelector('main a[aria-label=${JSON.stringify(`Open ${shelf}`)}]')?.getAttribute('href') ?? ''`);
      if (!href) throw new Error("The collection is not on /collections");
      collection = href;
      await go(collection);
      await expectOrder(titles.perfumes, titles.films, titles.paintings);
    }],
    ["move the painting earlier, reload", async () => {
      await click(`Move ${titles.paintings} earlier`);
      await expectOrder(titles.perfumes, titles.paintings, titles.films);
      await go(collection);
      await expectOrder(titles.perfumes, titles.paintings, titles.films);
    }],
    ["remove the film: gone from the collection, kept in the library", async () => {
      await click(`Remove ${titles.films} from collection`);
      await waitFor(toastSays("Removed from collection. Kept in your library."), "the removal");
      await go(collection);
      await expectOrder(titles.perfumes, titles.paintings);
      await go(paths.films);
      if (!(await pageText()).includes(titles.films)) throw new Error("The film's page is gone");
    }],
    ["delete the collection and the three records", async () => {
      await go(collection);
      await click("Delete collection");
      await waitFor(DIALOG, "the delete dialog");
      await click("Delete collection", DIALOG);
      await waitFor("location.pathname === '/collections'", "/collections after the delete");
      for (const name of Object.keys(titles)) await deleteRecord(name, paths[name]);
    }],
  ]);
}

/**
 * The books journey: a publisher, then a book in the add-book wizard with its
 * series, an edition of that publisher and a bought copy; the series and the
 * publisher list it; a second edition and its copy from the book's page; and
 * acquisition: a wanted book hunted in the publisher's edition, the edition
 * ordered from the hunt and delivered in the provenance pipeline
 */
async function booksJourney() {
  const stamp = Date.now().toString(36);
  const title = `Journey Book ${stamp}`;
  const author = `Journey Writer ${stamp}`;
  const series = `Journey Series ${stamp}`;
  const house = `Journey House ${stamp}`;
  const isbn = isbn13(Date.now());
  const isbnTwo = isbn13(Date.now() + 1);
  const wish = `Journey Wish ${stamp}`;
  let housePath = "";
  let book = "";
  let wanted = "";
  const main = "document.querySelector('main')";
  const hunt = "[...document.querySelectorAll('main section')].find((s) => s.querySelector('h2, h3')?.textContent.trim().startsWith('Hunting for'))";
  const next = async () => {
    await evaluate("document.querySelector('main [data-shortcut=\"next\"]').click(), true");
    await sleep(400);
  };
  /** The copy form of the open dialog or the wizard: a physical location, a format, how it came */
  const copy = async (scope, format, acquired) => {
    await pickOption("Location", /, physical$/, scope);
    await pickOption("Format", format, scope);
    if (acquired) {
      await click("Acquisition", scope);
      await pickOption("Type", acquired.type, scope);
      await fillIn("Source", acquired.source, scope);
      await fillIn("Price", acquired.price, scope);
      await fillIn("Currency", acquired.currency, scope);
    }
  };
  return run("books", [
    ["add a publisher", async () => {
      await go("/publishers/new");
      await fillIn("Name", house);
      await click("Add publisher", main);
      await waitFor("location.pathname.startsWith('/publishers/') && location.pathname !== '/publishers/new'", "the publisher's page");
      housePath = await evaluate("location.pathname");
    }],
    ["add a book: series, an edition of the publisher, a bought copy", async () => {
      await go("/library/new");
      await click("Enter details manually");
      await waitFor("document.getElementById('title')", "the details step");
      await type("document.getElementById('title')", title);
      await type("document.getElementById('author')", author);
      await type("document.getElementById('seriesName')", series);
      await type("document.getElementById('seriesPosition')", "1");
      await click("Edition details");
      await waitFor("document.getElementById('isbn13')", "the edition step");
      await type("document.getElementById('isbn13')", isbn);
      await type("document.getElementById('publisher')", house);
      await evaluate("[...document.querySelectorAll('main button')].find((b) => b.textContent.trim().startsWith('Add copies')).click(), true");
      await waitFor(`${labelled("Location")}`, "the copies step");
      await copy("document", "Hardcover", { type: "Purchase", source: "Journey Books", price: "12.50", currency: "EUR" });
      await next();
      await waitFor("[...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Review')", "the categorize step");
      await click("Review", main);
      await waitFor("[...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Add to catalogue')", "the review");
      if (!(await pageText()).includes(title)) throw new Error("The review does not show the title");
      await click("Add to catalogue", main);
      await waitFor("location.pathname.startsWith('/library/') && location.pathname !== '/library/new'", "the new book's page", 60000);
      book = await evaluate("location.pathname");
    }],
    ["its page: author, series, edition, copy", async () => {
      await go(book);
      const text = await pageText();
      for (const part of [title, author, series, isbn, house, "Hardcover", "Journey Books"])
        if (!text.includes(part)) throw new Error(`The book's page does not show "${part}"`);
    }],
    ["the series and the publisher list it", async () => {
      await go(`/series?q=${encodeURIComponent(series)}`);
      const href = await evaluate(`document.querySelector('main a[aria-label=${JSON.stringify(`Open ${series}`)}]')?.getAttribute('href') ?? ''`);
      if (!href) throw new Error("The series is not on /series");
      await go(href);
      await waitFor(`document.querySelector('main').innerText.includes(${JSON.stringify(title)})`, "the book in its series");
      await go(housePath);
      await waitFor(`document.querySelector('main').innerText.includes(${JSON.stringify(title)})`, "the book on its publisher's page");
    }],
    ["add a second edition and a copy of it", async () => {
      await go(book);
      await click("Add edition", main);
      await waitFor(`${DIALOG}?.textContent.includes('Add edition')`, "the edition form");
      await fillIn("ISBN-13", isbnTwo, DIALOG);
      await click("Create edition", DIALOG);
      await waitFor(toastSays("Edition created"), "the edition to save");
      await go(book);
      await waitFor(`document.querySelector('main').innerText.includes(${JSON.stringify(isbnTwo)})`, "the second edition");
      const label = await evaluate(`[...document.querySelectorAll('main [data-tooltip^="Add instance for"]')].map((b) => b.getAttribute('data-tooltip')).pop() ?? ''`);
      if (!label) throw new Error("No Add instance for the second edition");
      await evaluate(`[...document.querySelectorAll('main [data-tooltip^="Add instance for"]')].pop().click(), true`);
      await waitFor(`${DIALOG} && ${labelled("Location", DIALOG)}`, "the copy form");
      await copy(DIALOG, "Paperback");
      await click("Create instance", DIALOG);
      await waitFor(toastSays("Copy added"), "the copy to save");
      await go(book);
      if (!(await pageText()).includes("Paperback")) throw new Error("The second edition's copy is not on the page");
    }],
    ["a wanted book: hunt for the publisher's edition", async () => {
      await go("/library/new");
      await click("Enter details manually");
      await waitFor("document.getElementById('title')", "the details step");
      await type("document.getElementById('title')", wish);
      await type("document.getElementById('author')", author);
      await pickOption("Status", "Wanted", main);
      await click("Fast Track");
      await waitFor("location.pathname.startsWith('/library/') && location.pathname !== '/library/new'", "the new book's page", 60000);
      wanted = await evaluate("location.pathname");
      await waitFor(hunt, "Hunting for on a wanted book");
      await click("Add target", hunt);
      await pickOption("Edition preference", "From a publisher", hunt);
      await type(labelled("Publisher", hunt), house);
      const option = `[...${hunt}.querySelectorAll('[role=option]')].find((o) => o.querySelector('span')?.textContent.trim() === ${JSON.stringify(house)})`;
      await waitFor(option, "the publisher in the search");
      await evaluate(`${option}.click(), true`);
      // The form's own Add target, below the heading's
      await waitFor(`[...${hunt}.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Add target').pop()?.disabled === false`, "Add target, the publisher chosen");
      await evaluate(`[...${hunt}.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Add target').pop().click(), true`);
      await waitFor(toastSays("Added to acquisition targets"), "the target to save");
      await go(wanted);
      const text = await evaluate(`${hunt}?.innerText ?? ''`);
      if (!text.includes(`${house} edition`) || !text.includes("Wanted")) throw new Error(`Hunting for reads "${text.replace(/\s+/g, " ")}"`);
    }],
    ["find the edition, order it from the hunt", async () => {
      await click("Add edition", main);
      await waitFor(`${DIALOG}?.textContent.includes('Add edition')`, "the edition form");
      await fillIn("Publisher", house, DIALOG);
      await click("Create edition", DIALOG);
      await waitFor(toastSays("Edition created"), "the edition to save");
      await go(wanted);
      const order = await evaluate(`[...${hunt}.querySelectorAll('a')].find((a) => a.textContent.trim() === 'Order')?.getAttribute('href') ?? ''`);
      if (!order) throw new Error("The hunt has no Order link");
      await go(order);
      await waitFor(`${DIALOG}?.textContent.includes('New order') && ${labelled("Edition", DIALOG)}`, "the order form with the hunt");
      await pickOption("Edition", new RegExp(house), DIALOG);
      await click("Next", DIALOG);
      await click("Next", DIALOG);
      await click("Create order", DIALOG);
      await waitFor(toastSays(`Order for "${wish}" created`), "the order to save");
      await go(wanted);
      const text = await evaluate(`${hunt}?.innerText ?? ''`);
      if (!text.includes("On order")) throw new Error(`Hunting for reads "${text.replace(/\s+/g, " ")}"`);
      if (!(await pageText()).includes("On order")) throw new Error("The book is not on order");
    }],
    ["it arrives: the hunt is received, the book accessioned", async () => {
      await orderStatus(wish, "Delivered");
      await go(wanted);
      const text = await evaluate(`${hunt}?.innerText ?? ''`);
      if (!text.includes("Received")) throw new Error(`Hunting for reads "${text.replace(/\s+/g, " ")}"`);
      if (!(await pageText()).includes("Accessioned")) throw new Error("The book is not accessioned");
    }],
    ["its return is recorded from the book page, and both books are deleted", async () => {
      // A delivered order is the book's acquisition record, so the delete
      // waits on Returned; the order has left the pipeline (SLN-1507)
      await go(wanted);
      await click("Record return", "document.querySelector('main')");
      await waitFor(toastSays("Return recorded"), "the return to be recorded");
      for (const path of [book, wanted]) await deleteBook(path);
    }],
  ]);
}

/**
 * The kinds journey, across books, films, perfumes and paintings: one person
 * writes a book, directs a film, composes a perfume and paints a painting, and
 * their page lists all four; a sample of one of the perfume's formulations; a
 * director's cut of the film with a performer in two characters; and the
 * painting's original, owned by a museum and lent to another, with a
 * reproduction of it kept apart
 */
async function kindsJourney() {
  const stamp = Date.now().toString(36);
  const person = `Journey Polymath ${stamp}`;
  const actor = `Journey Player ${stamp}`;
  const titles = { book: `Journey Novel ${stamp}`, films: `Journey Feature ${stamp}`, perfumes: `Journey Accord ${stamp}`, paintings: `Journey Canvas ${stamp}` };
  const museum = `Journey Museum ${stamp}`;
  const kunsthalle = `Journey Kunsthalle ${stamp}`;
  const paths = {};
  const main = "document.querySelector('main')";
  /** The section of the page whose heading is `title` */
  const section = (title) => `[...document.querySelectorAll('main section')].find((s) => s.querySelector('h2, h3')?.textContent.trim().startsWith(${JSON.stringify(title)}))`;
  const sectionText = (title) => evaluate(`${section(title)}?.innerText ?? ''`);
  return run("kinds", [
    ["one person: the author of a book", async () => {
      await go("/library/new");
      await click("Enter details manually");
      await waitFor("document.getElementById('title')", "the details step");
      await type("document.getElementById('title')", titles.book);
      await type("document.getElementById('author')", person);
      await click("Fast Track");
      await waitFor("location.pathname.startsWith('/library/') && location.pathname !== '/library/new'", "the new book's page", 60000);
      paths.book = await evaluate("location.pathname");
    }],
    ["the director of a film, with a performer in two characters", async () => {
      await go("/films/new");
      await type(`document.querySelector('input[placeholder=${JSON.stringify(COLLECTIONS.films.placeholder)}]')`, titles.films);
      await click("Add a person: direction and writing", main);
      await searchPick("Search people: direction and writing", person);
      await click("Add a person: cast", main);
      await searchPick("Search people: cast", actor);
      await fillIn(`${actor}: characters`, "The Twin / The Double");
      paths.films = await submitRecord("films");
    }],
    ["the perfumer of a perfume and the painter of a painting", async () => {
      await go("/perfumes/new");
      await type(`document.querySelector('input[placeholder=${JSON.stringify(COLLECTIONS.perfumes.placeholder)}]')`, titles.perfumes);
      await click("Add to people", main);
      await searchPick("Search people", person);
      paths.perfumes = await submitRecord("perfumes");
      await go("/paintings/new");
      await type(`document.querySelector('input[placeholder=${JSON.stringify(COLLECTIONS.paintings.placeholder)}]')`, titles.paintings);
      await click("Add to painters", main);
      await searchPick("Search painters", person);
      paths.paintings = await submitRecord("paintings");
    }],
    ["their page lists the book, the film, the perfume and the painting", async () => {
      await go(`/people?q=${encodeURIComponent(person)}`);
      const href = await evaluate(`document.querySelector('main a[aria-label=${JSON.stringify(person)}]')?.getAttribute('href') ?? ''`);
      if (!href) throw new Error("The person is not on /people");
      await go(href);
      for (const [heading, title] of [["Books", titles.book], ["Films", titles.films], ["Perfumes", titles.perfumes], ["Paintings", titles.paintings]])
        if (!(await sectionText(heading)).includes(title)) throw new Error(`"${heading}" on their page does not list ${title}`);
    }],
    ["a sample of one of the perfume's two formulations", async () => {
      await go(paths.perfumes);
      for (const concentration of ["Eau de Parfum", "Extrait de Parfum"]) {
        await click("Add formulation", main);
        await waitFor(`${DIALOG} && ${labelled("Concentration", DIALOG)}`, "the formulation form");
        await pickOption("Concentration", concentration, DIALOG);
        await click("Add formulation", DIALOG);
        await waitFor(toastSays("Formulation added"), "the formulation to save");
        await go(paths.perfumes);
      }
      await click("Add", section("Bottles and samples"));
      await waitFor(`${DIALOG} && ${labelled("Formulation", DIALOG)}`, "the bottle form");
      await pickOption("Formulation", "Extrait", DIALOG);
      await click("Sample", DIALOG);
      await fillIn("Size", "2", DIALOG);
      await click("Add sample", DIALOG);
      await waitFor(toastSays("Sample added"), "the sample to save");
      await go(paths.perfumes);
      const text = await sectionText("Bottles and samples");
      if (!/sample/i.test(text) || !text.includes("Extrait")) throw new Error(`The bottles read "${text.replace(/\s+/g, " ")}"`);
    }],
    ["the film's director's cut, the performer's two characters", async () => {
      await go(paths.films);
      const cast = await pageText();
      if (!cast.includes(actor) || !cast.includes("The Twin") || !cast.includes("The Double")) throw new Error("The cast does not show the performer's two characters");
      await click("Add version", main);
      await waitFor(`${DIALOG} && ${labelled("Name", DIALOG)}`, "the version form");
      await fillIn("Name", "Director's cut", DIALOG);
      await fillIn("Runtime", "2h 10m", DIALOG);
      await click("Add version", DIALOG);
      await waitFor(`!${DIALOG}`, "the version form to close");
      await go(paths.films);
      const versions = await sectionText("Versions");
      if (!versions.includes("Director's cut") || !versions.includes("2h 10m")) throw new Error(`The versions read "${versions.replace(/\s+/g, " ")}"`);
    }],
    ["the painting: a museum's original, lent to another; a reproduction apart", async () => {
      await go(paths.paintings);
      await click("Add original", main);
      await waitFor(`${DIALOG} && ${labelled("Owned by", DIALOG)}`, "the object form");
      await pickOption("Owned by", "A museum or institution", DIALOG);
      await click("Choose: institution", DIALOG);
      await searchPick("Search: institution", museum, DIALOG);
      await click("Add", DIALOG);
      await waitFor(toastSays("Object added"), "the original to save");
      await go(paths.paintings);
      await click("Actions", section("Original"));
      await click("Record a loan", MENU);
      await waitFor(`${DIALOG} && ${labelled("Where", DIALOG)}`, "the loan form");
      await click("Choose: venue", DIALOG);
      await searchPick("Search: venue", kunsthalle, DIALOG);
      await fillIn("Exhibition or occasion", "Journey retrospective", DIALOG);
      await click("Record", DIALOG);
      await waitFor(toastSays("Location recorded"), "the loan to save");
      await go(paths.paintings);
      await click("Add reproduction", main);
      await waitFor(`${DIALOG} && ${labelled("Label", DIALOG)}`, "the reproduction form");
      await fillIn("Label", "Museum poster", DIALOG);
      await pickOption("Reproduces", /./, DIALOG);
      await click("Add", DIALOG);
      await waitFor(toastSays("Object added"), "the reproduction to save");
      await go(paths.paintings);
      const original = await sectionText("Original");
      for (const part of [museum, kunsthalle, "Journey retrospective"])
        if (!original.includes(part)) throw new Error(`The original reads "${original.replace(/\s+/g, " ")}"`);
      const reproductions = await sectionText("Reproductions");
      if (!reproductions.includes("Museum poster") || reproductions.includes(museum)) throw new Error(`The reproductions read "${reproductions.replace(/\s+/g, " ")}"`);
    }],
    ["delete what the journey added", async () => {
      // A kept sample or reproduction holds its perfume or painting: they go first
      for (const [name, heading, toast] of [["perfumes", "Bottles and samples", "Deleted"], ["paintings", "Reproductions", "Object deleted"]]) {
        await go(paths[name]);
        await click("Actions", section(heading));
        await click("Delete", MENU);
        await waitFor(DIALOG, "the delete dialog");
        await click("Delete", DIALOG);
        await waitFor(toastSays(toast), `the ${heading.toLowerCase()} to go`);
      }
      for (const name of ["films", "perfumes", "paintings"]) await deleteRecord(name, paths[name]);
      await deleteBook(paths.book);
    }],
  ]);
}

// A fresh next dev compiles each route on its first request: compile them here,
// so the journeys' waits measure the app, not the compiler
for (const name of chosen.filter((n) => COLLECTIONS[n]))
  for (const path of [`/${name}`, `/${name}/new`, `/${name}/journey-warm-up`])
    await fetch(base + path, { signal: AbortSignal.timeout(180000) }).catch(() => {});

if (chosen.some((n) => ["collect", "books", "kinds"].includes(n)))
  for (const path of ["/collections", "/library/new", "/publishers/new", "/series", "/people", "/provenance", ...Object.keys(COLLECTIONS).map((n) => `/${n}/new`)])
    await fetch(base + path, { signal: AbortSignal.timeout(180000) }).catch(() => {});
if (chosen.includes("reading"))
  await fetch(`${base}/library/journey-reading`, { signal: AbortSignal.timeout(180000) }).catch(() => {});
if (chosen.includes("import"))
  for (const path of ["/reading/import", "/library/new", "/reading/journal"])
    await fetch(base + path, { signal: AbortSignal.timeout(180000) }).catch(() => {});

/**
 * The ebooks journey (SLN-683), on the preview's reader seed (--seed-reader):
 * one path between a book, its eBook and the reader. Every reader entry is a
 * document link, and the reader's Back lands where its own link says.
 */
async function ebooksJourney() {
  const book = "/library/against-nature-by-joris-karl-huysmans";
  const ebook = "/ebooks/00000000-0000-4000-a000-000000000001";
  const BACK = "document.querySelector('a[aria-label=Back]')";
  const inReader = () => waitFor(`location.pathname.startsWith('/reader/') && ${BACK} && document.querySelector('foliate-view')`, "the reader", 40000);
  const enter = async (selector, what) => {
    await waitFor(selector, what);
    await evaluate(`${selector}.click(), true`);
    await inReader();
    await sleep(1500);
  };
  /** Back goes where its link says, and that is `path` */
  const back = async (path) => {
    const said = await evaluate(`new URL(${BACK}.href).pathname`);
    if (said !== path) throw new Error(`Back says ${said}, not ${path}`);
    await evaluate(`${BACK}.click(), true`);
    await waitFor(`location.pathname === ${JSON.stringify(path)} && document.readyState === 'complete'`, `Back to land on ${path}`);
    await sleep(500);
  };
  const turn = async () => {
    for (let i = 0; i < 3; i++) {
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
      await sleep(700);
    }
    await sleep(2500);
  };
  return run("ebooks", [
    ["book page → reader → Back", async () => {
      await go(book);
      // One way in: Read comes first and nothing beside it says "Start reading"
      await waitFor(`document.querySelector('[data-catalogue-read]')?.parentElement.firstElementChild === document.querySelector('[data-catalogue-read]') && ![...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Start reading')`, "Read first, with no Start reading beside it");
      await enter("document.querySelector('main a[data-reader-entry]')", "the book page's Read");
      await turn();
      await back(book);
    }],
    ["/ebooks → its page → reader → Back", async () => {
      await go("/ebooks");
      await evaluate(`document.querySelector('main a[href="${ebook}"]').click(), true`);
      await waitFor(`location.pathname === ${JSON.stringify(ebook)} && document.readyState === 'complete' && document.querySelector('h1')?.textContent === 'Against Nature'`, "the eBook page, titled after its book");
      await enter("document.querySelector('main a[href^=\"/reader/\"]')", "the eBook page's Read");
      await back(ebook);
    }],
    ["Continue reading → reader → Back", async () => {
      await go("/ebooks");
      await enter("[...document.querySelectorAll('main section a[data-reader-entry]')].find((a) => a.textContent.includes('Against Nature'))", "Against Nature in Continue reading, by its book's title");
      await back("/ebooks");
    }],
    ["/reading → Open eBook → Back", async () => {
      await go(book);
      await enter("document.querySelector('main a[data-reader-entry]')", "the book page's Read");
      const track = "[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Track this book')";
      if (await evaluate(`!!${track}`)) {
        await evaluate(`${track}.click(), true`);
        await waitFor(toastSays("Now tracking this book"), "tracking to start");
      }
      await back(book);
      await go("/reading");
      await enter("document.querySelector('main a[data-hub-open-ebook]')", "Open eBook on the hub");
      await back("/reading");
    }],
  ]);
}

// Opt-in. The four sample series were added by --seed-shows. Exercise the
// actual controls in a fresh profile without changing anybody's real log.
async function showsJourney() {
  const open = async (path) => {
    await go(path);
    await waitFor(`document.querySelector('nav[aria-label="Shows"]') && !document.querySelector('[aria-label="Loading shows"]')`, "Shows to load");
  };
  const target = "/shows/tmdb-81358";
  const fixture = 'fetch("/api/shows/library").then(r=>r.json()).then(d=>d.shows.find(s=>s.id===81358))';
  return run("shows", [
    ["find Mr Inbetween", async () => {
      await open("/shows?view=library");
      const s = await evaluate(fixture);
      if (s?.title !== "Mr Inbetween" || s.archived || s.log.events.length) throw new Error("Start a clean preview with --seed-shows");
      await type("document.querySelector('main input[type=search]')", "Scott Ryan");
      await waitFor(`document.querySelector('main a[href="${target}"]')`, "a title by its actor");
      await click("Mr Inbetween", "document.querySelector('main')");
      await waitFor(`location.pathname === "${target}" && document.querySelector('button[aria-label^="Mark Mr Inbetween S"]')`, "the next episode");
    }],
    ["watch and undo", async () => {
      await click("Mark episode watched", "document.querySelector('main')");
      await waitFor(`document.querySelector('[data-sonner-toast] button') && document.querySelector("main").innerText.includes("1 of ")`, "the first episode to be watched");
      await click("Undo", "document.querySelector('[data-sonner-toast]')");
      await waitFor('document.querySelector("main").innerText.includes("0 of ")', "Undo to restore the queue");
      const s = await evaluate(fixture);
      if (s.log.events.length) throw new Error("Undo did not persist");
    }],
    ["finish from search and undo", async () => {
      await open("/shows?q=Mr%20Inbetween");
      const result = 'button[aria-label="Mark Mr Inbetween as watched"]';
      await waitFor(`document.querySelector('main ${result}')`, "the quick watch action");
      await click("Mark Mr Inbetween as watched", "document.querySelector('main')");
      await waitFor(`document.querySelector('[data-sonner-toast]')?.innerText.includes("Completed")`, "the completed series");
      const done = await evaluate(fixture);
      if (!done.aired || done.count !== done.aired || done.statusLabel !== "finished") throw new Error("Aired episodes were not completed");
      await click("Undo", "document.querySelector('[data-sonner-toast]')");
      await waitFor(`document.querySelector('main ${result}')`, "the restored result");
      const restored = await evaluate(fixture);
      if (restored.log.events.length || restored.statusLabel !== "planned") throw new Error("Quick watch did not restore the watchlist");
    }],
    ["watchlist after reload", async () => {
      await open("/shows?view=watchlist");
      for (const id of [81358, 46511, 60574, 90812])
        await waitFor(`document.querySelector('main a[href="/shows/tmdb-${id}"]')`, "a sample on the watchlist");
    }],
  ]);
}

const OTHERS = { shows: showsJourney, collect: collectJourney, books: booksJourney, kinds: kindsJourney, reading: readingJourney, import: importJourney, ebooks: ebooksJourney };
let failed = 0;
for (const name of chosen) {
  if (OTHERS[name]) {
    if (!(await OTHERS[name]())) failed++;
    continue;
  }
  if (!COLLECTIONS[name]) {
    console.log(`FAIL  ${name}: not a journey (${JOURNEYS.join(", ")})`);
    failed++;
    continue;
  }
  if (!(await journey(name))) failed++;
}
ws.close();
chrome.kill();
console.log(failed ? `\n${failed} of ${chosen.length} journeys failed` : `\nAll ${chosen.length} journeys passed`);
process.exit(failed ? 1 : 0);
