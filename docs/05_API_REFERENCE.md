# API Reference

All REST API routes live under `src/app/api/`. These endpoints serve two consumers:
1. Client-side components that need to call external services (search, geocode, S3)
2. The Python TUI application (`scripts/tui/`)

The app's own pages use server actions (see [06_SERVER_ACTIONS.md](06_SERVER_ACTIONS.md)). The write routes below (orders, copies, works, editions, collections) call the same server actions, so a change through the API is the same as a change in the app: status history, activity log and catalogue status included.

### Write access

The write routes for works, editions, orders, copies and collections (the routes that use `src/lib/api/rest.ts`) need the header `Authorization: Bearer <DURTAL_API_TOKEN>`. The token lives in `.env.local`. When `DURTAL_API_TOKEN` is not set, these writes return `503`, so a missing setting never leaves them open. A wrong or missing token returns `401`.

Every `/api/readings` route checks the same token, its GET included (see Readings). An Authelia rule lets these paths through without a session for the phone (docs/11, Phone shortcuts), so the token is their only lock.

The interchange import checks the same token. The media, S3, comments, export and venues routes do not check this token. The app's own pages call them. The admin media jobs check `x-admin-token` instead (see Media).

Errors: invalid input returns `400` with `{ "error": "Invalid input", "issues": [...] }`. Write bodies refuse unknown fields.

### Same-origin check

Every `/api/*` route refuses a call that a web page on another origin makes through the browser. `src/proxy.ts` runs the check before the route, and it answers `403` with `{ "error": "Refused: the request comes from another site" }`. The app's own pages pass. So does opening a URL directly in the address bar.

The browser says where a call comes from. The check reads `Sec-Fetch-Site` (`same-origin` and `none` pass) and, when an older browser does not send it, compares `Origin` with `Host`. A call with neither header does not come from a web page (curl, the TUI, a script) and passes. This check does not replace the write token. It does not stop another device on the network either: binding the dev server to `127.0.0.1` does that.

### Host check

A page can point its own name at the Mac (DNS rebinding). The browser then treats the app as that page's own origin, and the same-origin check lets its calls through. So before the same-origin check, `src/proxy.ts` refuses every page and API request whose `Host` is not one of the app's names, with `421` and a plain-text reason (`src/lib/api/allowed-hosts.ts`). The app's names are `localhost` and names under `.localhost`, any IP address, names under `.local` (the Mac's own network name), Tailscale names under `.ts.net` (Tailscale assigns them and their addresses), one-word names such as a Tailscale short name (a page can only own a name with a dot), and the names in `DURTAL_ALLOWED_HOSTS` (docs/13). `X-Forwarded-Host` is never read: a page on a rebound name can set it. A request with no `Host` header does not come from a browser and passes.

---

## Health

### `GET /api/health`

Health check endpoint used by Docker healthcheck and monitoring.

**Response** `200`:
```json
{
  "status": "ok",
  "service": "durtal",
  "timestamp": "2024-01-15T10:30:00.000Z"
}
```

---

## Stats

### `GET /api/stats`

Library statistics for dashboard and TUI. Since SLN-458 it also carries `reading` (`readingApiStats`, `src/lib/reading/api-stats.ts`): the open readings, the year's numbers and the year's goals. The year is the current reading day's year in `appTimeZone()`. `pagesThisYear` sums `countedPagesSql` over the year's days, then rounds; `hoursThisYear` sums ended sessions' durations (never the running timer), one decimal; percents are numbers (`float8`). `goals` has one entry per goal of the year (`reading_goals`, progress as `getGoalProgress` counts it), and is empty without one. Computed per request.

**Response** `200`:
```json
{
  "works": 1234,
  "editions": 1567,
  "instances": 2045,
  "authors": 892,
  "recentWorks": [
    {
      "id": "uuid",
      "title": "Don Quixote",
      "originalYear": 1605,
      "catalogueStatus": "accessioned",
      "rating": 5,
      "createdAt": "2024-01-15T10:30:00.000Z",
      "editions": [...],
      "workAuthors": [...]
    }
  ],
  "reading": {
    "year": 2026,
    "open": [{ "title": "The Recognitions", "status": "reading", "percent": 44.5 }],
    "finishedThisYear": 12,
    "pagesThisYear": 3456,
    "hoursThisYear": 85.5,
    "goals": [{ "metric": "books", "target": 30, "progress": 12 }]
  }
}
```

`recentWorks` returns the 8 most recently added works with their editions, authors, and media.

---

## Search

### `GET /api/search`

Search external book databases for metadata. Queries Google Books and Open Library in parallel.

**Query parameters**:

| Param | Type | Required | Description |
|---|---|---|---|
| `q` | string | one of `q` or `isbn` | Free-text search query |
| `isbn` | string | one of `q` or `isbn` | ISBN-10 or ISBN-13 |
| `source` | string | no | `google`, `openlibrary`, or omit for both |

**Response** `200`:
```json
[
  {
    "source": "google",
    "sourceId": "abc123",
    "title": "Don Quixote",
    "subtitle": "A Novel",
    "authors": ["Miguel de Cervantes"],
    "publisher": "Penguin Classics",
    "publishedDate": "2003-02-25",
    "publicationYear": 2003,
    "description": "...",
    "isbn13": "9780142437230",
    "isbn10": "0142437239",
    "pageCount": 1023,
    "categories": ["Fiction"],
    "coverUrl": "https://books.google.com/...",
    "language": "en"
  }
]
```

**Error** `400`: Missing both `q` and `isbn` parameters.

---

## Works

### `GET /api/works`

List works with pagination, search and the library's filters. The library page and this route read them with the same parsers: reading, holding and status with `parseReadingFilters` (`src/lib/reading/filter-params.ts`, SLN-449), every other filter with `parseBookFilters` (`src/lib/library/filter-params.ts`, SLN-405).

**Query parameters**:

| Param | Type | Default | Description |
|---|---|---|---|
| `q` | string | — | Search term (title, author, ISBN) |
| `reading` | list | — | `unread`, `reading`, `paused`, `read`, `abandoned`, and `queued` (in Up Next, SLN-452; a queued book can be read or unread): any of them |
| `holding` | string | — | `owned` (a copy not deaccessioned), `not_owned`, or `lent_out` (a copy out on loan); more than one is no filter |
| `readFrom`, `readTo` | year | — | A finished reading in these years, at any precision; reversed years are swapped |
| `reread` | `true` | — | Two finished readings or more |
| `status` | list | — | The catalogue status: `tracked`, `shortlisted`, `wanted`, `on_order`, `accessioned`, `deaccessioned` |
| `mark` | list | — | `rare`, `poison`, `favourite`: any of them |
| `priority` | list | — | `urgent`, `high`, `medium`, `low` |
| `rating` | number | — | Rated at least this: a half step from 0.5 to 5 |
| `publisher` | list of ids | — | An edition or a wanted edition from these houses or the houses below them |
| `location`, `format`, `copy` | lists | — | A held copy (not deaccessioned) in these places (ids), in these formats (`hardcover`, `paperback`, `ebook`, `audiobook`, `pdf`, `epub`, `other`), with these details (`signed`, `first`); one copy must match all three |
| `lang`, `origLang` | lists of language codes | — | An edition in these languages; the work's original language |
| `authorCountry` | list of ISO alpha-2 codes | — | A writer (author or co-author) from these countries |
| `yearFrom`, `yearTo` | year | — | The work's original year; reversed years are swapped |
| `series` | string | — | `in` (in a series) or `none` (standalone); both is no filter |
| `subject`, `category`, `theme`, `movement`, `artType`, `artMovement`, `keyword`, `attribute` | lists of ids | — | Taxonomy items; a broader category, theme or movement matches its narrower items |
| `color` | list | — | The colour of the cover the card shows: `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`, `brown`, `beige`, `white`, `grey`, `black` |
| `poster` | string | — | `has` or `missing`: an active poster |
| `ebook` | string | — | `yes` or `no`: a native-readable eBook linked through an active copy; both is no filter |
| `sort` | string | `recent` | One of: `recent`, `title`, `year`, `rating` (the book's rating, unrated last), `lastRead` (never-read books last), `queue` (Up Next order, SLN-452: books not queued last, ties on the id) |
| `limit` | number | `50` | Results per page (at most 200) |
| `offset` | number | `0` | Pagination offset |

"Unread books I own": `GET /api/works?reading=unread&holding=owned&sort=lastRead`. Up Next in its order: `GET /api/works?reading=queued&sort=queue`. `total` counts the works the filters keep.

**Response** `400`: any unknown value of a filter or of `sort` (`status=owned`, `sort=pages`, `color=teal`) answers `{ "error": "Invalid input", "issues": [...] }` with the zod issues; each issue's `path` starts with the parameter.

**Response** `200`:
```json
{
  "works": [
    {
      "id": "uuid",
      "title": "Don Quixote",
      "originalLanguage": "es",
      "originalYear": 1605,
      "catalogueStatus": "accessioned",
      "rating": 5,
      "editions": [...],
      "workAuthors": [{ "author": { "name": "Miguel de Cervantes" }, "role": "author" }],
      "reading": { "state": "reading", "timesRead": 1, "lastFinishedOn": "2019-01-01", "lastFinishedPrecision": "year", "percent": 44.17 }
    }
  ],
  "total": 1234
}
```

`reading.state` is `unread`, `reading`, `paused`, `read` or `abandoned`; `timesRead` counts finished readings; `percent` is the open reading's share, a number, or null.

Each work also carries `ebooks`, an array of `{ id, title, formats, readable,
readerPath }`. `formats` lists eligible native reader formats; unavailable linked
eBooks retain their id/title with `formats: []`, `readable: false` and
`readerPath: null`. Only linked eBooks on active copies belong to the work.
No file storage keys, source paths, delivery URLs or reading anchors are exposed.

### `GET /api/works/[id]`

Fetch a single work with all relations loaded.

**Response** `200`: Full `WorkWithRelations` object including editions, instances, authors, subjects, media, contributors, genres, and tags.

The same allowlisted `ebooks` array as the list route is included.

**Response** `404`:
```json
{ "error": "Work not found" }
```

### `PATCH /api/works/[id]`

Change a work's title, original language/year, catalogue status or rating (as the Edit dialog does, with the activity log) and add recommenders. Needs the token.

**Body** (all optional):

| Field | Type | Description |
|---|---|---|
| `title` | string | New title |
| `originalLanguage` | string | Lowercase two- or three-letter language code for the original work; does not change edition languages |
| `originalYear` | integer or null | Original publication year, −3000 to 2100; `null` clears an unknown year |
| `catalogueStatus` | string | `tracked`, `shortlisted`, `wanted`, `on_order`, `accessioned`, `deaccessioned` |
| `addRecommenderIds` | uuid[] | Recommenders to add. Existing recommenders stay. |
| `rating` | number or null | 0.5 to 5 in half steps; `null` clears the rating |

**Response** `200`: `{ "id", "title", "slug", "originalLanguage", "originalYear", "catalogueStatus", "rating", "recommenderIds", "recommendersAdded" }`. A new title gives the work a new slug. An unknown recommender id returns `404` (`"Recommender not found"`), and nothing in the request is written.

### `POST /api/works/refresh-slugs`

Gives every work whose slug no longer fits its title and primary author the slug it should have. Needs the token. Safe to run again: fitting slugs stay as they are.

**Query parameters**: `dryRun=1` lists the changes and writes nothing. `id=<work id>` checks one work.

**Response** `200`: `{ "dryRun", "checked", "changed", "changes": [{ "id", "title", "from", "to" }] }`

---

## Editions

### `PATCH /api/editions/[id]`

Rename an edition or correct its publication year, as the Edit Edition dialog does (activity log included). Other fields stay as they are. Needs the token.

**Body** (all optional): `{ "title": "string", "subtitle": "string or null", "publicationYear": "integer or null" }`. The year must be between −3000 and 2100; `null` clears it.

**Response** `200`: `{ "id", "title", "subtitle", "workId", "publicationYear" }`. `404` when the edition does not exist.

### `POST /api/editions/[id]/cover`

A new own cover for the edition, as the Edition cover dialog sends it (SLN-638). Same-origin, like the media uploads. Either a multipart `file` (JPEG, PNG, WebP or GIF, at most 50 MB) or JSON `{ "imageUrl": "https://..." }`, fetched as `/api/media/from-url` does. The image is stored as a new cover and thumbnail under the edition's folder; the edition then points at them in one guarded write. An address is kept as the edition's `coverSourceUrl`; a file clears it. The cover it replaces stays stored.

**Response** `200`: `{ "ok": true }`. **Error** `400`: bad id, no file, too large, type not allowed, empty file, or a body other than `{ imageUrl }`. `404`: the edition does not exist. `409`: the edition changed while the image was stored (nothing is written). `422`: the image could not be read or fetched, or a file is not a JPEG, PNG, WebP or GIF by its bytes (an SVG named `.png`, say).

Both cover request forms also accept an optional 64-character hexadecimal `revision`, obtained from the cover-choice action. A stale revision is refused before staging; the transaction also guards against changes made during staging. Cross-origin browser requests are refused.

### `POST /api/editions/form`

Same-origin multipart save used by Add/Edit edition when a draft local image is selected. Fields: `values` (JSON using the existing edition create/update schema), `file` (JPEG/PNG/WebP/GIF, up to 50 MB), optional `id` (existing edition UUID). Image bytes are verified and staged immutably; metadata, links, image references and cover history commit together. A rejected transaction retains the old edition and its image bytes. `200` returns the edition; invalid input is `400`/`422`, stale writes `409`, cross-origin requests `403`. This endpoint does not apply migrations.

---

## Orders

### `GET /api/orders`

With `?workId=<uuid>`: every order of that work. Without it: every active order (not delivered, cancelled or returned), with work, venue and destination.

**Response** `200`: `{ "orders": [...] }`

### `GET /api/orders/[id]`

One order with its work, edition, venue, places and status history.

### `POST /api/orders`

Create an order, as the New order dialog does: the initial status history entry is written and the work's catalogue status follows (usually `on_order`). Needs the token.

**Body**: the fields of `createOrderSchema` (`src/lib/validations/orders.ts`). Required: `workId`, `acquisitionMethod`, `orderDate`. Money fields are strings (`"12.50"`).

```json
{
  "workId": "uuid",
  "venueId": "uuid",
  "acquisitionMethod": "online_order",
  "status": "confirmed",
  "orderDate": "2026-10-03",
  "price": "12.50",
  "shippingCost": "0.00",
  "totalCost": "12.50",
  "currency": "EUR",
  "estimatedDeliveryDate": "2026-10-09"
}
```

**Response** `201`: the order. `404` when the work does not exist.

**Response** `409` when the work already has an active order, so the same order entered twice is refused. Add `?allowDuplicate=1` to order a second copy on purpose.

### `PATCH /api/orders/[id]`

Change order details: price, dates, carrier, tracking, notes and the other `createOrderSchema` fields. `status` is refused here; use the status route. Needs the token.

### `POST /api/orders/[id]/status`

Move an order to a new status, as the order page does: the transition is checked, the history is recorded, `shippedDate` / `actualDeliveryDate` are set when empty, and the work's catalogue status follows (`accessioned` on arrival). A book order that reaches `delivered`, `purchased` or `received` brings in its copy, as `docs/02_DATA_MODEL.md` (`orders`) describes; `returned` deaccessions that copy. When the copy cannot be placed (no edition, several editions, or no place), the answer is `422` with what to set. Needs the token.

**Body**: `{ "status": "delivered", "notes": "optional" }`

**Response** `409` for a transition that is not allowed, with the allowed statuses:
```json
{ "error": "Cannot move from \"delivered\" to \"shipped\"", "allowed": ["returned"] }
```

---

## Copies

### `POST /api/instances`

Add a copy of an edition at a location, as the Add Copy dialog does. The work's catalogue status does not change here; an arrival moves its order with the status route. Needs the token.

**Body**: the fields of `createInstanceSchema` (`src/lib/validations/instances.ts`). Required: `editionId`, `locationId`.

```json
{
  "editionId": "uuid",
  "locationId": "uuid",
  "format": "paperback",
  "condition": "mint",
  "status": "available"
}
```

**Response** `201`: the copy. `404` when the edition or the location does not exist.

---

## Collections

A collection holds editions, not works, in its own order. The routes call the collection server actions (`src/lib/actions/collections.ts`), so the activity log records each book that joins or leaves. Posters and backgrounds go through `POST /api/media/upload` with `entityType: "collection"`. Body schemas: `src/lib/validations/collections-api.ts`.

### `GET /api/collections`

**Response** `200`: `{ "collections": [{ "id", "name", "description", "icon", "editionCount" }] }`

### `GET /api/collections/[id]`

One collection with its active artwork and its editions in order, each with its work and authors. `404` when it does not exist.

### `POST /api/collections`

Create a collection, as the New Collection dialog does. Needs the token.

**Body**: `name` is required. `icon` is a Lucide icon name (PascalCase, for example `Film`). `editionIds` join in the order given. The same `requestId` sent twice creates one collection.

```json
{
  "name": "Before the Film",
  "description": "string or null",
  "icon": "Film",
  "editionIds": ["uuid", "uuid"],
  "requestId": "uuid"
}
```

**Response** `201`: the collection. `404` with `{ "error": "Editions not found", "missing": [...] }` when an edition ID is unknown; nothing is created.

### `PATCH /api/collections/[id]`

Change `name`, `description` or `icon` (`null` clears the icon). Fields left out stay as they are. Needs the token.

**Response** `200`: the collection. `404` when it does not exist.

### `POST /api/collections/[id]/editions`

Add editions at the end of the collection, in the order given. An edition already in it keeps its place. Needs the token.

**Body**: `{ "editionIds": ["uuid", ...] }` (1 to 1000)

**Response** `200`: `{ "added": 2 }`. `404` with `missing` when an edition ID is unknown; nothing is added.

### `DELETE /api/collections/[id]/editions`

Take editions out of the collection. Needs the token.

**Body**: `{ "editionIds": ["uuid", ...] }`

**Response** `200`: `{ "removed": 1 }`

---

## Authors

### `GET /api/authors`

List authors with pagination and search.

**Query parameters**:

| Param | Type | Default | Description |
|---|---|---|---|
| `q` | string | — | Search by name |
| `limit` | number | `100` | Results per page |
| `offset` | number | `0` | Pagination offset |

**Response** `200`:
```json
{
  "authors": [
    {
      "id": "uuid",
      "name": "Gabriel Garcia Marquez",
      "sortName": "Garcia Marquez, Gabriel",
      "nationality": "Colombian",
      "birthYear": 1927,
      "deathYear": 2014,
      "workAuthors": [...]
    }
  ],
  "total": 892
}
```

### `GET /api/authors/[id]`

Fetch a single author with works and edition contributions.

**Response** `200`: Full `AuthorWithRelations` object.

**Response** `404`:
```json
{ "error": "Author not found" }
```

---

## Export

### `POST /api/export`

Download books, people, perfumes, films, paintings, or reading as a file. Used by the export menus of the book and author pages, the bulk toolbars, the reading journal and the commonplace book, and Settings → Data. No token.

**Body**:

| Field | Type | Description |
|---|---|---|
| `entity` | `"works"` \| `"authors"` \| `"perfumes"` \| `"films"` \| `"paintings"` \| `"readings"` \| `"reading-sessions"` \| `"reading-notes"` \| `"goodreads"` | Books, people (every person, with a `roles` column: their credit labels across the collections, books first), the records of a collection (one row each: makers, dates, classification, holdings, rating, favourite, notes), or reading (below) |
| `ids` | string[] | 1–500 ids to export. Not needed with `all`; the reading exports take `all` or `filters` |
| `all` | boolean | `true`: every record of the entity instead of `ids` |
| `filters` | string | `readings` and `reading-notes` only: the journal's or the commonplace book's URL query (at most 2,000 characters), parsed by the page's own parser (`parseJournalQuery`, `parseNotesQuery`); the file holds every record the filters keep, in the page's order, not cut at 500 |
| `format` | `"csv"` \| `"tsv"` \| `"parquet"` \| `"md"` \| `"json"` | File format. Every native entity except `goodreads` takes `csv`, `tsv`, `parquet` and `json`; `reading-notes` also takes `md`; `goodreads` takes `csv` only |

**Response** `200`: the file, with `Content-Disposition: attachment; filename="durtal-{kind}[-all]-{date}.{ext}"` (SLN-894): `{kind}` is `books`, `people`, `perfumes`, `films`, `paintings`, `readings`, `reading-sessions`, `reading-notes` or `goodreads`, and `-all` marks a file of every record (`all`, not `filters`). A single record's file takes a slug of its name instead (`durtal-a-rebours-…`), or the singular kind and first eight characters of the record id (such as `book-{id prefix}`) when the name slugs to nothing (`Война и мир`). CSV and TSV are sent with `charset=utf-8`. Books are in title order, people by sort name (else name). With `all: true`, every supported export writes a file even when the catalogue is empty: CSV/TSV contain their explicit header, JSON is `[]`, and Parquet carries its complete schema with zero rows. Empty notes Markdown contains its heading and one sentence: "No quotes or notes to export from Durtal on {date}." Goodreads remains CSV only, with its own header and no BOM.

**Response** `400`: malformed JSON, a body other than an object, or a bad entity, format, id list or `filters`. `404`: no selected catalogue record matched ("No matching records were found."). Whole-entity requests with `all: true`, and empty filtered reading/note requests, return `200` in every supported format. `500`: `{ "error": "Export failed." }`.

The People export's `works_count` counts distinct books, not credit rows: two roles on one book count once, and non-book roles remain visible without increasing that count. People without book credits are included with a count of zero.

**JSON and Parquet, native schema version 2** (SLN-1082): each of the eight
entities has a fixed ordered definition in `src/lib/export/schema.ts`; no type
is inferred from values, row order or an empty file. JSON stays an array. Both
formats return `X-Durtal-Export-Schema: {entity}/{version}` (version 3 for readings, sessions and notes; version 2 for catalogue entities); Parquet also records
`durtal.entity` and `durtal.schema_version` in file metadata. A whole-entity native
export with no records returns JSON `[]` or a schema-only Parquet file. Unknown
selected IDs still return `404`; empty whole-entity CSV/TSV files include their explicit headers.

Text and identifiers (including ISBNs and numeric-looking IDs) remain UTF8.
Counts/pages/durations are INT64, civil date components INT32, measurements,
ratings and percentages DOUBLE, and flags BOOLEAN. Missing nullable values are
`null`; legitimate empty text is preserved. Invalid, undeclared, nonfinite or
unsafe values fail rather than silently changing type.

Native relationship values are typed lists, including authors, roles, credit
names and classification names. Books have typed `acquisition_targets` and
`edition_publishers` list/struct trees, including publisher lists. An empty list
is different from an absent list. A semicolon inside a name stays inside one
item. CSV/TSV still use the existing semicolon strings or nested JSON cells.
Only the declared target fields are exported; storage keys, reader locators and
delivery URLs are excluded.

Native `released` (films/perfumes), `painted`, people `birth_date`/`death_date`,
and reading `started_on`/`finished_on` use a CatalogueDate struct:
`precision`, optional `start`/`end` with civil `year`/`month`/`day`, `approximate`,
and `label`. Partial dates retain null components; a stored January 1 with year
precision is not presented as an exact day. BCE civil years, ranges and unknown
dates are retained. People also expose the stored `birth_year_gregorian` and
`death_year_gregorian` and raw `birth_year_is_approximate` /
`death_year_is_approximate` flags separately. Legacy people components that do
not form a valid CatalogueDate (for example a day without a month) remain intact
in their scalar columns; their structured birth/death date is null, without
inventing missing components or failing the whole export. Film `runtime_seconds` is an additional native
integer; legacy `runtime` retains its formatted text. Native perfume
`concentrations` contains raw `concentration`/`concentration_label` structs.

Session `day` is DATE32. Session `started_at`/`ended_at`, note `created_at` and
target `createdAt` are exact signed microseconds from SQL, encoded as
TIMESTAMP_MICROS in Parquet and UTC ISO strings with six fractional digits in
JSON. They never pass through JavaScript Date or a floating-point epoch.
`time_zone` remains separate; an original input offset not stored in the database
is not reconstructed. Existing text timestamp cells are unchanged.

Parquet uses standard data pages V1 and one page per bounded 2,048-row group.
Numeric/date/timestamp statistics and indexes remain enabled; UTF8 statistics
and column indexes are explicitly omitted because the pinned writer's string
ordering differs from UTF8 byte ordering. Only the writer instance's footer
receives logical date annotations, after physical signed values and statistics
have been encoded. No installed package or module-global converter is modified.

Book `ebook_formats` remains the unique eligible reader-format union in reader
preference order: `EPUB; PDF` in CSV/TSV, `["EPUB", "PDF"]` in native formats.
A book with none has an empty text cell or native `[]`. Goodreads retains its
separate CSV contract.

**Every CSV and TSV** (`src/lib/utils/export.ts`): a text cell that begins with `=`, `+`, `-`, `@`, a tab or a carriage return is written with a leading `'`, so a spreadsheet never runs it; numbers are never changed. For recognized Durtal reading files, the importer strips that `'` again (`src/lib/reading/import/csv.ts`). Goodreads and StoryGraph cells retain authored apostrophes. Legacy v2 Durtal files have no marker that distinguishes an authored apostrophe before a formula character from this escape. Version 3 reading/session/note exports double authored leading apostrophes before applying the spreadsheet guard; the importer reverses that extra escape only when `export_version=3`. A CSV value with a comma, a double quote, a newline or a carriage return is quoted. TSV quotes a value containing a tab, double quote, CR or LF and doubles embedded quotes; these characters and paragraphs remain intact. CSV and TSV start with a UTF-8 byte order mark, so Excel opens accents correctly. A boolean is written yes or no, nested data as JSON text, a missing value as nothing. The Goodreads file is the exception: it is for Goodreads and StoryGraph to import, so its cells go as stored, with no guard and no byte order mark (`toCSV(..., { forImport: true })`).

**The reading exports** (SLN-458, `src/lib/export/reading.ts`) are whole files with fixed columns, written even with no rows: CSV and TSV answer `200` with their header, Parquet with its schema, and JSON with `[]`; Markdown retains the commonplace book heading and export summary. Files use `durtal-readings[-all]-{date}`, `durtal-reading-sessions[-all]-{date}`, `durtal-reading-notes[-all]-{date}` and `durtal-goodreads-all-{date}`. `-all` marks a whole-kind export requested with `all: true` and no `filters`; a filtered export omits it. Pages come only from `countedPagesSql`, summed per reading or session, then rounded; the running timer is not exported and counts no minutes; ratings and percents are numbers (`4`, `4.5`, `44.5`).

| Entity | Formats | Content |
|---|---|---|
| `readings` | CSV, TSV, Parquet, JSON | Exactly the Durtal reading CSV: `DURTAL_READING_COLUMNS` (`src/lib/reading/import/durtal-format.ts`) in its order, then read-only display columns: `edition_title`, `edition_language`, `translators`, `copy_location`, `session_count`, `minutes_read`, `pages_read`, followed by the version 3 restore fields listed below. `rating` is the read's own rating, `review_html` the stored HTML, `authors` the names joined with `; `. `source_key` is the stored key, else `durtal:<reading_id>`. Importing the reading CSV or TSV back writes nothing: every row is "Already in Durtal" (SLN-1090) |
| `reading-sessions` | CSV, TSV, Parquet, JSON | One row per session: `session_id`, `reading_id`, `work_title`, `day`, `started_at`, `ended_at`, `time_zone`, `duration_seconds`, start and end page, percent and minutes, `end_chapter`, `pages_counted`, `edition_title`, `format`, `source` |
| `reading-notes` | CSV, TSV, Parquet, JSON, Markdown | One row per quote or note: `note_id`, `work_id`, `title`, `authors`, `kind`, `body`, `thought` (plain text), `page`, `end_page` and `page_roman` (a passage over a page turn, front matter in roman numerals; SLN-480), `chapter`, `percent`, `favourite`, `reading_id`, `edition_id`, `edition_label` (the edition's short label, `editionShortLabel`: "Penguin Classics, 2003, tr. Edith Grossman"), `edition_title`, `translators`, `source`, `created_at`. Markdown is the commonplace book (`commonplaceMarkdown`, `src/lib/export/commonplace.ts`): one heading per book with its author, the passages in page order cited as the pages cite them (`noteWhereText`: "pp. 212–213 · Gallimard, 1928 · ch. 7"), his thought under each, favourites marked ★ |
| `goodreads` | CSV | Goodreads' own export header (`GOODREADS_EXPORT_HEADER`), one row per book with a reading or in Up Next (`goodreadsRow`, `src/lib/export/goodreads.ts`); StoryGraph imports the same file. The shelf follows `readingStateSql`: `currently-reading` (plus `paused` in Bookshelves), `read`, `did-not-finish`, or `to-read` for an unread book in Up Next. My Rating is the book's rating rounded up to whole stars, 0 when unrated or never finished nor abandoned. Date Read is the last finish (or for did-not-finish the last stop) at day precision only, as `YYYY/MM/DD`; Read Count counts finished readings; Book Id comes from the latest reading's edition, any edition, a `goodreads` identifier, then the book's Goodreads link. Lossy by design; importing it back through the Goodreads importer writes nothing |

## Interchange

The Durtal interchange file (SLN-375): one JSON document that carries records of every collection whole, for a backup, a move to another Durtal, or a review by hand. The flat book exports above and the reading CSV retain their own formats.

The file is `{ "format": "durtal.interchange", "version": 3, "exportedAt", "records": [...], "shared": {...} }`. A record is one work: `{ "domain", "id", "title", "sections" }`. Its sections hold the stored rows, by table and column name:

| Section | What it holds |
|---|---|
| `identity` | The work, and the perfume, film or painting profile (film countries and languages) |
| `credits` | Book authors and edition contributors, shared credits, perfume houses and perfumers, film companies, art object credits |
| `realizations` | Editions and their publishers, formulations and their overrides, film versions and releases, art objects |
| `holdings` | Book copies, bottles and samples, film copies |
| `history` | Copy and work status history, art object location records |
| `taxonomy` | Every classification of the work and of its editions, formulations and objects; note pyramids |
| `sources`, `dates` | The work's identifiers and source observations, the sources and dates its rows cite |
| `retail` | Perfume retailer links and their dated offers |
| `curation` | Recommenders |
| `collections` | The collections that hold the work, or one of its editions, with their order |
| `relations` | Links that start from the work (adaptation, remake, flanker, inspiration) |

`shared` holds what records point at, once: people, organizations with their roles, aliases, publisher specialties and ISBN prefixes, venues, places, storage locations, collections, series and vocabularies, and the identifiers and sources of those people, organizations and venues. Not carried: images and their files, comments, activity, readings, orders and acquisition targets, e-books. Nor are the colours derived from a cover (`editions.cover_palette`, `editions.cover_color_bucket`, `media.color_bucket`, `DERIVED_COLUMNS` in `src/lib/interchange/columns.ts`): the cover-colour backfill recomputes them after an import.

A change to a carried table changes the format: `src/__tests__/interchange/format.test.ts` pins every column, and a change needs a new version with a reader for the old one. Version 2 (SLN-490) drops two link columns of the old e-book library from book copies; `src/lib/interchange/version-1.ts` reads a version 1 file when they are empty on every copy and refuses it otherwise. Version 3 (SLN-462) adds `works.original_title`; `src/lib/interchange/version-2.ts` reads a version 2 file, and a version 1 file after its own reader, with the original title empty.

### `POST /api/interchange/export`

Downloads the interchange file. No token. Reads only.

| Field | Type | Description |
|---|---|---|
| `domains` | (`"book"` \| `"perfume"` \| `"film"` \| `"painting"`)[] | These collections only. Every collection when absent |
| `ids` | string[] | These works only (at most 5000) |

**Response** `200`: the file, `durtal-interchange-{date}.json`. `404`: no record matched.

### `POST /api/interchange/import`

Imports an interchange file. Needs the write token.

| Field | Type | Description |
|---|---|---|
| `policy` | `"keep"` \| `"add"` \| `"fail"` | Required. What to do with a work that is here and differs from the file. `keep`: write nothing to it. `add`: add the rows it lacks (a bottle, a location record) and keep the rows it has. `fail`: report it as an error |
| `dryRun` | boolean | Default `true`: check everything, write nothing. Send `false` to write |
| `document` | object | The file |

Each record is one transaction: a record that fails writes nothing, and the others still import. A row that is here already is never changed, so curated edits here always win; running the same file again writes nothing. Records are matched by id. People, organizations, venues and the other shared rows are matched by id and added when missing; one the import adds brings its identifiers and sources, and one already here keeps what it has. Publisher links are relinked once at the end of the import, not after every publisher written. Vocabularies are matched by natural key (a country by its ISO code, a taxonomy family by slug, a taxonomy item by family and slug), so another Durtal's ids do not matter; a missing country, language, credit role or taxonomy family fails the records that need it. Records that link to each other are written in order; a cycle is written in one transaction. A dry run takes the same steps and rolls each transaction back.

**Response** `200`: `{ "dryRun", "policy", "counts", "records": [...] }`. Each record reports `outcome`: `created`, `unchanged`, `added`, `kept` (left as it is here) or `failed`; `written` (rows by table); `differences` (file rows that differ from the rows here, by table, key and columns); `absent` (rows a kept record lacks); `problems` (why it failed, row by row).

**Response** `400`: the body is not JSON, the policy is missing, or the file is of another format or version (`{ "error": "This file is interchange version 4; this Durtal reads versions 1 to 3" }`) or has shared rows this Durtal cannot read (`issues` names each). `413`: over 50 MB.

---

## Media

### `DELETE /api/media/[id]`

Delete a media record (`id` a UUID, else `400`), then its S3 objects (full image, thumbnail, uncropped image and color original). An object that another record still references is kept.

**Response** `200`:
```json
{ "success": true }
```

### `POST /api/media/apply-crops`

One-time move of crops saved as CSS framing into cropped files (task 0155b). The uncropped image stays at `uncropped_s3_key`. Rows already moved are skipped, so a second run changes nothing. Requires the `x-admin-token` header to match `ADMIN_TOKEN`. When `ADMIN_TOKEN` is not set, the route answers 503 (see [11_DEPLOYMENT.md](11_DEPLOYMENT.md), Admin Token).

**Query**: `dryRun=1` lists the rows and changes nothing. `id=<media id>` limits the run to one item.

**Response** `200`:
```json
{ "total": 169, "applied": 168, "unchanged": 1, "failed": [] }
```

### `POST /api/media/process`

Two-phase media upload endpoint.

#### Phase 1: Pre-sign

Get a pre-signed S3 URL for the client to upload the raw file to bronze storage. `entityId` must be a UUID of an existing owner (`400` for a malformed id, `404` for a missing owner) and `contentType` a JPEG, PNG, WebP or GIF; the key's extension comes from `contentType`, not from `filename`.

**Request body**:
```json
{
  "action": "presign",
  "entityType": "work",
  "entityId": "uuid",
  "filename": "cover.jpg",
  "contentType": "image/jpeg"
}
```

**Response** `200`:
```json
{
  "url": "https://s3.amazonaws.com/durtal/bronze/media/...",
  "bronzeKey": "bronze/media/work/uuid/fileid.jpg",
  "fileId": "generated-uuid"
}
```

#### Phase 2: Process

After the client uploads the raw file to S3, trigger server-side processing (resize, convert to WebP, create thumbnail, store in gold). `bronzeKey` must be the key phase 1 returned for this `entityType`, `entityId` and `fileId` (all UUIDs); any other key is refused with `400`, and nothing is read or written.

**Request body**:
```json
{
  "action": "process",
  "entityType": "work",
  "entityId": "uuid",
  "mediaType": "poster",
  "fileId": "uuid-from-presign",
  "bronzeKey": "bronze/media/work/uuid/fileid.jpg",
  "originalFilename": "cover.jpg",
  "mimeType": "image/jpeg"
}
```

**Response** `200`:
```json
{
  "media": {
    "id": "uuid",
    "type": "poster",
    "s3Key": "gold/media/work/uuid/poster/fileid.webp",
    "thumbnailS3Key": "gold/media/work/uuid/poster/fileid_thumb.webp",
    "width": 800,
    "height": 1200
  }
}
```

### `POST /api/media/logo-card`

An organization's logo card (SLN-441): one 1200×800 black card with the logo in one light ink. Multipart fields: `organizationId` (uuid), `options` (JSON: `invert`, `keepColours`, `emblemOnly`, `badge`, `size` of -1, 0 or 1), and either `file` (SVG, PNG, JPEG or WebP) or `mediaId` (a saved card, whose kept original runs again). With `preview=1` the answer is the card as `image/png` and nothing is stored; otherwise the card becomes the active logo and the answer is `{ "media" }`. `400` for a bad id, file, JSON or an image with no logo; `404` for an unknown organization or a card with no original.

### `POST /api/media/upload`

Multipart upload. The server processes the image and writes it to S3. This avoids CORS problems with pre-signed URLs.

**Form fields**:

| Field | Type | Required | Description |
|---|---|---|---|
| `file` | File | yes | JPEG, PNG, WebP or GIF. Maximum 50 MB |
| `entityType` | string | yes | `work`, `author`, `collection`, `organization`, `art_object` or `perfume_variant` |
| `entityId` | string | yes | ID of the owner |
| `mediaType` | string | yes | `poster`, `background` or `gallery` |
| `attribution` | JSON string | no | `altText`, `credit`, `license`, `licenseUrl`, `sourceUrl`, `sourceRecordId` |
| `processingParams` | JSON string | no | Author only. Monochrome settings |

A collection takes no `gallery` image. An organization, art object or perfume variant takes no `background` image.

**Response** `200`: `{ "media": { ...media record } }`.
**Error** `400`: Missing field, bad `mediaType`, owner does not take that image type, file too large, type not allowed, empty file, or invalid attribution. A broken multipart body returns `code: "INVALID_MULTIPART"` and a `requestId`. **Error** `404`: Owner not found.

### `POST /api/media/from-url`

Downloads an image from a URL and runs the same pipeline as `/api/media/upload`. The URL is stored as the image's `sourceUrl` unless `attribution` gives one.

**Request body**:
```json
{
  "entityType": "work",
  "entityId": "uuid",
  "mediaType": "poster",
  "imageUrl": "https://example.com/cover.jpg",
  "caption": "optional",
  "attribution": { "credit": "optional" },
  "processingParams": { "contrast": 1.0 }
}
```

`entityType` defaults to `work`. The legacy field `workId` is accepted in place of `entityId`. The download goes through `safeFetchImage` (`src/lib/net/safe-fetch.ts`): HTTPS to public hosts only, limited redirects, a timeout, 50 MB maximum and image types only.

**Response** `200`: `{ "media": { ...media record } }`.
**Error** `400`: Missing field, bad `mediaType`, owner does not take that image type, or a refused download (the message names the reason). **Error** `404`: Owner not found.

### `GET /api/media/preview-monochrome`

Returns a preview of an author image with new monochrome settings. It reads the stored original and writes nothing to S3.

**Query parameters**:

| Param | Type | Default | Description |
|---|---|---|---|
| `mediaId` | string | — | Required. A media record with an original |
| `contrast` | number | `1.0` | |
| `sharpness` | number | `1.0` | |
| `gamma` | number | `2.2` | |
| `brightness` | number | `1.0` | |

**Response** `200`: `image/webp` bytes, at most 800 x 1200, `Cache-Control: no-store`.
**Error** `400`: Missing `mediaId` or bad settings. **Error** `404`: No media record or no original.

### `POST /api/media/reprocess-author`

Re-processes one author image from its stored original with new monochrome settings. The original is never changed. A saved crop is applied again.

**Request body**:
```json
{ "mediaId": "uuid", "processingParams": { "grayscale": true, "contrast": 1.2, "sharpness": 1.0, "gamma": 2.2, "brightness": 1.0 } }
```

**Response** `200`: `{ "media": { ...updated media record } }`.
**Error** `400`: Missing `mediaId` or bad settings. **Error** `404`: No media record or no original. **Error** `409`: The image changed during the edit.

### `POST /api/media/reprocess`

Admin bulk job. Regenerates the thumbnail of every media record from its full-size image (800 x 1200, WebP quality 82). Requires `x-admin-token` when `ADMIN_TOKEN` is set.

**Response** `200`:
```json
{ "total": 120, "success": 118, "failed": 2, "errors": ["uuid: message"] }
```

`errors` holds at most 10 entries. **Error** `401`: Wrong admin token.

### `POST /api/media/backfill-palettes`

Admin bulk job (SLN-405, `backfillCoverColors` in `src/lib/color/backfill.ts`). Gives every stored palette its named colour, then reads a palette for posters and edition covers that have none, from their thumbnails: at most `limit` images per call (1 to 500, default 50), posters first, in id order. Call again with `after` set to the answer's `next` until `next` is null: each batch starts past the images the last one tried, so an image that cannot be read is passed, not retried. `dryRun=1` only counts. Requires `x-admin-token` when `ADMIN_TOKEN` is set. `scripts/maintenance/backfill-cover-colors.ts` runs the same job over every image at once.

**Response** `200`:
```json
{ "colored": 120, "posters": { "processed": 39, "failed": 1 }, "covers": { "processed": 10, "failed": 0 }, "remaining": { "posters": 1, "covers": 1840 }, "errors": ["uuid: message"], "next": "cover:uuid" }
```

**Error** `401`: Wrong admin token.

---

## Comments

Comments attach to a work or an author. Adding a comment also records an activity event.

### `GET /api/comments`

**Query parameters**: `entityType` (`work` or `author`) and `entityId` (a UUID). Both are required.

**Response** `200`: Array of comments with their `attachments`, newest first.
**Error** `400`: Missing or invalid parameter.

### `POST /api/comments`

**Request body**:
```json
{ "entityType": "work", "entityId": "uuid", "contentHtml": "<p>Text</p>", "contentJson": {} }
```

`contentHtml` is 1 to 50,000 characters. The server sanitizes it. `contentJson` is optional.

**Response** `201`: The comment, plus `eventId` of the activity event.
**Error** `400`: Invalid body.

### `PATCH /api/comments/[commentId]`

**Request body**: `{ "contentHtml": "...", "contentJson": {} }`.

**Response** `200`: The updated comment. **Error** `400`: Invalid comment id or body. **Error** `404`: Comment not found.

### `DELETE /api/comments/[commentId]`

Deletes the comment and its activity event in one transaction. The attachments go with the comment (cascade), then their S3 files are removed.

**Response** `200`: `{ "success": true }`. **Error** `404`: Comment not found.

### `POST /api/comments/[commentId]/attachments`

Multipart upload with one `file` field. Maximum 25 MB per file and 10 attachments per comment. Accepted: images (jpg, png, gif, webp, avif, svg), documents (pdf, doc, docx, xls, xlsx, odt, ods, rtf, epub), text and code (txt, md, csv, json and plain-text source files) and archives (zip, gz, tar); programs and scripts are refused (`src/lib/s3/attachment-types.ts`). The stored and served type comes from the extension, not from the browser.

**Response** `201`: The attachment record (`fileName`, `fileSize`, `mimeType`, `s3Key`, `isImage`).
**Error** `400`: Invalid comment id, no file, a file type not on the list, file too large, or 10 attachments already. **Error** `404`: Comment not found.

### `DELETE /api/comments/[commentId]/attachments/[attachmentId]`

Deletes the attachment, only when it belongs to the comment in the URL, then its S3 file.

**Response** `200`: `{ "success": true }`. **Error** `404`: Attachment not found.

---

## Match

### `GET /api/match`

Searches external book sources and returns a compact list for matching a record.

**Query parameters**:

| Param | Type | Required | Description |
|---|---|---|---|
| `q` | string | yes | Search text |
| `source` | string | no | `all` (default), `isbndb`, `google_books` or `open_library` |

**Response** `200`:
```json
{
  "results": [
    {
      "id": "google_books:abc123",
      "title": "Don Quixote",
      "subtitle": null,
      "authors": ["Miguel de Cervantes"],
      "year": 2003,
      "isbn": "9780142437230",
      "coverUrl": "https://...",
      "source": "google_books",
      "sourceId": "abc123",
      "publisher": "Penguin Classics",
      "pageCount": 1023,
      "language": "en"
    }
  ]
}
```

**Error** `400`: Missing `q`.

---

## Reading import

### `POST /api/reading/import`

Multipart upload of one reading history file (SLN-450). A route, not a server action: a full Goodreads export passes the server action body limit. Calls from another site are refused (`crossOriginRefusal`).

**Form fields**:

| Field | Type | Required | Description |
|---|---|---|---|
| `file` | File | yes | One `.csv` or `.tsv` of at most 10 MB: a Goodreads export, a StoryGraph export, or a Durtal reading file (`DURTAL_READING_COLUMNS`) |

The delimiter comes from the header outside quoted cells; UTF-8 BOM, CRLF/LF, doubled quotes and quoted delimiters/newlines are supported. Format recognition uses header names, never column positions. Duplicate or empty column names, excess data cells, and broken quoting are refused. Short rows keep missing cells empty.

All eight Durtal table-export headers come from `src/lib/export/columns.ts`. A header-only current or supported legacy CSV/TSV returns `200` with `{ "kind": "empty", "entity": "reading-sessions", "source": "durtal", "rows": 0 }` (entity names the detected file). No import, import-row, S3 copy or preview ID is created. Blank, unknown, ambiguous or malformed files remain errors. Nonempty books, people, films, perfumes and paintings receive a named "Only reading history imports here" refusal. Markdown is export-only; its menu choice and the Settings Data description say so.

Readings, sessions, and quotes/notes support restore. Their version 3 headers append `export_version` and original restore fields; v2 and the seed reading headers remain accepted with visible limitations for absent fields. Readings append `start_percent`, `start_minutes`, source, location, last-read and original creation/update instants; `start_page` is now honored separately from current progress. Sessions append `work_id`, `reading_source_key`, `edition_id`, `pages_total`, `note`, `paused_seconds`, and original creation/update instants. Notes append `reading_source_key`, `source_key`, `thought_html`, `thought_json`, and `updated_at`; `thought_json` is serialized Tiptap JSON text, including in the fixed native schema. Neither read-only counted pages nor running timers become restore authority.

Restore readings first, then their sessions and notes. Parent resolution uses a live reading UUID with the correct book first, then exact stored source keys (including `durtal:<old UUID>`) or a unique durable old-ID mapping proved by a previous insert/exact reuse. A live wrong-book UUID is a conflict, never a fallback. Explicit editions and copies must belong to the exact parent; title/date/nearest-session guesses are not used. An absent book on a reading row can be chosen explicitly. A history row with a missing parent must wait until the parent is restored. Source-key and ID conflicts remain refused.

New records are inserted with an ownership snapshot in the same bounded transaction; concurrent commits and retries reuse existing IDs. Same-parent existing records retain all edits and provenance. Session insertion preserves original start/end fields and microseconds without changing the current page, percent, minutes, chapter, status, or dates, and never calls progress recomputation. Derived counts use stored page totals and the reading's starting baseline. Each chunk and final completion revalidate a generation stored in the existing import JSON; an intervening Undo rotates it and stops stale work. Snapshot transactions explicitly use UTC. Undo checks each inserted record's full snapshot and its effective parent before deleting it; preexisting, edited, reparented or dependency-bearing records remain. These Durtal restore transactions leave Goodreads identity claims, private notes, queue decisions and ratings flows separate.

Thoughts are quote-only. HTML is sanitized; Tiptap JSON is bounded to supported paragraph/list/quote/code/link formatting and validated before storage. Both representations must agree. JSON-only input is rendered through the same supported contract. Present-but-empty rich columns mean no thought; only legacy files with absent rich columns fall back to escaped plain text. Unrepresentable Unicode and invalid dates are row errors. Original raw cells are retained; forbidden Unicode code units are represented as printable escapes in refused rows.

The server parses and matches the file (reads only), then writes the `imports` row (`status` `pending`, `file_name`, `total_records`) and one `reading_import_rows` row per data row in one write. Then, as a best effort, it keeps the raw file at `bronze/imports/<importId>/<safe name>` and sets `s3_bronze_key`; when S3 refuses, it logs a warning and the import stays without it ("Raw file not kept"). No silver key is written.

**Response** `201`: `{ "importId": "uuid", "source": "goodreads" | "storygraph" | "durtal", "rows": 1204 }`. The preview is `/reading/import/<importId>`.
**Error** `400`: No file, not CSV/TSV, over 10 MB, a broken multipart body, malformed delimited data, a recognized but unsupported Durtal entity, or an unknown format (the message names the columns it found). **Error** `403`: Another site.

---

## Readings

Routes for iPhone Shortcuts and Siri (SLN-451): log a page, start and stop the reading timer, start a book from its barcode. Each one calls `requireApiToken` first, GETs included: `401` without the right token, `503` when `DURTAL_API_TOKEN` is not set. Every answer is short JSON with a `message` a Shortcut can speak, errors included. Helpers: `src/lib/api/readings.ts`.

**Time zone**: the progress, timer start and start reading routes take an optional `tz`, an IANA zone such as `America/Mexico_City` (default: `appTimeZone()`). It sets the new session's `time_zone` and `read_on`, or the start date. An unknown zone answers `400` "The time zone is not one Durtal knows, such as Europe/Amsterdam". The stop route takes none: a timer keeps the zone and the day it started in.

### `GET /api/readings/suggestions`

What to read next (SLN-457, `src/app/api/readings/suggestions/route.ts`): the engine of `/reading/suggestions`, for the book enrichment epic's agent. The token is checked first (`requireApiToken`), as on every `/api/readings` route: 401 without it. The constraints are the page's, parsed by `parseSuggestionParams` (`src/lib/reading/suggest/params.ts`); an unknown parameter or value answers 400 with the issues (`errorResponse`):

| Parameter | Values |
| -- | -- |
| `scope` | `owned` (default), `next` (Up Next), `wanted`, `all` |
| `length` | `any` (default), `short` (under 200 pages), `medium` (200 to 400), `long` (over 400), `about` (with `about`) |
| `about` | Pages, 20 to 5000: within 15% |
| `lang` | The language of the edition he would read, an ISO 639 code |
| `home` | A home's id: the "at hand" home, and only books at hand there |
| `skipTypes` | Work type ids to leave out, comma-separated |
| `noNewSeries` | `1`: leave out books that start a series he has not begun |
| `page` | 24 a page |

Answers `{ total, page, pages, predictions, suggestions }`; each suggestion has `workId`, `title`, `slug`, `authors`, `score`, `reasons` (at most three), `prediction` (`{ value, low, high, text, neighbourIds }` while the gate is on, else null) and `features`: every feature with data, its `key`, `score`, `share` of the suggestion's score, `reason`, whether its evidence threshold is met (`meets`) and its `evidenceIds` (books, recommenders, series).

### `GET /api/readings/open`

The open readings, most recently read first, and the running timer.

**Response** `200`: `{ "message": "You are reading Nadja and La Curée", "readings": [{ "id", "workId", "title", "author", "status": "reading" | "paused", "unit", "totalPages", "totalMinutes", "position": { "page", "percent", "minutes" } }], "timer": { "sessionId", "readingId", "title", "startedAt", "pausedAt", "elapsedSeconds" } | null }`. With none open: "No book is being read".

### `POST /api/readings/[id]/progress`

Logs progress on one reading, as Log progress does (`recordProgress` with `source: "manual"`). No fingerprint: the service reads the reading, asserts it in the same write and retries once.

| Field | Type | Description |
|---|---|---|
| `text` | string | What was dictated or typed: "page 212", "212", "44 percent", "44%", "+20", "3:12". A bare number is in the reading's unit |
| `page` / `percent` / `minutes` | number | In place of `text`; exactly one of the four |
| `durationMinutes` | integer | Minutes read, 1–720 (optional) |
| `note` | string | Optional |
| `tz` | string | Optional IANA zone |

A lower page on the same reading day corrects the last log; on a later day it is "I went back". A paused reading resumes. Reaching the end never finishes the book.

| Status | `message` |
|---|---|
| `200` | "Logged page 212 of Nadja, 44%", "Corrected your last log of Nadja to page 212", "That is the last page of Nadja. Finish it in Durtal". Also `readingId` and `position` |
| `400` | The parser's message ("Page 900 is past the last page, 480"), "Send one of text, page, percent or minutes", or the time zone message |
| `404` | "No such reading in Durtal" |
| `409` | "Nadja is finished; reopen it in Durtal", or "This reading changed elsewhere; try again" after one retry |

### `POST /api/readings/timer/start`

Body `{ "readingId"?: uuid, "tz"?: string }`. Without `readingId`, exactly one reading must be open.

| Status | `message` |
|---|---|
| `200` | "Timer started for Nadja", with `readingId` and `sessionId` |
| `400` | "Several books are open: Nadja and La Curée. Say which one", with `readings` |
| `404` | "No book is being read", "No such reading in Durtal" |
| `409` | "A timer is running for Nadja. Stop it first", or "Nadja is finished; reopen it in Durtal" |

### `POST /api/readings/timer/stop`

Body `{ "text"?: string, "endedAt"?: ISO 8601 time }`. It stops the running timer at `endedAt` (else now; a paused timer at its pause), where `text` says, or where it started (0 pages; its time still counts).

| Status | `message` |
|---|---|
| `200` | "Stopped the timer: 42 min, page 212 of Nadja, 44%", with `readingId`, `durationSeconds` and `position` |
| `400` | "Edit the end time; a session can be at most 12 hours", "The end time is before the timer started", or the parser's message |
| `404` | "No timer is running" |
| `409` | A forgotten timer (more than twice the check time of Settings → Reading) without `endedAt`: "Your timer for Nadja has run 6 h 12 min. Say when you stopped, or stop it in Durtal" |

### `POST /api/readings`

Starts reading a book, for a Shortcut that scans the barcode. Body `{ "isbn": string }` or `{ "workId": uuid }`, plus `tz`. The ISBN (an ISBN-10 also as ISBN-13) matches editions' `isbn_13` and `isbn_10`; that edition starts, with its copy when it has exactly one that is not deaccessioned.

| Status | Body |
|---|---|
| `201` | `{ "message": "Started reading Nadja", "readingId", "position" }` |
| `400` | "That is not an ISBN", "Send an isbn or a workId" |
| `404` | `{ "message": "Not in Durtal yet", "addUrl": "/library/new?isbn=9780802130303" }`, or "No such book in Durtal" |
| `409` | "Nadja is already being read", with `readingId` |

### Quotes and notes

The commonplace book from the phone (SLN-480): `src/app/api/readings/notes/route.ts` and `src/app/api/readings/notes/[id]/route.ts`, under `/api/readings` so the same Authelia rule lets a Shortcut through. Every route checks the token first, GETs included (`401`, `503`), and answers with a spoken `message`. Writes go through the note actions (`src/lib/actions/reading-notes.ts`): a note made here is `source` `manual` and records the same `work.notes_added` activity; `source`, `sourceKey` and `importId` are never accepted.

A note, as every route answers it:

```json
{ "id", "workId", "editionId", "readingId", "kind", "body", "commentHtml", "page", "endPage", "pageRoman",
  "chapter", "percent", "isFavourite", "source", "createdAt", "updatedAt",
  "book": { "title", "slug" }, "edition": { "label", "title", "publisher", "year", "translators" } | null,
  "citation": "Miguel de Cervantes, Don Quixote, tr. Edith Grossman (Ecco, 2003), p. 212" }
```

`citation` is Copy's second line (`noteCitation`).

#### `GET /api/readings/notes`

Lists notes through `searchNotes`, with the `/reading/notes` parameters parsed by `parseNotesQuery`: `q`, `book`, `author`, `edition` (an id, or `none`), `translator`, `kind`, `fav`, `year`, `sort`, `order`, `page` (the results page) and `perPage`. Answers `200` with `{ "message": "12 quotes and notes", "items", "total", "page", "pageCount" }`.

#### `POST /api/readings/notes`

Creates one note through `createReadingNote`. Body: `body` (the passage) and `kind` (default `quote`), the book given in exactly one of three ways, and optional `readingId`, `page`, `endPage`, `pageRoman`, `chapter`, `percent`, `commentHtml` and `isFavourite`.

- `editionId`: the edition gives its book.
- `isbn` (ISBN-10 or ISBN-13): resolved to an edition and its book by `editionByIsbn` (`src/lib/api/readings.ts`, shared with `POST /api/readings`). A 979 ISBN has no ISBN-10, so it matches `isbn_13` only.
- `workId`: the edition is the named reading's (`readingId`) when it has one, else the open reading's, else the book's only edition when it has exactly one, else none. The API never guesses among several editions.
- `readingId`: `null` is no reading; left out, the book's open reading, whatever its edition.
- `commentHtml` is sanitized as the dialog's thought is; `comment_json` stays null (the editor opens a thought from its HTML).

| Status | Body |
|---|---|
| `201` | `{ "message": "Saved a quote from Don Quixote, p. 212", "note" }` |
| `400` | "Send one of editionId, isbn or workId", "That is not an ISBN", "This edition belongs to another book", "This reading belongs to another book", "Send a page or a percent, not both", "The last page comes after the first", "Send the first page with the last" (`endPage` with no `page`), "A roman page starts at i" (also `pageRoman` with no `page`), "Enter a page such as 212, 212-213 or xiv", "The second page comes before the first", "Only a quote carries a thought", or the validation's first issue (an unknown field included) |
| `404` | `{ "message": "Not in Durtal yet", "addUrl": "/library/new?isbn=…" }`, "This edition no longer exists", "This reading no longer exists", "No such book in Durtal" |

#### `GET /api/readings/notes/[id]`

Answers `200` with `{ "message", "note" }`, or `404` "This note no longer exists".

#### `PATCH /api/readings/notes/[id]`

Changes one note through `updateReadingNote`. The schema is strict: an unknown field, `workId` included (a note never changes book), answers `400`. The same `400` messages as POST; `404` for a note that no longer exists. Answers `200` with `{ "message": "Saved the quote from Don Quixote", "note" }`.

#### `DELETE /api/readings/notes/[id]`

Deletes one note through `deleteReadingNote`. Answers `200` with `{ "message": "Deleted the quote from Don Quixote" }`, or `404`.

### iPhone Shortcut

Works once the access rule in docs/11 is in place.

- The phone calls the Durtal address it can reach (docs/11, Phone shortcuts): the Durtal host over Tailscale behind Authelia, or `http://<Mac name>.local:3100` on the same network when Durtal runs on the Mac. Below, `<host>` is that address.
- Log a page: Dictate Text, then Get Contents of URL: `POST <host>/api/readings/<reading id>/progress`, header `Authorization: Bearer <token>`, JSON body `text` = the dictated text and `tz` = Format Date (Current Date, custom format `VV`, which gives the IANA name). Then Get Dictionary Value `message` and Speak Text.
- The reading id: `GET /api/readings/open` once, or a Choose from List over its `readings`.
- Timer: `POST /api/readings/timer/start` with `tz`, and `POST /api/readings/timer/stop` with the dictated `text`. On a `409` for a forgotten timer, Ask for Input (a time) and send it again as `endedAt`.
- Barcode: Scan Barcode, then `POST /api/readings` with `isbn`; on `404`, Open URLs with the host plus `addUrl`.
- A quote from the book in hand (SLN-480; confirm the action names on the phone): Scan QR or Barcode (the book's barcode); Take Photo, then Extract Text from Image (the passage); Ask for Input, a number (the page); then Get Contents of URL: `POST <host>/api/readings/notes`, header `Authorization: Bearer <token>`, JSON body `isbn`, `body` and `page`. Speak the answer's `message`; on `404`, Open URLs with the host plus `addUrl`.

---

## Venues

Proxies to the Google Places API (New). Both endpoints need `GOOGLE_PLACES_API_KEY` and return `503` without it. Both return `502` when the Places API fails and `504` when it does not answer.

### `POST /api/venues/search-places`

**Request body**: `{ "query": "bookshop amsterdam", "type": "book_store" }`. `type` is optional.

Rate limit: 10 requests per 10 seconds. Returns at most 8 results.

**Response** `200`:
```json
{
  "results": [
    {
      "placeId": "ChIJ...",
      "name": "The American Book Center",
      "formattedAddress": "Spui 12, Amsterdam",
      "nationalPhoneNumber": "020 625 5537",
      "websiteUri": "https://abc.nl",
      "location": { "latitude": 52.368, "longitude": 4.889 },
      "types": ["book_store"],
      "googleMapsUri": "https://maps.google.com/..."
    }
  ]
}
```

**Error** `400`: Missing query. **Error** `429`: Rate limited.

### `GET /api/venues/place-details`

**Query parameters**: `placeId` (required; letters, digits, `_` and `-`).

**Response** `200`: `{ "place": { ...Places API fields } }`: address, phone numbers, website, location, types, opening hours, business status and rating.
**Error** `400`: Missing or bad `placeId`. **Error** `404`: Place not found.

---

## S3

### `GET /api/s3/read`

Streams a stored image, edition cover or comment attachment from the app's own origin. Only keys under `gold/media/`, `gold/covers/` and `gold/comments/` are served; raw uploads and any other key are refused. Raster images show inline; every other type downloads, with `Content-Security-Policy: sandbox` and `nosniff`.

**Query parameters**:

| Param | Type | Required | Description |
|---|---|---|---|
| `key` | string | yes | S3 object key |
| `w` | number | no | Resize to this width (allowed widths only) |
| `v` | string | no | Version: marks the response immutable |

**Response**: `200` the bytes. **Error** `400`: missing key, a key outside those folders, or an unsupported width. `404`: no such object.

---

## eBooks

### `GET /api/ebooks`

Read-only metadata, using the eBook library's parser and bounded queries. No token.

| Param | Default | Description |
|---|---|---|
| `q` | empty | Search text, trimmed to 200 characters |
| `state` | `active` | `excluded` selects excluded records; active selects every other state |
| `linked` | all | Comma-separated `linked`, `unlinked` (pending) or `standalone` |
| `format`, `language` | all | Comma-separated known file formats or normalized language codes |
| `drm`, `review` | all | `yes` or `no` |
| `sort` | `title` | `title`, `author`, `added`, `opened`, `size`, `format`, `language`, `linked` |
| `order` | sort-dependent | `asc` or `desc` |
| `page`, `perPage` | `1`, `48` | Page size: 24, 48, 96 or 192; invalid choices use defaults |

**Response** `200`: `{ ebooks, total, page, perPage }`. Each eBook contains
`id`, `title`, `subtitle`, `authors`, `language`, `matchState`, downloadable
`formats`, `readable`, `readerPath`, and `files`. A file exposes only its id,
format, byte size, status, DRM label and readable/downloadable booleans.
Reader eligibility uses the shared native reader policy; download-only formats
can appear without a Read path. Excluded records provide neither capability.
Invalid alternatives are ignored by the library parser.

### `GET /api/ebooks/[id]`

The same public metadata plus description, series/index, publisher/year, ISBNs,
known identifiers and `linkedCopy` (instance/edition/work metadata, or null).
Source paths, storage keys, publication reports, reading anchors and signed
delivery URLs are omitted. **Error** `400`: malformed id before lookup;
`404`: unknown eBook.

These two routes only read metadata. Decisions use the guarded review routes below.

### `GET /api/ebooks/[id]/review`

Authenticated private review projection: identity, file capabilities, canonical
microsecond `stamp`, and ranked proposals with `eligible`, `effectText` and
`candidateHash`. Requires the API bearer token and same-origin check.

### `POST /api/ebooks/[id]/preview`

Requires the API bearer token and same-origin check. The strict intent has
`ebookId` and `action` (`accept`, `link`, `accession`, `keep`, `exclude`, `rematch`
or `restore`), with the action's choices. Accept carries rank and candidate hash;
link carries work and an explicit fill-copy, add-copy or new-edition choice.
Returns the exact `request`, `previewToken`, visible `preview` and capabilities.
Nonready preparation returns `422 preparation_required` with bounded, sanitized
`issues: [{ ebookId, field, code, message }]`; unavailable preparation returns
`503 preparation_unavailable` and preserves choices without a successful token.
The server issues the operation, stamp and effect hash; clients do not invent them.

### `POST /api/ebooks/[id]/link`

Confirm an `accept` or `link` preview with `{ request, previewToken }` exactly as
returned. The private capability is bound to the API channel and target database;
UI previews cannot be confirmed through REST. Requires bearer token and same origin.

### `POST /api/ebooks/[id]/accession`

Confirm an `accession` preview with the same exact envelope. Requires bearer
token and same origin. Book, edition, copy and review receipt commit together.

### `POST /api/ebooks/[id]/state`

Confirm `keep`, `exclude`, `rematch` or `restore` using the same exact envelope.
Exclusion reasons are `duplicate`, `not_a_book` or `other`; restoration declares
the expected standalone/excluded state. Requires bearer token and same origin.

### `POST /api/ebooks/[id]/undo`

Requires bearer token and same origin. Input is `{ ebookId, originalOperation }`,
bound to the actual stored review receipt. Supports accepted/linked/accessioned,
kept and excluded review decisions. It does not fabricate a review receipt for
an automatic ingestion link. Success returns `ebookId`, `operation`, `message`,
`keptCopy` and `undo`; the message explains when a dependent copy must remain.

All decision confirmations return that same outcome after committed receipt
verification. A replay of the same operation checks its durable receipt before
requiring the preview cache. Errors: `400` invalid input, `404` missing eBook,
`409` changed state, collision or expired preview, `500` invalid receipt or
unexpected failure, `503` uncertain outcome. On an uncertain outcome retry the
original envelope; prepare a new visible preview only after a definite refusal.

### `POST /api/ebooks/bulk/preview`

Requires bearer token and same origin. Input is `{ intents }`, an ordered set of
1–50 distinct eBook intents using the single-item choices. Returns `requests`,
`previewToken`, visible `rows`, `preparedCount`, `selectionCount` and
`deferredIntents`. Only consecutive accessions can share a commit group; other
actions prepare the first item and defer the rest. Accession previews also expose
actual `accessionCounts`. Deferred intents need fresh preparation after the
prepared group commits.

### `POST /api/ebooks/bulk/confirm`

Confirm exactly `{ requests, previewToken }` from the prepared group. Returns
`{ outcomes }` after receipt verification. Never append deferred requests or
regenerate operation identities. The same original envelope supports durable
replay and uncertain-outcome retry.

### `POST /api/ebooks/bulk/undo`

Input is `{ requests: [{ ebookId, originalOperation }] }`, at most 50 original
review operations. Returns per-row committed outcomes or refused/unconfirmed
rows, `deferredRequests` and `stopped`. Each Undo is atomic; the set stops on the
first failure. Retain completed results and retry the unchanged original set
after an unconfirmed outcome so earlier compensations replay before continuing.
These routes have the same authentication/channel/error rules as single review.

### Work review status routes

`POST /api/works/[id]/review/preview` prepares
`{ action: "mark_accessioned", workId }` for a tracked/shortlisted/wanted/on-order
book with an active linked eBook holding. It returns the actual guarded request,
token and visible `{ text, fromStatus, toStatus }` preview. Confirm through
`POST /api/works/[id]/review/status` with the exact `{ request, previewToken }`.
The service commits status, forward history and audit together without changing
copies, orders or eBooks. The result includes `workId`, `operation`, `message`,
`catalogueStatus` and `undo`.

`POST /api/works/[id]/review/undo` takes `{ workId, originalOperation }` from the
real status receipt. It restores the previous status with a new history entry;
later work/history/holding/order changes refuse compensation. Original-bound
replay supports uncertain response retry and completed target/cache loss. All
three routes require the same bearer token and same-origin checks.

### F2 Unlink UI transport source

The new Next adapters bind to the independently reviewed F2 owner exports
`prepareReviewUnlink` and `confirmReviewUnlink`. Preparation carries
`{ intent: { ebookId, mode: "automatic_undo" | "unlink", originalMatchingOperation }, stamp }`.
The wrapper requires the complete rendered native operation and exact UTC
microsecond/fingerprint stamp, compares both to the real preparation and projects
only cleanup counts, copy retention and a restoration flag. Raw native receipts,
restored-copy rows and cleanup identities stay private.

Confirmation passes the actual `{ request, previewToken }` through the owner's
shared strict codec. The original native identity identifies the link being
reviewed; the new terminal unlink receipt has no inverse Undo. Unknown outcomes
retry that exact decision. This UI source requires the accepted F2 backend recipe
under root coordination; its import and runtime verification are still pending
in this checkout.

### File delivery

E-book files live in their own private bucket (`docs/07_STORAGE.md`, eBook files). The browser never chooses a key and never receives an AWS credential: these routes read the file's row first, and only a row read in the same request is served or signed. Quarantined, missing and replaced files and files under DRM are never served. A malformed id answers `400` before any database or S3 call. File delivery routes pass the same-origin check.

### `GET /api/ebooks/files/[fileId]` and `HEAD`

Streams one stored file from the e-book bucket (or a preview's `--s3-dir` folder), by HTTP Range, without buffering it: the app's own delivery for development, previews and when CloudFront is not set up (`EBOOK_DELIVERY=app`).

`?download=1` uses `Content-Disposition: attachment` with a canonical
file-id/format filename on GET and HEAD. Range, ETag and eligibility rules
stay the same. The library and delivery share structural publication
validation; malformed medallion JSON cannot grant delivery.

| Request | Response |
|---|---|
| No `Range` | `200`, the whole file, `Accept-Ranges: bytes` |
| `Range: bytes=a-b`, `bytes=a-` or `bytes=-n` | `206`, `Content-Range: bytes a-b/size` and the exact `Content-Length`. Of several ranges, the first is answered, as S3 does. A header that is not a byte range is ignored |
| A range past the end | `416`, `Content-Range: bytes */size` |
| `If-None-Match: "<sha256>"` | `304` |
| `HEAD` | The same headers, no body |

Headers: `ETag: "<sha256>"`, `Cache-Control: private, max-age=31536000, immutable` (the URL names the file, and a file's bytes never change), the exact `Content-Type` of its format, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`.

**Error** `400`: malformed id. `404`: unknown file, a file that is not served, or no object in the bucket.

### `GET /api/ebooks/files/[fileId]/url`

Where the browser reads one file: a fresh URL, for a reader whose URL expired while a book stayed open for hours.

**Response** `200`: `{ "url": "https://<cdn>/files/..?Expires=..&Key-Pair-Id=..&Signature=..", "expiresAt": "2026-10-08T00:00:00.000Z" }` with CloudFront (a signed URL, valid at least 6 hours; the same URL for 6 hours), or `{ "url": "/api/ebooks/files/<id>", "expiresAt": null }` when the app delivers. `Cache-Control: no-store`.
**Error** `400`: malformed id. `404`: unknown file, or a file that is not served.

### `POST /api/ebooks/files/[fileId]/open-failure` and `DELETE`

The reader could not open this file (SLN-685). `POST` with `{ "reason": "..." }` keeps the reason (at most 300 characters) and the time under the file's `metadata.openFailure`; the e-book page then says the file is damaged. `DELETE` clears it once the file opens. The file's status does not change.

**Response** `204`. **Error** `400`: malformed id, or no `reason` string. `404` (`POST`): unknown file, or one the reader is never given (not stored or verified, or DRM).

### `GET /api/reader/[ebookId]/cover`

An e-book's cover: its preferred file's derived WebP, at one width.

| Param | Type | Required | Description |
|---|---|---|---|
| `w` | number | yes | `240`, `400` or `800` |

**Response**: with CloudFront, `302` to the signed cover, cached (`private`) no longer than the signature stays good less an hour, and at most a day; otherwise `200` the WebP, `Cache-Control: private, max-age=86400`.
**Error** `400`: malformed id, or `w` missing or not one of the widths. `404`: no such e-book, it has no cover, or the requested gold width is absent from its validated publication. Gold reader and settings cover URLs use the same one-statement cover-only policy as the library; legacy cover URLs retain their existing delivery path.

### `GET /api/reader/[ebookId]/position` and `POST`

Every device's place in an e-book (SLN-493), in `ebook_positions` (docs/02). The device is the `durtal-device` cookie, which `POST /api/reader/device` makes on the first reader page. Same-origin only; a malformed id answers `400` before any database call. `Cache-Control: no-store`.

**GET response** `200`: `{ "positions": [{ "deviceId", "deviceLabel", "fileId", "locator", "progression", "furthestProgression", "chapter", "clientUpdatedAt", "thisDevice" }] }`. The places the reader checks for a newer one, however many the e-book has (SLN-665): this device's place in each file, the newest other device's place and the furthest other one (by `locator.totalProgression`), ordered newest first by `clientUpdatedAt` with deterministic device/file tie-breaking. `thisDevice` compares the HttpOnly cookie; without a valid cookie there is no "this device", so the answer is the newest and the furthest place, with `thisDevice: false`. The eBook page lists every device (`getEbookDetail`). `404`: no such e-book. POST's body, response and conflict semantics are unchanged.

A client may append `?touch=1` to the shared position URL when a Macintosh user agent has more than one touch point. This bounded hint affects only its saved display label (`iPad · Safari`); it never changes device identity. Fetch and sendBeacon use the same URL. Unknown user agents are labelled `Browser`, and a headless Chrome (an automated check) `Headless Chrome`, so its places never merge into a person's Chrome.

**POST body**:

| Field | Type | Required | Description |
|---|---|---|---|
| `fileId` | uuid | yes | A file of this e-book |
| `locator` | object | yes | A `DurtalLocator`: `v` 1, `fileHash` (the file's SHA-256), `href`, `sectionIndex`, `progression` and `totalProgression` (0 to 1), and optional `position`, `cfi`, `pdf` (`{ page, rects? }`), `text` (`{ before?, highlight?, after? }`), `tocLabel`, `pageLabel`. Unknown keys are dropped |
| `chapter` | string \| null | no | Trimmed and cut to 300 characters |
| `clientUpdatedAt` | ISO 8601 | yes | When the reader was there, by its own clock; at most 5 minutes in the future |

The newest place by `clientUpdatedAt` wins, and under the same `clientUpdatedAt` the further one: any other changes only `furthestProgression`, the greatest progression ever sent. The reader also sends it with `sendBeacon` when the page is hidden or goes away.

**Response** `200`: `{ "saved": true | false, "position": { ... } }` (`saved` is false when a newer place was already stored). **Error** `400`: invalid body, a file of another e-book, or no device cookie. `404`: no such e-book.

---

## Image Adjustments

### `GET /api/image-adjustments.css`

The saved photo adjustments of every edited image, as one stylesheet. The root layout links it on every page. It is not called directly.

**Query parameters**:

| Param | Type | Required | Description |
|---|---|---|---|
| `v` | string | no | Version: the latest `updated_at` in `image_adjustments` plus the row count. A saved adjustment changes it. |

**Response**: `200` `text/css`. One `filter` rule per adjusted image, matched by its `img[src]` URLs. When `v` is the current version, `Cache-Control: public, max-age=31536000, immutable`. Any other `v` gets `Cache-Control: no-store`.

---

## Geocode

### `GET /api/geocode`

Geocoding proxy for location address entry. Integrates with Nominatim (OpenStreetMap). Rate-limited to 1 request per second.

**Three modes**:

#### Postal Code Lookup

```
GET /api/geocode?mode=postal&postalcode=1012&country=NL
```

#### Reverse Geocoding

```
GET /api/geocode?mode=reverse&lat=52.3676&lon=4.9041
```

#### Free-Text Search

```
GET /api/geocode?mode=search&q=Amsterdam
```

**Response** `200` (all modes):
```json
{
  "results": [
    {
      "street": "Dam",
      "city": "Amsterdam",
      "region": "Noord-Holland",
      "country": "Netherlands",
      "countryCode": "NL",
      "postalCode": "1012",
      "latitude": 52.3676,
      "longitude": 4.9041,
      "displayName": "Dam, Amsterdam, Noord-Holland, Netherlands"
    }
  ]
}
```

**Error** `400`: Missing required parameters.
**Error** `429`: Rate limited (Nominatim allows 1 request/second).


### Reader device, annotations and sitting delivery

`GET /api/reader/device` returns `{ deviceId }`, using the validated HTTP-only
reader cookie or null. It is read-only, never rotates the cookie, refuses
cross-origin requests and uses `Cache-Control: no-store`.

`POST /api/reader/device` returns `{ deviceId }` and sets the cookie when the
browser has no valid one (a missing or malformed cookie gets a new uuid; a valid
one is returned unchanged, never rotated). A reader page opened without the
cookie calls it under the `durtal-reader-device` Web Lock, reads the cookie back
with `GET`, then reloads, so tabs opened at once share one id (SLN-668).
Same-origin only, `Cache-Control: no-store`.

`GET /api/reader/[ebookId]/annotations` validates the e-book UUID and optional
`since` cursor, then returns the annotation pull. `POST` validates the annotation
body, device cookie and passage-file ownership before saving. Both use the
same-origin/device guard and no-store responses; a missing e-book returns 404.

`POST /api/reader/[ebookId]/session` delivers a validated cumulative sitting.
The streamed JSON body is bounded by the reader-session byte limit, including
without Content-Length. The e-book UUID and device cookie are required; an
optional `device` query parameter must match the cookie. Permanent receipts are
checked before a possibly deleted binding. Invalid input returns 400, a changed
device returns 409, and temporary save failure returns 503 while the sitting
remains pending for retry.

### `GET /api/reader/narration`

The reader's natural read-aloud voices. Same-origin only. Without
`ELEVENLABS_API_KEY` it answers `{ "available": false }` and the reader uses the
device's voices. With a key it answers `{ "available": true, "provider":
"ElevenLabs", "voices": [{ "id", "name", "description", "default" }] }`, at most
100 voices with narration voices first, cached for an hour. The key never
leaves the server. A refused key, missing credits or a busy service answer
with a JSON `error` the reader shows.

### `POST /api/reader/narration/speech`

One sentence's audio, as `audio/mpeg`. Same-origin only; `Content-Type:
application/json`, at most 24,000 bytes, with `text` (1–4,000 characters),
`voiceId` (letters, digits, `_` and `-`, at most 64), optional `language` (a
language tag) and optional `previousText` (the sentence before, trimmed to its
last 1,000 characters, so the intonation carries on). Answers 503 without a
key, 415 for another content type, 400 for a malformed body, and the
provider's refusal with its status (402 credits and 401/403 keys become 502,
429 stays 429). The last 300 sentences (up to 48 MB) are kept in memory, so a
sentence heard again is not paid for twice.

### `POST /api/reader/lookup/wikimedia`

Read-only reader lookup relay. The strict JSON body has exactly `operation`
(`definition`, `summary` or `parse`), `language` (2–3 lowercase ASCII letters)
and `title` (nonempty, at most 4096 UTF-16 code units). It accepts no acquisition
URL or extra fields. Requests require `Content-Type: application/json`, no
`Content-Encoding`, and at most 32 KiB, enforced while streaming even without
`Content-Length`. A supplied length must be a canonical nonnegative integer and
match the actual bytes.

This route requires `Sec-Fetch-Site: same-origin`, or, when that header is absent,
an `Origin` exactly matching the request URL's origin. An Origin, when present,
must be a serialized HTTP(S) origin. Unlike the general API check, requests with
neither header or `Sec-Fetch-Site: none` are refused. It checks neither the API
bearer token nor the reader device cookie; private deployment authentication
remains the authentication boundary.

The server chooses an HTTPS Wiktionary definition/parse or Wikipedia summary
endpoint from the operation and language. Upstream GETs omit credentials and
referrers and refuse redirects. A successful response is the upstream JSON,
with `Content-Type: application/json`, verified `Content-Length` and
`Cache-Control: no-store`. Upstream JSON is bounded to 2 MiB, or 4 MiB for parse.
Capacity is three active requests and up to 64 queued per process; request reads
and upstream acquisition have 4-second deadlines within a 10-second overall
lookup lifetime.

Relay refusals have empty bodies: `400` invalid input or a byte-length mismatch;
`413` an invalid/oversized declared length or oversized streamed body; `403`
refused browser provenance; `429` capacity or host cooldown, with `Retry-After`;
`502` network failure or invalid upstream JSON; `504` timeout; `499` caller
cancellation. Other unsuccessful upstream statuses are preserved.
`X-Durtal-Lookup-Error` distinguishes `network`, `invalid` and `timeout` where
applicable. Relay responses use `Cache-Control: no-store`; an earlier proxy
origin refusal uses the shared API refusal response.

### Private e-book upload broker

| Route | Method | Purpose |
|---|---|---|
| `/api/ebooks/uploads` | POST | Create an upload batch from bounded JSON metadata; returns 201. |
| `/api/ebooks/uploads/[batchId]` | GET | Return the validated batch and broker readiness. |
| `/api/ebooks/upload-operations/[operationId]` | GET, POST | Read an item or apply a validated upload command. |
| `/api/ebooks/upload-operations/[operationId]/parts/[part]` | PUT | Stream one numbered part for the supplied upload generation and SHA-256. |

These Node routes refuse cross-origin access. Same-origin UI requests use the
app channel; nonbrowser or explicitly authorized requests require the existing
REST API token. JSON metadata is at most 64 KiB. Parts are unencoded
`application/octet-stream`, at most 8 MiB, with `x-upload-generation` and a
64-digit lowercase hexadecimal `x-upload-sha256`; part numbers are 1–512.
Upload-specific responses set `Cache-Control: no-store`. Shared authentication
and origin refusals use the shared guard response without that header.
Uncertain broker responses tell the caller to refresh or retry the original
request rather than inventing a replacement operation.

### Confirmed e-book unlink

`POST /api/ebooks/[id]/unlink/preview` prepares a validated unlink intent.
`POST /api/ebooks/[id]/unlink` applies a confirmed unlink using the reviewed
request and preview token. Both require the REST token and same-origin guard,
validate the path UUID, and require its identity to match the body. The preview
and confirmation use the shared review service and its existing error mapping.


### Goodreads Book Id preservation (SLN-1082)

Committing currently accepted Goodreads rows records their parsed Book Id text,
including leading zeros, on the resolved book. An edition owns it only when the
current ISBN and work still prove that edition; a manual/title match or automatic
single-copy link does not prove edition ownership. Pending, skipped, errored,
custom-shelf and historical rows are not backfilled.

Import and Goodreads book/edition registry claims share sorted transaction
advisory locks. Checks run in later statements, with brief table locks covering
the existing catalogue identifiers, editions and works during a claim. The
identifier insertion and its ownership-snapshot journal are atomic. The larger
import still has separate claim, reading, queue and note transactions and can be
retried. Other metadata editors, enrichment, interchange and merge paths do not
participate in the advisory protocol; this is not a global uniqueness guarantee
against later writes. Registry calls return the exact requested raw owner
association or refuse it; import-only reuse may cross book/edition namespaces.
Existing cross-book conflicts are refused rather than
rewritten, merged or deleted. No migration is involved.

Undo deletes only new identifiers whose ID, provider, namespace, owner and value
still match this import's snapshot, including the current effective book of an
edition-owned ID. Reused, moved, cited, shared and snapshot-less
historical identifiers are retained and reported. A claim-only interruption, including reused IDs, offers
Undo on both import pages without claiming any readings were written. Reading/queue journals remain
independent of identifier ownership so partial imports remain recoverable.

The Goodreads CSV chooses a corroborated source from its exact latest reading,
or the exact queue item for a book without readings. Corroboration requires a
Goodreads import, accepted row, matching work and source key, and the journaled
written reading/queue ID. A copied Goodreads-looking source key is insufficient.
Otherwise the existing fallback order is used: latest edition, other editions,
catalogue identifiers, work URL. The first applicable tier must have one distinct
valid ID; conflicting or ambiguous identities produce a blank Book Id. The
remaining 23 cells retain their existing behavior.

`POST /api/export` for `entity=goodreads` includes
`X-Durtal-Goodreads-Unresolved: <count>` on its successful CSV response. The app
shows a persistent export warning when the count is nonzero, including when the
courtesy preflight notice could not load. The file remains downloadable and no
stored IDs are changed. Goodreads person/author identifiers use their existing,
separate registry behavior.

### Shows

These routes keep the TMDB read token on the server. Replies are private and uncached in the browser.

| Route | Behaviour |
| --- | --- |
| `GET /api/shows/search` | Search TV and People together by `q` and `page`. With no query, use `feed=trending` (weekly default), `feed=top_rated` or `feed=popular`. Pages run from 1 to 500. |
| `GET /api/shows/preview/[id]` | Read a series by numeric TMDB ID, including seasons, roles, images and streaming options. Use `summary=1` to preview aggregate credits and season summaries in one request. Neither mode saves a show. |
| `GET /api/shows/person/[id]` | Return the person, combined credits and a link to their existing Durtal record when available. |
| `GET /api/shows/alerts` | Check a rotating group of tracked series and favourite performers. The client compares the results with its last visit. |
| `GET /api/shows/library` | Return saved and removed shows, collections and the current app date. When available each show includes TMDB `score`, `votes`, `popularity`, `firstAir`, `originalLanguage` and `seriesType`. Personal `rating` is separate. Supply `detail` with a TMDB ID to include full episode text, images and provider offers for that show. Raw provider snapshots stay on the server. |
| `POST /api/shows/library` | Submit JSON with an action, request UUID and current revision for edits. Library additions, schedules, viewings, reviews, tags, lists, marks, artwork, backups, removal and restoration are atomic per show. The `watchAll` action accepts a TMDB series ID and saves missing aired regular episodes with unknown viewing dates, including for a new show. `edit` accepts optional `posterFrame` and `backdropFrame` values with `x`, `y` and `zoom`, or null to reset. Deletion requires prior removal. Invalid input returns 400 and stale edits return 409. |

#### Import a Bingers library

Run the local client against the port serving Durtal. Preview a Bingers ZIP first, then use the same command with `--apply` to write. The client opens the file locally. It never uploads the ZIP, uses a database connection or needs a schema migration.

```sh
pnpm shows:ingest /path/to/bingers-export.zip --port 3110
pnpm shows:ingest /path/to/bingers-export.zip --port 3110 --apply
```

- **Matching** uses the TMDB series ID, title and year, then the season and episode numbers in the Durtal schedule. A gap stops the import unless the adjacent episode explicitly names both parts of the same broadcast and both parts have the same viewing time. A combined pair counts as one viewing.
- **New series** use `GET /api/shows/preview/[id]` and the existing `POST /api/shows/library` import action. Durtal fetches its own metadata and links People. The series and all its watches are saved together. Unwatched series go to Watchlist by default. Use `--watching` to keep Bingers’ watching label for unstarted series.
- **Existing series** keep their artwork, ratings, shelves, lists, notes and viewing dates. Only missing episodes are submitted through the revision-checked history action. The importer refuses to restore archived titles. Each write is verified. After an interruption, run the preview again. Saved episodes are skipped.
- **Dates** are recorded at day precision. If all episodes of a multi-episode series share one timestamp within two minutes of the series being added, those watches default to undated. Use `--bulk-dates` to retain that day. Bingers addition timestamps determine the order of new series, while Durtal records when it saved each one.
- **Films** use the separate TMDB movie namespace and the authenticated `/api/interchange/import` route with a dry run before saving. A movie marked following is tracked without a viewing. For port 3110 the client reads `DURTAL_API_TOKEN` and `TMDB_READ_ACCESS_TOKEN` from the environment or local env files. For a disposable preview, provide its own credentials in the environment.
- **Supported export** has four CSVs named `library`, `watches`, `ratings` and `lists`. Non-empty ratings or lists, repeat plays, hidden or stopped entries, inconsistent IDs, and unrecognised statuses require review and stop the preview. A failed write stops the run without undoing earlier successful series.
