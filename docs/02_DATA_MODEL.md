# Data Model

Durtal's book catalogue uses a three-tier data model drawn from FRBR (Functional Requirements for Bibliographic Records). The separation between intellectual creation, physical publication, and individual copy is fundamental to books. The curated-library expansion preserves that model and introduces explicit work kinds; see [the architecture and delivery plan](14_CURATED_LIBRARY_PLAN.md).

## Edition cover history

`0092_edition_cover_history` adds `edition_cover_history`: UUID identity, edition FK (cascade on edition deletion), cover/thumbnail/source URL, optional uncropped base key and applied crop, and publication timestamp. At least one image key is required. A null-safe unique constraint on edition + cover + thumbnail makes each committed choice idempotent. The migration preserves every existing edition row and asset; it seeds only current nonempty own-cover references. Custom SQL maintains the publication trigger because Drizzle snapshots do not represent triggers. Restore choices and their base files are references for storage cleanup.

## Work domains (foundation)

Migration `0037_work_kinds` adds `works.kind` using `work_kind_enum`:
`book`, `film`, `perfume`, `painting`, `show`. Existing rows and inserts that omit the
column default to `book`. This identity is independent of `work_type_id` and all
taxonomies: a book about painting remains a book.

All four kinds are enabled. The `works_kind_enabled_check` constraint
(`kind::text IN ('book', 'perfume', 'film', 'painting', 'show')`: perfumes since migration
`0053_open_perfumes`, films since `0054_film_kind_enabled`, paintings since
`0055_open_paintings`) admitted each kind only once its screens, models and
legacy-query isolation passed the rollout gates. `src/lib/catalogue/domains.ts` records the same
application readiness plus domain labels, routes, primary creator vocabulary and
image presentation defaults. The write services do not read that switch, so the
constraint is the write guard: each domain widens it in the same change that
turns its switch on, and `work-kind-migration.test.ts` keeps the two equal.
Unready domains must not be advertised in navigation.

Kind is immutable. The `works_kind_immutable` trigger rejects a changed kind,
even after a future activation migration widens the enabled-kind check.
Book create and fast-track inputs accept only `book`; the update schema and
action reject an explicit kind. Domain pages remain gated while shared data
tables are introduced. No current IDs, slugs, edition/copy relations or media keys are rewritten.

Migration `0038_book_boundaries` preserves that separation after future domain
activation. The `book_parent_required` triggers reject non-book parents on
insert and reparenting of `editions`, `work_authors`, `acquisition_targets`,
`orders`, and `work_status_history`. Existing foreign keys retain their deletion behavior; immutable work
kind keeps the validated relationship valid for its lifetime. These triggers
are maintained as custom SQL in the Drizzle migration and validated on populated
data, since Drizzle snapshots do not represent triggers.

The `works_book_series_check` constraint reserves the legacy series fields
for books. Shared media, recommendation and work-taxonomy links remain capable
of referencing any kind. Book adapters filter those links and root work queries
before counting or pagination, and reject non-book mutation targets before
changing related records. Slug uniqueness remains global. Harmonization runs
its book rules on books only, checks films, perfumes and paintings for
duplicates by title and maker, and merges two works of one kind only
(see Harmonization).

---

## Perfume domain model

Migration `0044_perfume_model` adds a fragrance profile, formulations and personal
containers. The domain is open since migration `0053_open_perfumes` (task 0222).

| Table | Key and relationships | Purpose |
| --- | --- | --- |
| `perfume_details` | Work UUID PK/FK; release/discontinuation date values and source | A profile may belong only to a perfume work |
| `perfume_variants` | UUID; fragrance FK; concentration/label, formulation label; dates/source; perfumer override | Unknown concentration/formulation remain null; null-aware identity uniqueness prevents exact duplicate variants |
| `perfume_organizations` | `(work_id, organization_id, role)`; ordered, optionally sourced | Explicit house, brand and manufacturer links require matching organization roles |
| `perfume_notes` | `(work_id, item_id, position)`; order/source | Top, heart, base and unspecified notes use the perfume-note vocabulary |
| `perfume_variant_overrides` | `(variant_id, family_id)` | Declares replacement for one applicable taxonomy family, even when intentionally empty |
| `perfume_variant_taxa` | `(variant_id, item_id)`; source | Variant family/accord/custom classification under an explicit override |
| `perfume_variant_notes` | `(variant_id, item_id, position)`; order/source | Positioned notes under the variant's perfume-note override |
| `perfume_variant_perfumers` | UUID; variant/person FKs; credited-as, attribution, order, notes/source | Formulation-specific perfumers may replace inherited work perfumers; unknown/anonymous credits need no dummy person |
| `perfume_bottles` | UUID; variant FK; container kind, quantities, status, location, acquisition and disposition | Personal bottle, sample or decant; size never creates a new work or formulation |

Variant perfumers inherit the fragrance's ordered `perfume.perfumer` work credits
unless `perfumers_override` is true. An explicit empty override means no attributed
perfumer for that formulation. Variant credits retain stable UUIDs and credited-as
text through person merges and protect people from deletion. Linking a person
registers their perfume domain. Generic creative-director and other work credits
remain in the shared credit model.

Taxonomy inheritance is independently controlled per family: absent override means
inherit; present override means use only variant assignments, including none.
Notes are stored only in the positioned note tables, never a competing generic
work/variant assignment. Family, domain and level checks protect every assignment.
Used applicability scopes, vocabularies and nonempty overrides cannot be removed.
Read helpers resolve effective classification and perfumers without per-item queries.

Every source FK must reference an observation owned by the same perfume work.
Release/discontinuation and acquisition/disposition dates reject definitely reversed
intervals while preserving partial precision. Date value objects become immutable;
editing a typed date creates and references a replacement, so another record cannot
silently acquire changed dates. Profile/formulation work identity cannot be changed
through ordinary updates.

The perfume services (`src/lib/actions/perfumes.ts`, SLN-357) add the organization
role a link needs (house, brand or manufacturer; retailer for a supplier or a
listing) in the same transaction as the link, so choosing an organization never
fails on a missing role; the database still checks every link.

The perfume services own each date value they create. In the same transaction as an edit or deletion, they remove a replaced
value once no column in `CATALOGUE_DATE_REFERENCES` (`src/lib/catalogue/dates.ts`)
still points at it. An integration test keeps that list equal to the database's
foreign keys to `catalogue_dates`; a new referencing column must be added there.

Containers retain capacity value/unit (ml or l), generated capacity ml, optional
remaining ml, batch, condition, notes and personal holding status. Values support
0.001 ml precision, including fractional-liter samples; unknown remaining quantity
stays null. Capacity is positive and remaining amount is bounded by it. An empty
retained bottle and a disposed bottle are distinct. Typed database projections feed
the shared holdings contract; no edition or book instance is involved.

Optional storage references a physical personal location and a matching sublocation;
neither is fabricated when unknown. Acquisition references a date value, retailer
organization, venue, and paired nonnegative price/currency. Disposition has its own
date and reason. Referenced supplier roles, venues and locations are protected;
location edits cannot turn a perfume shelf into digital storage. A variant or work
with containers cannot be deleted implicitly. A container can come from a
received order (SLN-374, see `acquisition_targets`).

The shared `works.original_language` column is now nullable, with a domain check:
books retain their non-null language and legacy English insert default, while
non-books must explicitly store null. Domain language information belongs in typed
profiles, not a fabricated book language. Existing book detail APIs validate and
narrow this invariant, preserving their return contracts and UI callers.

### Perfume retailer listings and dated observations

Migration `0045_venues_retailer_observations` records where a fragrance is sold.
Price and stock are dated observations, never permanent facts. There are no live
commerce actions and no scraping.

| Table | Key and relationships | Purpose |
| --- | --- | --- |
| `perfume_retailer_links` | UUID; fragrance FK (`perfume_details`), optional formulation FK, retailer organization FK, optional branch venue FK, HTTP(S) URL, optional source; `archived_at` | One listing. Null-aware uniqueness on fragrance, formulation, retailer, branch and URL |
| `perfume_retailer_observations` | UUID; listing FK; `checked_at`, availability, paired price/currency, optional container kind, offered capacity ml, package label, source, notes; `recorded_at` | Append-only history. Update and delete are rejected |

All foreign keys are RESTRICT. The trigger `perfume_retailer_link_guard` requires:

- a formulation that belongs to the same fragrance;
- an organization with the `retailer` role, which cannot then be removed from it;
- for a branch, an `operator` link in `organization_venues`, and a branch that is not archived;
- a source observation owned by the same fragrance.

Listing identity (fragrance, formulation, URL, source) is immutable: archive the
listing and create a replacement. The retailer or branch changes only through an
audited organization or venue merge. An archived listing or branch accepts no new
observations until restored.

Availability is `unknown`, `in_stock`, `out_of_stock`, `preorder`,
`discontinued` or `unlisted`. Price needs an ISO currency code. Offered capacity
needs a container kind. `checked_at` cannot be later than the time of recording
plus five minutes. The latest observation orders by `checked_at`, not insertion
order; a lateral join returns it with each listing in one query. Staleness is a
read-time hint (default 30 days); an old observation stays visibly dated.

## Film domain model

Migration `0046_film_model` adds a film profile, versions (cuts), releases and
optional personal copies. Films open with their screens (SLN-367):
`works_kind_enabled_check` allows them since migration `0054_film_kind_enabled`.

| Table | Key and relationships | Purpose |
| --- | --- | --- |
| `film_details` | Work UUID PK/FK; original title; release date value; source | A profile may belong only to a film work |
| `film_countries` | `(work_id, country_id)`; order | Production countries in credited order |
| `film_languages` | `(work_id, language_id)`; order | Original spoken languages in credited order |
| `film_organizations` | `(work_id, organization_id, role)`; order, source | Production companies; the organization needs the `production_company` role |
| `film_versions` | UUID; film FK; label, runtime seconds, order, notes, source | A cut or version; null-aware unique label per film; unknown runtime stays null |
| `film_releases` | UUID; version FK; country (null = worldwide or unspecified), territory label, format, release date value, distributor, notes, source | One public release; a distributor needs the `distribution_company` role |
| `film_holdings` | UUID; film FK; optional version and release; medium, format label, status, condition, location, acquisition and disposition | An optional personal copy (disc, print, file) |

Cast and crew are ordered `work_credits` with `film.*` roles: several directors
or writers, one performer with several characters, credited-as names and unknown
performers need no dummy person. A remake is a separate film work; a director's
cut is a version of the same film. Release formats are `theatrical`,
`festival`, `television`, `home_media`, `streaming` and `other`.

Rules (triggers): a profile needs a film work; profile, company and version rows
cannot move to another film, and a release cannot move to another version. A
copy's version and release must belong to its film, and a release to the named
version. A physical copy needs a physical location and a digital copy a digital
one; location type and sublocation changes that would break this are rejected.
A copy's supplier needs the `retailer` role. The film services add the role a
company, distributor or supplier needs in the same transaction as the link; a
role it already has stays. Company, distributor and supplier roles in use
cannot be removed (deferred constraint trigger on `organization_roles`). Every
source must be owned by the same film.

Copies are the only personal holdings: curation, ratings and viewing never
create one. A copy protects its film, version and release from deletion
(RESTRICT). Deleting a film cascades its versions, releases and origins.

## Painting domain model

Migration `0047_painting_model` adds a painting profile and identifiable art
objects. A curated painting needs no object, edition or owned copy. Its screens
are SLN-368 (task 0223); task 0224 turns its switch on, and migration
`0055_open_paintings` adds `painting` to `works_kind_enabled_check`.

| Table | Key and relationships | Purpose |
| --- | --- | --- |
| `painting_details` | Work UUID PK/FK; creation date value; source | A profile may belong only to a painting work |
| `art_objects` | UUID; painting FK; kind, label, reproduced object, creation date, dimensions and unit, attribution override, ownership, owner organization or label, collection, accession number, personal holding fields, notes, source | One physical object: an original, an identified version or a reproduction |
| `art_object_credits` | UUID; object FK; person, credited-as, attribution, order, notes, source | Object attribution ("workshop of", "attributed to") that replaces the painting's painters when declared |
| `art_object_taxa` | `(object_id, item_id)`; source | Object technique, medium and support |

Painters are ordered `work_credits` with the `painting.painter` role; unknown
painters need no dummy person. Genres, techniques, media and supports use the
`painting-*` vocabularies; art movements reuse `work_art_movements`. An object's
taxa replace the painting's values family by family; families without object
values are inherited. Object attribution replaces the painters only while
`attribution_override` is true, and credits must be removed before it is reset.

Several originals or versions of one painting need distinct labels (unique
index on work and label, reproductions excluded). A reproduction may name the
original or version it reproduces, which must belong to the same painting; that
object cannot be deleted or turned into a reproduction while it is referenced.
Dimensions are optional; a unit (`mm`, `cm`, `in`) is required exactly when a
dimension is given, and generated `height_cm` and `width_cm` give native
proportions.

Ownership is `institutional` (names an organization; optional collection and
accession number), `private` (optional owner label), `personal` (the collector;
holding status, physical personal location, acquisition and disposition) or
`unknown`. Accession numbers are unique per owning organization, ignoring case
and surrounding spaces. Physical whereabouts are a separate dated record
(SLN-360); ownership never implies where an object hangs or that it is shown.

### `art_object_whereabouts`

Migration `0048_art_whereabouts` records where each art object physically is or
was, as dated, sourced statements.

| Column | Meaning |
| --- | --- |
| `object_id` | The art object (CASCADE: the history goes with a deleted object; the object cannot change) |
| `place_kind` | `venue`, `private`, `unknown`, `lost` or `destroyed` |
| `venue_id` | Required exactly for `venue` (RESTRICT) |
| `place_label` | Wording a venue cannot express, such as "Private collection, Geneva" |
| `custody` | `permanent_collection`, `temporary_loan`, `long_term_loan`, `private` or `unknown`; collections and loans need a venue; lost and destroyed need `unknown` |
| `display_status` | `on_display`, `in_storage` or `unknown` (default); stated only at a venue, never inferred from ownership |
| `certainty` | `confirmed`, `probable` or `uncertain` |
| `starts_on_id`, `ends_on_id` | Date values; a null start is unknown, a null end is current |
| `occasion_label` | An exhibition or occasion, such as a loan exhibition title |
| `recorded_at`, `verified_at` | When the statement was entered and last checked; verification cannot be in the future |
| `source_record_id` | A source owned by the same painting |

Rules: confirmed records of one object form a single history. A partial unique
index allows one current confirmed record, and the trigger rejects confirmed
periods that definitely overlap; periods that only touch or share a partial
boundary (1911 and 1911) stay valid. Probable and uncertain claims may overlap
anything. Each write locks the object row, so two competing moves cannot both
pass. A venue in any location record cannot be deleted; archive it instead.
Venue merges move the records.

`recordWhereabouts` treats a confirmed, open-ended record as a move: it closes
the current confirmed record on the move date and opens the new one in one
transaction, guarded by a fingerprint of the object's whole history.
Corrections may be backdated. Reads return the current record, the history,
conflicting claims (probable or uncertain records that may overlap the current
period at another place) and staleness (current location unchecked for 365
days by default).

## Links between works

Migration `0058_work_relations` (SLN-363) adds `work_relations`: directed, typed
links between two works, recorded by hand. Similarity never creates one.
Migration `0057_work_kind_keys` adds `UNIQUE (id, kind)` on `works`, the target
of the link's composite keys.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | UUID PK | |
| `type` | TEXT | `adaptation`, `remake`, `flanker` or `inspiration` |
| `from_work_id`, `from_kind` | UUID, `work_kind_enum` | FK (`work_relation_from_fk`) → `works (id, kind)`, CASCADE: the adaptation, remake, flanker or the inspired work |
| `to_work_id`, `to_kind` | UUID, `work_kind_enum` | FK (`work_relation_to_fk`) → `works (id, kind)`, CASCADE: the work it adapts, remakes, flanks or draws on |
| `source_record_id` | UUID, nullable | FK → `source_records`; a source of the first work (the services check its owner). A cited source cannot be deleted |
| `notes` | TEXT, nullable | 1–2000 characters |
| `created_at` | TIMESTAMPTZ | |

Checks: no link from a work to itself (`work_relation_self_check`); the kinds a
type joins (`work_relation_pair_check`: an adaptation joins a film to a book or
a book to a film, a remake a film to a film, a flanker a perfume to a perfume,
an inspiration any two works); an inspiration cites a source
(`work_relation_source_check`). `work_relation_pair_unique` on
`(least(from, to), greatest(from, to), type)` allows one link of a type per
pair of works, whichever way it points. Each end's kind travels in the
composite key, and a work's kind never changes, so the pair check stays true.

Each link reads from both ends (`WORK_RELATION_LABELS`,
`src/lib/catalogue/work-relations.ts`): "Adapted from" and "Adapted as",
"Remake of" and "Remade as", "Flanker of" and "Flankers", "Inspired by" and
"Inspired". Deleting a work deletes its links; removing a link keeps its
source. A book merge moves the merged book's links to the kept book, drops a
link between the two and a link the kept book already has
(`src/lib/harmonization/work-relation-merge.ts`); merges accept a key on
`works (id, kind)` as a reference to the id.

## Personal curation and holdings contracts

## Personal curation and holdings contracts

Migration `0043_shared_curation` adds `works.is_favourite BOOLEAN NOT NULL DEFAULT
false`. Shared notes/rating and `work_recommenders` keep their existing canonical
storage. Being in the catalogue expresses personal curation; it never implies
ownership, acquisition intent, reading or viewing. There is no duplicated curation
record or generic ownership flag.

`getWorkCuration` returns a snapshot fingerprint over only the personal fields and
recommendations. `updateWorkCuration` accepts sparse, strictly validated personal
edits, locks the work, checks that fingerprint and atomically updates all requested
fields/links. Stale editors and missing recommendation targets leave the previous
curation intact. These edits never change book statuses or create copies.

`works_nonbook_lifecycle_check` reserves legacy `catalogue_status`,
`acquisition_priority`, `is_rare` and `hunt_assessed_on` for books. Non-books retain
the neutral compatibility defaults (`tracked`, `none`, false, null) until the
typed acquisition model is added. The exhaustive domain capability matrix declares
which controls each kind supports; availability also checks rollout readiness.
Book mutation guards use the shared book-lifecycle capability.

`catalogue/holdings.ts` provides typed domain projections. Books reuse the existing
ownership and derived-status functions, including partial holdings and inconsistent
deaccession states. Non-book personal holdings distinguish held, lent out, stored,
missing and disposed objects; disposition excludes current ownership. Perfume
summaries distinguish bottles/samples/decants, known remaining ml and unknown
quantities; an empty retained bottle is still a container but contributes zero
liquid. Film copies distinguish physical/digital holdings; a viewing is not a copy.
Painting summaries count only explicitly personal originals, versions and
reproductions. Institutional/private/unknown ownership never becomes personal
ownership through a museum location; a personal object on loan remains owned.
Duplicate projected object IDs are rejected instead of inflating counts.

These pure projections define the contract consumed by the domain models. Their
database queries and persistent non-book holdings arrive with SLN-356/358/359;
there are no placeholder editions or generic untyped holding rows.

## Typed identifiers, source observations and uncertain dates

Migration `0042_catalogue_provenance` adds these shared value structures. It does
not rewrite historic book/person provider strings, source IDs or edition locks.

| Table | Identity and fields | Integrity |
| --- | --- | --- |
| `catalogue_identifiers` | UUID; provider, entity kind, external ID; created timestamp; one explicit work/edition/person/organization/venue FK | Unique `(provider, entity_kind, external_id)`; exactly one owner; work kind must match; namespace is immutable |
| `source_records` | UUID; same typed owner; optional identifier; provider, HTTP(S) URL, attribution; retrieval and verification timestamps; JSON source payload and SHA-256; review status, manual lock, revision; optional previous observation | Immutable observation payload and identity; one successor per observation; same owner/provider/URL/identifier across history; verification cannot precede retrieval |
| `catalogue_dates` | UUID; precision; nullable start/end civil year, month and day; approximate flag; original display label; generated lower/upper ordering bounds | Valid components, precision and range order; no year zero; index on bounds |

Identifiers are idempotently registered for their existing owner. Claiming the
same provider/kind/ID for another record is an explicit conflict, even if the
titles match. Different providers or entity kinds may reuse the same external
ID. Owner foreign keys cascade only when their catalogue record is deleted,
except venues: migration 0045 makes the venue owner FK RESTRICT, so a venue with
identifiers or source observations must be archived, not deleted.
Reparenting requires the exact audited harmonization move; deferred checks retain
identifier/source consistency when a merge transfers them in separate statements.
Merges preserve source UUIDs, payloads, locks and history in the survivor and audit.

Source JSON is a provider observation, never the canonical domain metadata store.
`recordSourceObservation` records it; `refreshSourceObservation` appends a pending
successor and leaves the previous observation intact. A refresh locks and checks
the predecessor, rejects older retrievals, manual locks and stale revisions, and
allows one competing refresh to succeed. Review edits use a revision check too.
The pure `proposeSourcedChanges` helper proposes only missing values, preserves
nonempty curated values, and reports differing or locked fields for review.
Provider-specific matching and promotion remain SLN-375–378; accepting an
observation alone does not overwrite a work.

`getCatalogueProvenance` exposes both the new records and an unchanged legacy
view of work/person `metadata_source`/`metadata_source_id` and edition
`metadata_source`/`metadata_last_fetched`/`metadata_locked`. Ambiguous historic
provider strings are not silently assigned a new namespace. New source links
reject credentials and non-HTTP protocols. Source snapshots are limited to 1 MB
through the action contract. Owner/date and identifier indexes support retrieval;
observation history uses bounded, deterministic pagination.

Date precision is `unknown`, `year`, `month`, `day` or `range`, independently of
`approximate` and the original label. Typed future domain columns reference these
values; there is no generic field-key table. A year remains year-only in storage.
The bounds are numeric ordering keys (`civil_year * 10000 + month * 100 + day`),
not dates to display as if known: 1905 has bounds 19050101–19051231 and null month
and day. Unknown dates have null bounds. A range may use partial endpoints; it is
valid when the earliest possible start does not exceed the latest possible end.
Components use proleptic Gregorian rules, civil BCE numbering and years from
-999999 through 999999, excluding zero. Historical labels remain available when
a source uses a different calendar or less precise wording. Invalid legacy years
require review rather than silent coercion. Existing book year columns remain.

Shared measurement validation keeps dimensions (mm/cm/m/in), perfume volumes
(ml/l), and film durations (s/min/h) distinct, normalizing to mm, ml and seconds.
It rejects nonfinite/nonpositive values, foreign units and ambiguous fluid ounces.
Domain models retain the specific measurement meaning and original unit as needed.

## Book enrichment

### Assertion scope contract 1 (SLN-970)

Migration `0089_claim_scope` adds nullable `scope` and `assessment` JSON to the
existing claims table. Historical rows keep null in both columns; null does
not certify a canonical baseline. Scope carries version, target kind, reviewed
text/baseline identity, languages, realization kind, component identity and
role, unresolved source anchor, and assertion relation. The existing edition
foreign key can also identify the publication embodying a scoped text.

Scope is immutable and participates in open-claim uniqueness (SHA-256 of its
canonical JSON), service deduplication, conflicts, merge and undo comparisons.
Knowledge, coverage and basis are compared and hashed separately; justification
wording is excluded. Conflicting assessments remain separate. Scoped evidence
must match any edition binding and explicit source text/component context.
Assessment records knowledge separately from decision, with coverage, basis
and justification. Unknown means no fabricated value; absence requires a
documented complete examination. Source-local unknown identity must cite the
same source observation in `claim_evidence` (checked at commit).

All contract-1 claims remain proposals or rejected/superseded history; accepting
or applying them is blocked in both the service and database. Legacy manual
edits and identity rules exclude them. The existing accepted catalogue and
owner corrections are unchanged. No inheritance, catalogue migration or
vocabulary load is implied. See `docs/ENRICHMENT_SCOPE_CONTRACT.md` for the gap
analysis, scope cases and guarded rollback plan.

Migration `0077_book_enrichment` (SLN-462) adds the tables of the book
enrichment pipeline (SLN-460): proposed values with their evidence, the approved
vocabulary, the apply log with undo, auto-accept rules, popularity snapshots and
the job queue. It reuses `source_records` for every fetched document and API
answer, and `catalogue_identifiers` for work (`entity_kind 'book'`) and edition
(`'edition'`) external IDs. It adds no external-ID table.

**Where accepted values live.** An accepted term is a row in the existing
taxonomy junction tables (`work_subjects`, `work_themes`, `work_categories`,
`work_literary_movements`, `work_attributes`, `work_keywords`, `work_art_types`,
`work_art_movements` or `custom_taxonomy_item_works`), so the library filters,
`GET /api/works`, the book page, `/taxonomy` and the suggestion engine show it.
A term is the governance record of one taxonomy item. Items without a term stay
usable by hand, and the pipeline never proposes them. `work_enrichment_values`
keeps only accepted values that have no column: setting places and numbers.
Other accepted values are written to their column (`works.original_title`,
`original_language`, `original_year`) or to `catalogue_identifiers`.

| Table | Identity and fields | Integrity |
| --- | --- | --- |
| `enrichment_vocabulary_versions` | SMALLINT `version` (from 1); approval time and URL (Pablo's approval comment), document URL, SHA-256 of the seed file, load time, notes | HTTPS links; one row per loaded seed |
| `enrichment_dimensions` | UUID; unique slug `key`, label, definition; `layer` (`identity`, `facts`, `length`, `experience`, `popularity`); `value_kind` (`term`, `terms`, `scale`, `number`, `text`, `identifier`, `place`, `person`); `entity_level` (`work`, `edition`); `provider` (identifier dimensions only); `apply_target`; taxonomy family and, for `attributes`, its category; `requires_independent_sources`, `auto_accept_eligible`, `unknown_handling` (`exclude`, `include_as_unknown`); JSON `parameters`; introduced and retired version | The kind fits the target (`APPLY_TARGET_RULES`, `src/lib/enrichment/model.ts`); a family exactly for the `taxonomy` target, work-level and applying to books; key, kind, level, provider, target and family never change; one current dimension per family and category (partial unique index, `NULLS NOT DISTINCT`) |
| `enrichment_terms` | UUID; dimension; slug `key`, label, definition, applies when, does not apply when; JSON `examples` (`{ workId }` or `{ title, author }`); `scale_value` (scale anchors); introduced and retired version, replacing term; the governed item: `custom_item_id` (FK, RESTRICT), `system_item_id` (no FK) or `work_type_id`; parent term | Exactly one item, of the dimension's family (a trigger checks a system item in the family's table, and an attribute's category); at least three examples (one anchor for a scale point); one current term per dimension and key, and per item; only its retirement changes |
| `enrichment_claims` | UUID; work, edition (edition-level dimensions), dimension; value in exactly the column of the kind (`term_id`, `number_value`, `text_value` trimmed 1–500, `place_id`, `person_id`; a scale claim sets the anchor and its value); `method` (`api`, `agent`, `human`), `confidence` 0–1 (a human claim is 1), vocabulary version; `status` (`proposed`, `accepted`, `rejected`, `superseded`), `decided_by` (`pablo`, `rule`, `check`), rule, decision time, superseding claim, `decision_reason`; run (required for `api` and `agent`), job, note, timestamps | Book only; the term is current in the claim's version and belongs to its dimension; no claim on a `none` target; value, method, run and version never change; confidence changes only while proposed; a rejection is final; one proposed claim per work, edition, dimension and value (partial unique index, `NULLS NOT DISTINCT`) |
| `claim_evidence` | UUID; claim; source record (plain key, `DEFERRABLE INITIALLY DEFERRED`); `outlet` (the record's provider); extractor version; run; `locator` `text` (excerpt, start and end offsets in code points of the stored NFC text, its SHA-256) or `payload` (excerpt and a path into the payload); excerpt SHA-256 | Never changes (R3); excerpt 1–1,000 characters; its hash matches; a payload excerpt equals `payload #>> payload_path`; a text excerpt's length equals its offsets and its text hash equals the record's `payload.textSha256`; the record belongs to the claim's book or one of its editions; unique `(claim_id, source_record_id, excerpt_sha256)` |
| `work_enrichment_values` | UUID; work, dimension, `number_value` or `place_id`, the claim that set it (unique), apply time | Book only; at commit it holds its accepted claim's value; one row per work and dimension for a number, per work, dimension and place for a place; indexes `(dimension_id, number_value, work_id)` and `(dimension_id, place_id, work_id)` |
| `enrichment_applications` | UUID; claim, work, edition, dimension, target; JSON `before` and `after` (the target's value and every claim status the apply changed); `applied_by` (`pablo`, `rule`), rule, batch, note; apply and undo times | Book only; names its claim's book, edition, dimension and target; written once, then only its undo time; index on `applied_at` (the daily cap) |
| `enrichment_auto_accept_rules` | UUID; dimension (unique); `basis` (`exact_identifier_match`, `evaluation_gate`); `enabled` (default off), minimum confidence, gold-set version, measured precision, sample size, minimum sample, gate time, approval URL, enable time | Only on an `auto_accept_eligible` dimension, and an exact-identifier rule only on identity; enabled only with Pablo's approval URL and an enable time, and a gated rule only at 95% precision or more on at least the minimum sample (R8) |
| `work_popularity_snapshots` | UUID; work, `metric`, `month` (first day), `value` (0 or more), source record (deferred key, not null) | Book only; unique `(work_id, metric, month)`; index `(metric, month)` |
| `enrichment_jobs` | UUID; work, `kind` (`identity`, `facts`, `length`, `popularity`, `research`, `extract`), `status` (`queued`, `running`, `done`, `failed`, `held`); priority (lower first, default 100), attempts, run after, lock time and worker, `held_reason` (`quota`, `rate_limited`, `budget`, `work_cost_ceiling`), last error (500 characters); JSON `payload` (reason, dimension keys, vocabulary version, outcome), `rerun`, cost; timestamps, finish time | Book only; `running` exactly when locked; `held` exactly with a reason; finished exactly when done or failed; at most one open job (`queued`, `running`, `held`) per work and kind; an index on `work_id` (migration 0078), so a work's delete or merge finds its done and failed jobs without a scan |

**Guards at commit.** Constraint triggers check, at commit, that a `proposed` or
`accepted` claim from an API or an agent has evidence (R1, R2), again when
evidence is deleted. A `human` claim is Pablo's own: without evidence it is
inserted only as `accepted` by `pablo`; inserted as `proposed`, all its evidence
cites his `storygraph_export` source records. A claim that is no longer
`accepted` keeps no value row. The two deferred source-record keys let a work
delete remove source records, claims and evidence in one statement, while a
script that deletes a cited source record fails at commit.

**Governed items.** A trigger on each of the ten system taxonomy tables refuses
deleting an item a term governs, and a governed attribute keeps its category. A
custom item's key is RESTRICT. The junction tables get no new trigger: hand
edits stay possible.

**Merges.** Harmonize merges of works, authors and places move claims through
`enrichmentMergeQueries` (`src/lib/harmonization/enrichment-merge.ts`), which
the claim and application guards allow only inside the audited merge
(`harmonization_allows_move`). Before the move, a claim that repeats an open or
accepted claim of the kept record is superseded by it, a repeated value row and
a snapshot of a month the kept book has go, and an open job joins the kept
book's open job of its kind. Evidence does not move: its source records move
with the merge. `mergeBlockers` refuses a merge of two books with different
accepted values for one single-value dimension, a merge while the merged book
has a running job, and a merge of a taxonomy item a current term governs (Pablo
retires the term first). A retired term follows its custom item to the kept
one; a system item id and an example work id keep the merged id, which readers
resolve through `harmonization_redirects`.

**Deletes.** `deleteWork` removes every enrichment row with the work, in one
statement. `deleteEdition` is one unit: it refuses while an accepted claim's
evidence all cites the edition's source records ("An accepted enrichment value
rests only on this edition's sources. Undo that value first."), otherwise it
deletes the evidence that cites them, rejects the proposals left with none
(`check`, `evidence_deleted`) and deletes the edition with its own claims.

**Identity (SLN-464).** Identity links a book to the outside records that later
stages read. Four dimensions hold the links. `wikidata_qid` is the book's
Wikidata item (`Q…`, provider `wikidata`). `open_library_work` is its Open
Library work (`OL…W`, provider `open_library`). `oclc_work` is its OCLC work ID
(digits, provider `oclc`), read only from the Wikidata item's P5331, because
OCLC has no API without a subscription. `lccn` is an edition's Library of
Congress control number (provider `lccn`) in the Library of Congress's
normalised form: no blanks, nothing from a slash on, and a hyphenated serial
padded to six digits, so `2001-12345` is stored as `2001012345`. An accepted
value is a `catalogue_identifiers` row of the book (`entity_kind 'book'`), or of
the edition for an LCCN (`'edition'`). An LCCN also fills `editions.lccn` while
the column is empty (target `edition.lccn`, the only edition column identity
writes): a column that holds another value is kept, and `after` shows it; a
locked edition is refused; undo clears the column only when the apply filled
it and it still holds the value. Every answer a value rests on is a
`source_records` row of the book or the edition (`review_status 'accepted'`),
with the fields read and the run id, and with `identifier_id` null: the
identifier reaches its answers through the claim's evidence.

The worker (`scripts/enrichment/worker.ts`, docs/01) works identity jobs in this
order. It reads the Open Library edition of each ISBN-13 (an ISBN-10 is
converted first), then the work that edition names. It reads the Wikidata items
whose P648 (Open Library ID) is that work, one query per 50 works, and the work
record's own Wikidata link. It runs a Wikidata title search, restricted to the
author's QID, only when no item came through Open Library. The rules are pure
functions in `src/lib/enrichment/identity.ts`, versioned by
`IDENTITY_RULES_VERSION`, which every claim's evidence carries. A value is exact
(confidence 1) when every path agrees: one Open Library work for every ISBN
record that lists the edition's ISBN, with a title that agrees; one Wikidata
item that names that work in its P648 and that the work names or does not
contradict; one P5331 on an exact or accepted item; one LCCN on the ISBN's
record. Author keys on the Open Library work that are none of the book's send the
work and its QID to review, unless the QID's authors (P50) name one of the
book's authors' QIDs: Open Library keeps duplicate author records, and
Durtal's keys often name the other one. A QID that differs from the accepted
one, or that another book holds, confirms nothing. One path
with no cross-link is 0.7. A title search, several candidates,
other authors, a first year after the edition's, or a value that differs from
the accepted one is 0.4. A QID or Open Library work that another book holds is
held, never proposed, and the job's `payload.outcome` names that book. An exact
claim is applied by its dimension's `exact_identifier_match` rule while Pablo
has the rule on (`--enable-identity-rules`, with his approval link), within the
daily cap of 100 exact identity applies; the sweep of a later run applies what
the cap held back, and never a value Pablo undid. Everything else waits for
Pablo: until the review inbox (SLN-470), his decisions are `IDENTITY_REVIEW`
(`src/lib/enrichment/identity-review.ts`), keyed by book slug, and every report
ends with ready entries for the books that need one.

**Research (SLN-469).** The research stage of the worker finds the pages that
later stages quote from. For each book it builds a profile from the catalogue
only (titles, authors, translators, original language; never notes, rating,
description or readings), plans its queries in three groups (base, outlets,
topics; `src/lib/enrichment/research/`), searches through Tavily and, as a
fallback, Brave Search (docs/08), keeps the results of active registry outlets
(never a blocked host or an excluded outlet), and stores the best of them
through the evidence store: one `source_records` row per page, owned by the
book, with the run id in its payload. Each search is a row in
`enrichment_costs`. It writes no claim; a finished job queues the book's
`extract` job (reason `research`). A refusal of both providers, the monthly
budget or the book's ceiling (`maxCostPerWork`, $1.50) holds the job without
an attempt.

**Extraction (SLN-469).** The extract stage reads each stored document of a
book and asks the extraction model (docs/08) which terms of the research
dimensions it states. A document that names neither one of the book's titles
nor an author's surname, as whole words, is not sent. A sent document carries
only its passages: the whole text up to 12,000 code points, else windows of
1,500 code points around each match. The code then checks every returned value:
the term is current in its dimension (R4), the excerpt occurs exactly in the
passage it names, after NFC and nothing else (R3), and it is 20 to 400 code
points long. A value that passes becomes an `agent` claim with `text` evidence:
the excerpt, its code point offsets in the stored text and the text's hash. A
dimension that requires independent sources stores a value with fewer than two
as `rejected` (`not_independent`); a later source proposes it again with all
its evidence. Each evidence row keeps the run that verified it, so undoing
that run withdraws every open claim that cites it. Nothing is applied. Every
request is a row in `enrichment_extractions`, so a document is never sent
twice with one request. A dimension's revision is the last vocabulary version
that changed it or one of its terms. A claim older than its dimension's
revision is closed (`vocabulary_changed`) when the book is extracted again,
and the worker's sweep queues each book for the research dimensions it was
never extracted for or whose revision is newer than its latest extraction.

| Table | Identity and fields | Integrity |
| --- | --- | --- |
| `enrichment_extractions` | UUID; work (FK, CASCADE), source record (FK, CASCADE), vocabulary version (FK, RESTRICT); `dimension_keys` (the dimensions asked); extractor version (prompt, model and settings); `request_sha256` (the request as sent with each asked dimension's revision, or the relevance gate's inputs with the same revisions); `status` (`not_about_work`, `answered`, `invalid_answer`); JSON `passages` (id and code point offsets); values returned and verified; JSON `failures` (dimension, term, check, the excerpt cut to 200 characters); run (required), job (FK, SET NULL); created and undo times | Book only (`book_parent_required`); one row per source record and request hash while not undone (partial unique index); verified values only on an answered row; append-only: a trigger refuses deletes (the cascades of a work or record delete pass) and every change except one undo time, the job key's SET NULL and an audited Harmonize move; indexes on work, run and job |

### Evidence store and cost meter

Migration `0078_evidence_store` (SLN-468) adds the outlet registry and the cost
ledger. An evidence document is a `source_records` row: a review or publisher
page the evidence fetcher retrieved, or a search snippet of an outlet whose
policy is `snippet_only`. Its `provider` is the outlet key, its `url` the final
URL in canonical form (`canonicalEvidenceUrl`: no fragment, no tracking
parameters), its `attribution` the outlet's name; it is `accepted`, verified at
its retrieval time, with one row per document and owner (the book, or one of its
editions). Readers recognise it by `payload.kind`.

**The evidence payload** (`src/lib/enrichment/evidence-payload.ts`) holds no
page text (R10), only hashes, keys and short metadata. SLN-969 adds optional
`quality` (profile/version, status, available and missing fields, coverage and
reasons), `identityText` (primary record identity, at most 2,000 characters),
and `sections` (role, locator, code-point start/end in the hashed NFC text).
These are present on new observations and optional for historical payloads;
no DDL migration or rewrite is needed. Remaining fields: `kind` (`evidence_page`,
`evidence_text`), `retrievedVia` (`fetch`, `search:<provider>`), `outlet`, the
`query` of a snippet; the requested, final and canonical URLs, HTTP status,
content type and charset; `rawSha256`, `rawBytes`, `rawStoredBytes`, `rawKey`
(pages); `textSha256` (the hash a text excerpt in `claim_evidence` names),
`textChars` (code points), `textBytes`, `textKey`; the page's title, byline,
publication date and language as it states them; the extractor and fetcher
versions (the extractor is Mozilla's Readability 0.6.0 on a linkedom 0.18.13
document, `src/lib/enrichment/extract.ts`: the main text, paragraphs joined by
a blank line, white space inside each collapsed); the robots.txt decision (its URL and status, the matched group and
rule, the crawl delay, the fetch time); a MinHash `fingerprint` for
syndication (R6); the run and the job. The text itself is in S3 under
`bronze/evidence/` (docs/07). A refresh of the same owner and final URL
supersedes the older row (`supersedes_id`); the old text stays, so excerpts
quoted from it still verify. Expression indexes on `payload ->> 'rawKey'` and
`payload ->> 'textKey'` serve the S3 cleanup's in-use check, and a partial index
on `url` serves reuse.

| Table | Identity and fields | Integrity |
| --- | --- | --- |
| `evidence_outlets` | Slug `key` (primary key, no dot, never a reserved provider name such as `wikidata` or `manual`), name; `domains` (lowercase host names; a domain matches itself and its subdomains); `kind` (`review`, `essay`, `publisher`, `translator`, `academic`, `press`); `language` (ISO 639-1, null for several); `weight` 0–1; `syndication_group` (outlets of one group count as one source); `fetch_policy` (`fetch`, `snippet_only`, `excluded`); terms URL, the day they were checked, a one-line note; `status` (`active`, `retired`), seed version; timestamps | `fetch` only with `terms_checked_on`; a trigger refuses a domain that is not a host name or that another active outlet lists (a retired outlet's domains are free), and a key change; an outlet is retired, never deleted (stored documents name it). Seeded from `src/lib/enrichment/outlets-seed.ts` by `scripts/enrichment/evidence.ts --outlets` |
| `enrichment_costs` | UUID; provider, operation; `status` (`reserved`, `settled`, `released`); JSON `estimated_units` and `units` (unit name to count); `estimated_cost_usd` and `cost_usd` (US dollars); price version; work (FK, SET NULL), job (FK `enrichment_jobs`, SET NULL), run; created and settled times | Book only on `work_id` (`book_parent_required`); a reserved row has no cost or units, a settled one has both, a released one no cost; append-only: a trigger refuses deletes and every change except one from `reserved` to `settled` or `released`, the foreign keys' SET NULL and an audited Harmonize move; indexes on created time, run, job and work |

**The cost meter** (`metered`, `src/lib/enrichment/meter.ts`) reserves a call's
estimated cost in its own short transaction, committed before the call: an
advisory lock, then the reservation only if this month's settled cost, plus open
reservations at their estimate, plus this estimate stay within
`ENRICHMENT_MONTHLY_CAP_USD` (and the run's limit, which only lowers the cap).
The month is the calendar month in `APP_TIMEZONE`. Past the cap, or without a
cap, or without a price row for the provider and operation
(`src/lib/enrichment/prices.ts`), the call is never made: `BudgetStop`, and the
job in hand is held (`budget`) without an attempt. The settlement records the
provider's own counts and adds the cost to `enrichment_jobs.cost`; a failed call
settles at its estimate unless it was not billed, which releases it.

## Three-Tier Model

```
                  ┌──────────────────────────┐
                  │          WORK             │
                  │  (intellectual creation)  │
                  │                           │
                  │  "Don Quixote"            │
                  │  Original language: es    │
                  │  Original year: 1605      │
                  └──────────┬───────────────┘
                             │ 1:N
              ┌──────────────┼──────────────┐
              ▼              ▼              ▼
     ┌────────────┐  ┌────────────┐  ┌────────────┐
     │  EDITION   │  │  EDITION   │  │  EDITION   │
     │ (pub. A)   │  │ (pub. B)   │  │ (pub. C)   │
     │            │  │            │  │            │
     │ Penguin    │  │ Everyman   │  │ Original   │
     │ 2003, EN   │  │ 2020, EN   │  │ 1605, ES   │
     │ ISBN: ...  │  │ ISBN: ...  │  │ ISBN: ...  │
     └──────┬─────┘  └──────┬─────┘  └────────────┘
            │ 1:N           │ 1:N
       ┌────┼────┐     ┌────┘
       ▼         ▼     ▼
  ┌─────────┐ ┌─────────┐ ┌─────────┐
  │INSTANCE │ │INSTANCE │ │INSTANCE │
  │(copy A) │ │(copy B) │ │(copy C) │
  │         │ │         │ │         │
  │Mexico   │ │eBooks   │ │Amsterdam│
  │hardcover│ │epub     │ │hardcover│
  │fine     │ │—        │ │good     │
  └─────────┘ └─────────┘ └─────────┘
```

| Tier | Table | Represents | Carries |
|---|---|---|---|
| **Work** | `works` | The abstract intellectual creation | Canonical title, original language, original year, series, status, rating |
| **Edition** | `editions` | A specific publication | ISBN, publisher, translator, language, page count, binding, dimensions, cover image |
| **Instance** | `instances` | A physical or digital copy at a location | Format, condition, acquisition details, collector flags, status, disposition |

### Why Three Tiers and Not Two

If the schema had only `books` + `instances`, you could not answer "show me all editions I own of Don Quixote" without fuzzy title matching. The `works` table provides a clean grouping key. It also correctly handles: the same ISBN existing in multiple locations (two instances of one edition), multiple translations of the same novel (multiple editions of one work), and the distinction between original publication date (work-level) and this edition's publication date (edition-level).

### Derived Ownership

Ownership status is computed from the data, never stored as a separate field. The `catalogue_status` lives on the **work** because you want or own the *work* — editions and instances are the means.

Given a work W, its editions E[], their instances I[] (excluding deaccessioned), and locations L[]:

```
  IF W.catalogue_status = 'tracked'
    → TRACKED: bibliographic record only, no acquisition intent

  IF W.catalogue_status = 'shortlisted'
    → SHORTLISTED: under consideration for acquisition
    → If instances exist: SHORTLISTED (PARTIALLY HELD)

  IF W.catalogue_status = 'wanted'
    → WANTED: actively seeking to acquire
    → If instances exist: WANTED (PARTIALLY HELD)

  IF W.catalogue_status = 'on_order'
    → ON ORDER: acquisition in progress
    → If instances exist: ON ORDER (PARTIALLY HELD)

  IF W.catalogue_status = 'accessioned'
    → Ownership derived from active instances (status != 'deaccessioned'):
      0 active instances → ACCESSIONED (NO ACTIVE COPIES)
      Physical instances only → OWNED — PHYSICAL
      Digital instances only → OWNED — DIGITAL
      Both → OWNED — PHYSICAL & DIGITAL
    → Location detail: list of locations with instance counts; a digital copy shows its linked e-book

  IF W.catalogue_status = 'deaccessioned'
    → DEACCESSIONED: all copies formally removed, record preserved
    → If active instances exist: INCONSISTENT (data integrity issue)
```

The UI renders ownership as colored location indicators. Each location has an assigned color. On the book card, small dots (or icons) light up for each location that holds an instance.

### Pages of a Work

The page rule (SLN-466) builds on the one owned rule, `ownedBookCondition` in `src/lib/catalogue/holdings.ts`: a work is owned when one of its editions has a copy that is not deaccessioned. It adds no second owned rule.

```
  Owned edition       an edition of an owned work with a copy that is not deaccessioned
                      (an e-book counts through its digital copy, with no special case)
  Usable count        a page_count from MIN_PAGES to MAX_PAGES (16 to 3000,
                      src/lib/books/enrichment.ts); other counts are left out
  Counted editions    owned work           → its owned editions          (basis owned)
                      at a location        → the editions with a copy whose
                                             status is 'available' there (basis location)
                      work not owned       → all its editions            (basis any_edition)
  Pages               the range (min, max) of the usable counts of the counted editions
  Unknown pages       no counted edition has a usable count. It never falls back to an
                      edition that is not owned, and unknown is never short
  Matches a range     one counted edition has a usable count inside the range
```

At a location the rule speaks only of works with an available copy there: "400 to 600 pages, available in Amsterdam" reads the edition of the Amsterdam copy. This is the copy rule of the recommendation API's planned `availableAt` filter (SLN-472). It differs from the library's location filter (`filter-conditions.ts`: any copy at the location that is not deaccessioned) and from a copy at hand (`atHandCopySql` in `src/lib/reading/at-hand.ts`: an available copy at the home or at any digital location).

`src/lib/enrichment/pages.ts` writes the rule once, as one SQL building block, and every reader builds on it: `pageRangeCondition({ min, max, locationId })` (the filter), `pagesUnknownCondition({ locationId })` (the works with unknown pages) and `getWorkPages(database, workIds, { locationId })` (per work: min, max, basis, and the counted editions with their count and `metadata_source`). `getWorkPages` takes the database handle as an argument, so a script reads through its own read-only session. The rule never writes `page_count`.

The reading suggestions measure a book differently on purpose: `bookPages` (`src/lib/reading/suggest/build.ts`) is the page count of the one edition to be read at the remembered home, the queued one or else the Start dialog's default.

### Status Changes From Orders

Creating an order, changing its status or deleting it re-derives the work's `catalogue_status` from all of its orders and copies (`nextCatalogueStatus()` in `src/lib/utils/order-status-sync.ts`). Orders only promote a work; they never demote an owned book:

```
  a copy that is not deaccessioned, or any order in hand
  (delivered / received / purchased / won)                → accessioned
  any open order                                          → on_order, unless already accessioned
  no open or in-hand order left, work is on_order         → status before it was ordered
                                                            (from work_status_history, else wanted)
  no open or in-hand order left, any other status         → unchanged
```

Every change is written to `work_status_history`. A deleted order is recorded as a `work.order_deleted` activity event (its own `order_status_history` rows are removed with it).

---

## Entity-Relationship Overview

```
                        ┌──────────┐
                        │  works   │
                        └────┬─────┘
                 ┌───────────┼───────────────────┐
                 │           │                   │
           work_authors  editions          work_subjects
                 │           │                   │
            ┌────┘     ┌─────┼──────┐       ┌────┘
            ▼          ▼     ▼      ▼       ▼
        authors   instances  |   edition   subjects
            │         │      |   _genres
            │    ┌────┘      |      │
            │    ▼           ▼      ▼
            │  locations   edition  genres
            │              _contri-   │
            │              butors     └─→ genres (self-ref)
            │                │
            └────────────────┘
            (edition_contributors → authors)

        ┌──────────┐    ┌──────────────┐    ┌──────────┐
        │  media   │    │  collections │    │  imports  │
        │ (work OR │    │              │    │          │
        │  author) │    │  collection_ │    │          │
        └──────────┘    │  editions    │    └──────────┘
                        └──────────────┘

        ┌──────────┐    ┌──────────────┐    ┌──────────┐
        │  tags    │    │ sub_locations │    │  series  │
        │          │    │              │    │          │
        │ edition_ │    │  → locations │    │ → works  │
        │ tags     │    └──────────────┘    └──────────┘
        └──────────┘
```

---

## Core Tables

### `works`

The abstract intellectual creation. A work exists independently of any particular edition or copy.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `title` | TEXT | NOT NULL | Canonical title of the work |
| `original_title` | TEXT | nullable; books only, trimmed, 1–500 characters (`works_original_title_check`) | The title in the original language (SLN-462). Nothing backfills it; book enrichment proposes values |
| `kind` | `work_kind_enum` | NOT NULL, default `book`; immutable; currently book-only CHECK | Stable domain identity, independent of work-type taxonomy |
| `slug` | TEXT | UNIQUE, nullable | Human-readable URL slug. Books: `{title}-by-{author}`, with `-2`, `-3`... when taken; it follows the title and primary author, so a work rename, a new primary author, an author rename or an author merge refreshes it (`src/lib/works/slug.ts`, books only). Perfumes: `{title}-by-{house}` (the house, else the brand; `{title}` with neither), with `-2`, `-3`... when taken, set at creation and unchanged by renames. Films: `{title}-by-{director}` (the first director, by name or as credited; `{title}` with none), with `-2`, `-3`... when taken, set at creation and unchanged by renames. Paintings: `{title}-by-{painter}` (the first painter, by name or as credited; `{title}` with none), with `-2`, `-3`... when taken, set at creation and unchanged by renames; paintings added before SLN-1287 keep `{title}-{uuid}`. No work of any kind takes `new`, `import` or `identify`, the fixed pages beside a work's page (`RESERVED_WORK_SLUGS`, `src/lib/catalogue/slugs.ts`); such a title gets `new-2` and on. Old slugs do not redirect |
| `original_language` | TEXT | nullable, default `'en'`; required for books and null for other domains (`works_language_domain_check`) | Language code; stored form set by trigger (see `languages`). An absent value stays absent |
| `original_year` | SMALLINT | nullable | Year of first publication |
| `description` | TEXT | nullable | Synopsis or summary |
| `series_name` | TEXT | nullable | Series title (deprecated; migrating to `series_id` FK) |
| `series_position` | TEXT | nullable | Position within series (e.g., "1", "2.5") |
| `series_id` | UUID | FK → `series.id`, nullable | Normalized series reference |
| `work_type_id` | UUID | FK → `work_types.id`, nullable | Classification of the work form |
| `is_anthology` | BOOLEAN | NOT NULL, default `false` | Whether the work is an anthology |
| `notes` | TEXT | nullable | Personal notes |
| `rating` | NUMERIC(2,1) | nullable, 0.5–5.0 in half steps (`works_rating_check`) | The work's rating: the owner's current verdict (SLN-444; was SMALLINT 1–5). Written "4" or "4.5" (`formatRating`), edited in half steps everywhere (SLN-446). Raw SQL casts it with `::float8`, since it returns numeric as a string |
| `catalogue_status` | `catalogue_status_enum` | NOT NULL, default `'tracked'` | Work-level acquisition/ownership status |
| `acquisition_priority` | `acquisition_priority_enum` | NOT NULL, default `'none'` | Urgency of acquisition intent |
| `is_rare` | BOOLEAN | NOT NULL, default `false` | Simple personal rare-book flag; independent of lifecycle/priority and instance collector flags |
| `hunt_assessed_on` | DATE | nullable; required when marked | Calendar date of the latest assessment, editable and defaulted to local today by the UI. Cleared when `is_rare` becomes false; required when true, enforced by a CHECK constraint. |
| `is_poison` | BOOLEAN | NOT NULL, default `false` | Personal warning flag, shown as "Anathema" with a skull: an explicit, transgressive work that is dangerous to recommend. Independent of every other flag. No date; the activity log records changes. |
| `goodreads_url` | TEXT | nullable | Goodreads page for the book. Stored as a canonical `https` URL on `goodreads.com` or a subdomain; validated by the app on write and again before render. Work-level, shared by all editions. |
| `storygraph_url` | TEXT | nullable | The StoryGraph page for the book. Same rules as `goodreads_url`, on `thestorygraph.com` or a subdomain. |
| `metadata_source` | TEXT | nullable | Where metadata was fetched from |
| `metadata_source_id` | TEXT | nullable | ID in the source system |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Relations**: `editions` (1:N), `workAuthors` (N:M via junction), `workSubjects` (N:M), `media` (1:N), `workRecommenders` (N:M), `workCategories` (N:M), `workLiteraryMovements` (N:M), `workThemes` (N:M), `workArtTypes` (N:M), `workArtMovements` (N:M), `workKeywords` (N:M), `workAttributes` (N:M), `statusHistory` (1:N → `work_status_history`)

---

### `editions`

A specific published form of a work. Carries all publication-level metadata.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `work_id` | UUID | FK → `works.id`, NOT NULL, CASCADE | Parent work |
| `isbn_13` | TEXT | UNIQUE, nullable | ISBN-13 |
| `isbn_10` | TEXT | UNIQUE, nullable | ISBN-10 |
| `asin` | TEXT | nullable | Amazon Standard Identification Number |
| `lccn` | TEXT | nullable | Library of Congress Control Number |
| `oclc` | TEXT | nullable | OCLC number |
| `open_library_key` | TEXT | nullable | Open Library edition key |
| `google_books_id` | TEXT | nullable | Google Books volume ID |
| `goodreads_id` | TEXT | nullable | Goodreads edition ID |
| `title` | TEXT | NOT NULL | Edition title (may differ from work title) |
| `subtitle` | TEXT | nullable | |
| `publisher` | TEXT | nullable | Original/imported publisher text; retained alongside identity links |
| `publisher_links_confirmed` | BOOLEAN | NOT NULL, default false | Protect explicit identity links (including an empty choice) from automatic matching |
| `imprint` | TEXT | nullable | Publishing imprint |
| `publication_date` | DATE | nullable | Exact publication date |
| `publication_year` | SMALLINT | nullable | Publication year |
| `publication_country` | TEXT | nullable | Country of publication |
| `edition_name` | TEXT | nullable | Named edition (e.g., "Everyman's Library") |
| `edition_number` | SMALLINT | nullable | Edition number |
| `printing_number` | SMALLINT | nullable | Print run number |
| `is_first_edition` | BOOLEAN | NOT NULL, default `false` | |
| `is_limited_edition` | BOOLEAN | NOT NULL, default `false` | |
| `limited_edition_count` | INTEGER | nullable | Total copies in limited run |
| `language` | TEXT | NOT NULL, default `'en'` | Language code; stored form set by trigger (see `languages`) |
| `is_translated` | BOOLEAN | NOT NULL, default `false` | |
| `page_count` | INTEGER | nullable | |
| `binding` | TEXT | nullable, CHECK in `BINDING_TYPES` | One of `BINDING_TYPES` (migration 0050). Source text ("Mass Market Paperback") takes its code through `normalizeBinding` (`src/lib/utils/binding.ts`); text that names no printed binding ("Kindle Edition") is not stored |
| `height_mm` | SMALLINT | nullable | |
| `width_mm` | SMALLINT | nullable | |
| `depth_mm` | SMALLINT | nullable | |
| `weight_grams` | INTEGER | nullable | |
| `illustration_type` | TEXT | nullable | Type of illustrations |
| `description` | TEXT | nullable | Edition-specific description |
| `table_of_contents` | TEXT | nullable | |
| `cover_s3_key` | TEXT | nullable | S3 key for processed cover (gold/) |
| `thumbnail_s3_key` | TEXT | nullable | S3 key for thumbnail (gold/) |
| `cover_source_url` | TEXT | nullable | Original URL cover was fetched from |
| `cover_palette` | JSONB | nullable | The cover's colour palette, the same shape as `media.color_palette`, read from the thumbnail when the cover is stored (migration `0071_cover_colors`, SLN-405) |
| `cover_color_bucket` | TEXT | nullable, check: one of `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`, `brown`, `beige`, `white`, `grey`, `black` | The named colour of the cover's dominant tone (`colorBucketOf`, `src/lib/color/color-buckets.ts`), written with the palette (`editionCoverPaletteFields`). The library's colour filter reads it |
| `metadata_source` | TEXT | nullable | `isbndb`, `google_books`, `open_library`; `phantom_canon` marks a placeholder of the old import (no ISBN, shown as "Edition not identified"); `manual` once the reader keeps a placeholder without an ISBN |
| `metadata_last_fetched` | TIMESTAMPTZ | nullable | |
| `metadata_locked` | BOOLEAN | NOT NULL, default `false` | Prevents automated overwrites |
| `notes` | TEXT | nullable | |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Relations**: `work` (N:1), `instances` (1:N), `contributors` (N:M via junction), `editionGenres` (N:M), `editionTags` (N:M), `collectionEditions` (N:M)

---

### `instances`

A physical or digital copy at a specific location. This is where ownership lives.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `edition_id` | UUID | FK → `editions.id`, NOT NULL, CASCADE | |
| `location_id` | UUID | FK → `locations.id`, NOT NULL, CASCADE | |
| `sub_location_id` | UUID | FK → `sub_locations.id`, nullable, SET NULL | |
| `format` | TEXT | nullable | See `INSTANCE_FORMATS` enum |
| `condition` | TEXT | nullable | See `INSTANCE_CONDITIONS` enum |
| `has_dust_jacket` | BOOLEAN | nullable | |
| `has_slipcase` | BOOLEAN | nullable | |
| `condition_notes` | TEXT | nullable | |
| `is_signed` | BOOLEAN | NOT NULL, default `false` | |
| `signed_by` | TEXT | nullable | |
| `inscription` | TEXT | nullable | Dedication or inscription text |
| `is_first_printing` | BOOLEAN | NOT NULL, default `false` | |
| `provenance` | TEXT | nullable | Ownership history |
| `acquisition_type` | TEXT | nullable | See `ACQUISITION_TYPES` enum |
| `acquisition_date` | DATE | nullable | |
| `acquisition_source` | TEXT | nullable | Store, person, or event |
| `acquisition_price` | NUMERIC(10,2) | nullable | |
| `acquisition_currency` | TEXT | nullable | ISO 4217 code |
| `file_size_bytes` | BIGINT | nullable | Digital file size |
| `notes` | TEXT | nullable | |
| `status` | `instance_status_enum` | NOT NULL, default `'available'` | Current status of this copy |
| `lent_to` | TEXT | nullable | |
| `lent_date` | DATE | nullable | |
| `disposition_type` | `disposition_type_enum` | nullable | How the copy was disposed of |
| `disposition_date` | DATE | nullable | When disposition occurred |
| `disposition_to` | TEXT | nullable | Recipient of disposition |
| `disposition_price` | NUMERIC(10,2) | nullable | Sale price (if sold) |
| `disposition_currency` | TEXT | nullable | ISO 4217 code |
| `disposition_notes` | TEXT | nullable | Additional disposition details |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Relations**: `edition` (N:1), `location` (N:1), `subLocation` (N:1, nullable), `statusHistory` (1:N → `instance_status_history`)

---

## Audit Trail Tables

### `work_status_history`

Audit trail for work-level catalogue status changes.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK | |
| `work_id` | UUID | FK → `works.id`, CASCADE | Parent work |
| `from_status` | `catalogue_status_enum` | nullable | Previous status (null for initial) |
| `to_status` | `catalogue_status_enum` | NOT NULL | New status |
| `changed_at` | TIMESTAMPTZ | NOT NULL, default `NOW()` | When the change occurred |
| `notes` | TEXT | nullable | Reason or context for the change |

**Relations**: `work` (N:1)

### `instance_status_history`

Audit trail for instance-level status changes.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK | |
| `instance_id` | UUID | FK → `instances.id`, CASCADE | Parent instance |
| `from_status` | `instance_status_enum` | nullable | Previous status (null for initial) |
| `to_status` | `instance_status_enum` | NOT NULL | New status |
| `changed_at` | TIMESTAMPTZ | NOT NULL, default `NOW()` | When the change occurred |
| `notes` | TEXT | nullable | Reason or context for the change |

`updateInstance` writes a row whenever an edit changes a copy's status, in the
same transaction as the edit (SLN-1125). A lend, and the change that ends a
loan, note the borrower and lending date: "Lent to Léon from 2026-10-18"
(either part may be absent; `src/lib/catalogue/loans.ts` reads it back). Ending
a loan clears the copy's `lent_to` and `lent_date`, so the history keeps them.

**Relations**: `instance` (N:1)

---

### `authors`

Canonical person identities across books, films, perfumes and paintings. Migration
`0039_shared_people_credits` retains the physical `authors` table, its UUIDs,
slugs, biographies and media; shared person APIs use the same rows. No duplicate
person table or synchronized copy is maintained. Legacy author routes and book
directories filter `person_domains.kind = 'book'`; identity pickers can find any
person so that a filmmaker who writes a book is reused.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `name` | TEXT | NOT NULL | Display name ("Gabriel Garcia Marquez") |
| `slug` | TEXT | UNIQUE, nullable | Human-readable URL slug (e.g., `gabriel-garcia-marquez`) |
| `sort_name` | TEXT | nullable | Inverted name for sorting ("Garcia Marquez, Gabriel") |
| `first_name` | TEXT | nullable | Given name |
| `last_name` | TEXT | nullable | Family name |
| `real_name` | TEXT | nullable | Birth name if using a pen name |
| `gender` | gender_enum | nullable | `'male'`, `'female'` |
| `birth_year` | SMALLINT | nullable | Civil year: negative before Christ, never 0 ("428 BC" is -428) |
| `birth_month` | SMALLINT | nullable | |
| `birth_day` | SMALLINT | nullable | |
| `birth_year_is_approximate` | BOOLEAN | default `false` | |
| `birth_year_gregorian` | SMALLINT | nullable | Gregorian calendar year, set when the stored date is in the Julian calendar and the year is certain |
| `zodiac_sign` | TEXT | nullable | Auto-computed from birth_month/birth_day (tropical Western zodiac). Values: `aries`, `taurus`, `gemini`, `cancer`, `leo`, `virgo`, `libra`, `scorpio`, `sagittarius`, `capricorn`, `aquarius`, `pisces` |
| `death_year` | SMALLINT | nullable | Civil year, as `birth_year` |
| `death_month` | SMALLINT | nullable | |
| `death_day` | SMALLINT | nullable | |
| `death_year_is_approximate` | BOOLEAN | default `false` | |
| `death_year_gregorian` | SMALLINT | nullable | Gregorian calendar year, as `birth_year_gregorian` |
| `nationality_id` | UUID | FK → `countries.id`, SET NULL | |
| `birth_place_id` | UUID | FK → `places.id`, SET NULL | Geographic place of birth |
| `death_place_id` | UUID | FK → `places.id`, SET NULL | Geographic place of death |
| `bio` | VARCHAR(10000) | nullable | |
| `photo_s3_key` | TEXT | nullable | S3 key for author photo |
| `website` | TEXT | nullable | |
| `open_library_key` | TEXT | nullable | |
| `goodreads_id` | TEXT | nullable | |
| `metadata_source` | TEXT | nullable | |
| `metadata_source_id` | TEXT | nullable | |
| `is_favourite` | BOOLEAN | NOT NULL, default `false` | Starred by the owner (migration `0061_favourites`) |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `search_text` | TEXT | GENERATED ALWAYS (stored) | `search_normalize(name, real_name, sort_name, first_name, last_name)`: accent-free, lower-case, punctuation as spaces. Used by author search only; never written by the app |

**Indexes**: `authors_birth_year_idx` (`birth_year`), `authors_search_text_trgm_idx` (GIN, `search_text gin_trgm_ops`)

**Relations**: `workAuthors` (N:M via junction), `editionContributors` (N:M), `media` (1:N), `authorContributionTypes` (N:M), `birthPlace` (N:1 → `places`), `deathPlace` (N:1 → `places`)

Shared relations: `domains` (1:N), `aliases` (1:N), `credits` (1:N → `work_credits`).
Shared creation, sparse editing, deletion and audited merges are atomic. Shared
deletion refuses credited people. The legacy book deletion action retains its
book behavior, but non-book credits restrict deletion and roll back associated
comment/activity cleanup. Distinct credit IDs survive merges; duplicate book
memberships keep the target credit and retain the source in the merge archive.
Shared edits keep the URL stable; same-name creation retries slug collisions.

Enrichment: `scripts/authors/enrich.ts` researches authors on Wikidata (Action
API, answers cached). A person is taken only when they are human (P31 Q5), the
name fits (the label or an alias is a form of the author's name, or the same
family name with fitting given names or initials), nothing the catalogue knows
contradicts them (gender, birth and death years, a book older than the person),
and there is evidence: one of the author's books among the person's works,
dates that agree, or a role that fits. Roles (pass 2, SLN-410) are the
catalogue's `author_contribution_types` (Author, Theorist, Director, Painter…)
checked against the person's Wikidata occupations and description: a fit
counts as evidence, a misfit holds the match, and among several close
candidates the medium pick is the one whose occupation fits. A day of the
month is compared in both calendars: a Julian statement whose Gregorian day is
the stored one agrees, and a missing month is the Gregorian one. The second
pass (`--scope canon`, `CANON_SCOPE_SQL`) takes the people without books who
belong to books: in the book directory, and not credited only on films,
paintings or perfumes (`work_credits`, `perfume_variant_perfumers`,
`art_object_credits`) without an edition credit. A match fills only empty columns: dates to the precision
Wikidata gives (circa and decades set the approximate flag; centuries are not
taken), the zodiac sign, gender (P21 only), nationality (the one citizenship
that is a country today, or the description's demonym), birth and death
places, birth name (Latin script), website, `open_library_key`
(`/authors/OL…A`), `goodreads_id` and `bio` (an About text from Wikidata facts,
sanitized). A year before Christ stored without its minus sign is put right;
other values that disagree are reported, never changed. Photos, posters,
backgrounds and other media are never read or written. The person is kept in
`catalogue_identifiers` (provider `wikidata`, entity kind `person`) and the
facts used in `source_records`. Decisions after research:
`src/lib/authors/enrichment-review.ts`. Rules: `src/lib/authors/enrichment.ts`.
Dry run by default; `--apply` saves the old values, identifiers and new places
for `--undo`.

### `person_domains` and `person_aliases`

`person_domains` has composite PK `(person_id, kind)`, with a cascading FK to
`authors.id` and `work_kind_enum`. Existing people receive book membership.
Legacy author inserts default to book membership; shared creation replaces this
with explicitly selected domains in the same transaction. Adding a credit adds
the corresponding domain. Removing a credit does not erase a person's domain.

`person_aliases` has composite PK `(person_id, name)` and a cascading person FK.
Names must contain 1–300 trimmed characters. Generated `search_text` uses
`search_normalize(name)` and a GIN trigram index. Shared search matches canonical
names and aliases, with domain filtering and deterministic pagination before
returning at most 100 lightweight identities; its count uses the same predicate.

### `credit_roles` and `work_credits`

`credit_roles` defines an immutable `id`, `kind`, `level` (`work` or `edition`),
display `label` and optional `legacy_role`. `(kind, level, legacy_role)` is unique.
The migration seeds book work/edition roles, film cast/crew, perfume perfumers
and creative directors, and painting painters. Historical custom book role
strings receive deterministic registered IDs, preserving all old contributions.
Triggers reject changing a role's scope or deleting a role used by book credits.

`work_credits` stores repeatable **non-book work** contributions:

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK, auto-generated |
| `work_id` | UUID | NOT NULL, FK → `works.id`, CASCADE |
| `person_id` | UUID | Nullable, FK → `authors.id`, RESTRICT |
| `role_id` | TEXT | NOT NULL, FK → `credit_roles.id`, RESTRICT |
| `credited_as` | TEXT | Nullable credited name |
| `attribution` | attribution_enum | NOT NULL, default `unspecified` |
| `characters` | TEXT[] | NOT NULL, default empty; at most 50 non-null entries |
| `notes` | TEXT | Nullable |
| `sort_order` | INTEGER | NOT NULL, nonnegative, default 0 |
| `created_at` | TIMESTAMPTZ | NOT NULL, default now |

Attribution values: `unspecified`, `confirmed`, `attributed`, `uncertain`,
`anonymous`, `unknown`. A credit requires a person, credited name, or explicit
anonymous/unknown attribution. The same person and role may occur repeatedly.
Only `film.cast` accepts character labels (each nonblank, at most 300 characters);
cast roles do not infer gender. Database triggers validate work kind and role
level. Indexes cover `(work_id, sort_order, id)`, `person_id`, and `(role_id, person_id, work_id)` (migration `0072_work_credit_role_index`, SLN-381: a collection's credited people with their work counts, such as the film directors filter).

Books continue to use the canonical junctions below; shared credit APIs adapt
them rather than duplicate their data. Ordered replacement locks the owner,
checks a snapshot for overlapping edits and writes atomically. Provided credit
IDs must already belong to that owner. A person's cross-domain credits are
unioned, ordered and paginated together.

**Search** (migration `0021_author_search`, task 0119):

- Extensions: `unaccent`, `pg_trgm` (schema `public`).
- Function `search_normalize(text) → text` (IMMUTABLE): `unaccent`, strip leftover combining marks, `lower`, collapse punctuation and whitespace to one space. "Péter Nádas" → `peter nadas`. A search sends its words as typed (`searchWords()`, `src/lib/utils/search-text.ts`: NFC, split on spaces, punctuation and symbols) and this function folds each, so a query meets the stored text in every script (SLN-1234). `normalizeSearchText()` in the same file is close to it for Latin text but strips every combining mark, so its output is compared only with its own (e-books store it as their search text), never with this function's.
- Match (`src/lib/actions/utils/author-search.ts`): every query word appears in `search_text` (any order); with typo tolerance, a word of 4+ letters may instead have `strict_word_similarity >= 0.4`, and a multi-word query may match as a whole at `>= 0.6`.
- Rank: exact name > name prefix > word prefix > all words as word prefixes > all words anywhere, plus trigram similarity.

---

## Junction Tables

### `work_authors`

Links authors to works as primary creators.

| Column | Type | Constraints |
|---|---|---|
| `work_id` | UUID | FK → `works.id`, CASCADE |
| `author_id` | UUID | FK → `authors.id`, CASCADE |
| `role` | TEXT | NOT NULL, default `'author'` |
| `sort_order` | SMALLINT | NOT NULL, default `0` |
| `id` | UUID | NOT NULL, UNIQUE, auto-generated stable credit ID |
| `credited_as` | TEXT | Nullable |
| `attribution` | attribution_enum | NOT NULL, default `unspecified` |

**PK**: `(work_id, author_id, role)`

**Lookup index**: `work_authors_author_id_idx` on `(author_id)` supports
person-to-work joins without scanning every work's credits.

Roles: `author`, `co_author`, plus registered historical roles. A trigger enforces
book/work role scope. Legacy membership edits preserve credit IDs and attribution.

### `edition_contributors`

Links contributors to editions with edition-specific roles (translator, editor, etc.).

| Column | Type | Constraints |
|---|---|---|
| `edition_id` | UUID | FK → `editions.id`, CASCADE |
| `author_id` | UUID | FK → `authors.id`, CASCADE |
| `role` | TEXT | NOT NULL |
| `sort_order` | SMALLINT | NOT NULL, default `0` |
| `id` | UUID | NOT NULL, UNIQUE, auto-generated stable credit ID |
| `credited_as` | TEXT | Nullable |
| `attribution` | attribution_enum | NOT NULL, default `unspecified` |

**PK**: `(edition_id, author_id, role)`

**Lookup index**: `edition_contributors_author_id_idx` on `(author_id)` supports
person-to-edition joins.

Roles: `translator`, `editor`, `illustrator`, `foreword`, `afterword`, `introduction`, `narrator`, `photographer`, `compiler`, `contributor`, `other`, plus registered historical roles. A trigger enforces book/edition role scope.

**Why separate from `work_authors`**: A translator is not the author of Don Quixote — Cervantes is. The translator's contribution exists only in the context of a specific edition. This separation ensures: (a) searching "books by Borges" returns books Borges *wrote*, not books he merely translated; (b) the edition detail page can show "Translated by X, Introduction by Y" distinctly from "Written by Z"; (c) the same person can be author of one work and translator of another without role confusion.

### `work_subjects`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `subject_id` | UUID FK → `subjects.id`, CASCADE |

**PK**: `(work_id, subject_id)`

**Lookup index**: `work_subjects_subject_id_idx` on `(subject_id)` supports
subject-to-work joins.

### `edition_genres`

| Column | Type |
|---|---|
| `edition_id` | UUID FK → `editions.id`, CASCADE |
| `genre_id` | UUID FK → `genres.id`, CASCADE |

**PK**: `(edition_id, genre_id)`

### `edition_tags`

| Column | Type |
|---|---|
| `edition_id` | UUID FK → `editions.id`, CASCADE |
| `tag_id` | UUID FK → `tags.id`, CASCADE |

**PK**: `(edition_id, tag_id)`

**Lookup index**: `edition_tags_tag_id_idx` on `(tag_id)` supports tag-to-edition
joins.

### `collection_editions`

| Column | Type | Constraints |
|---|---|---|
| `collection_id` | UUID | FK → `collections.id`, CASCADE |
| `edition_id` | UUID | FK → `editions.id`, CASCADE |
| `sort_order` | INTEGER | NOT NULL, default `0` |
| `added_at` | TIMESTAMPTZ | NOT NULL, auto |

**PK**: `(collection_id, edition_id)`

### `collection_works`

Whole works in a collection (SLN-362, migration `0059_collection_works`): a
film, perfume or painting, or a book collected with no edition chosen. No
placeholder edition is ever made.

| Column | Type | Constraints |
|---|---|---|
| `collection_id` | UUID | FK → `collections.id`, CASCADE |
| `work_id` | UUID | FK → `works.id`, CASCADE |
| `sort_order` | INTEGER | NOT NULL, default `0` |
| `added_at` | TIMESTAMPTZ | NOT NULL, auto |

**PK**: `(collection_id, work_id)`. Index on `work_id`.

A collection has one order across both member tables: `sort_order` runs over
editions and whole works together, and ties go by `added_at`
(`shownMembers`, `src/lib/collections/members.ts`). A book can be in a
collection as a whole book and through editions; the page then shows its
editions (the edition choice stays) and counts the book once
(`collectionCounts`, `src/lib/collections/counts.ts`). Removing the last such
edition shows the whole book again. Existing edition members are unchanged.

### `work_categories`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `category_id` | UUID FK → `book_categories.id`, CASCADE |

**PK**: `(work_id, category_id)`

### `work_literary_movements`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `literary_movement_id` | UUID FK → `literary_movements.id`, CASCADE |

**PK**: `(work_id, literary_movement_id)`

### `work_themes`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `theme_id` | UUID FK → `themes.id`, CASCADE |

**PK**: `(work_id, theme_id)`

### `work_art_types`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `art_type_id` | UUID FK → `art_types.id`, CASCADE |

**PK**: `(work_id, art_type_id)`

### `work_art_movements`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `art_movement_id` | UUID FK → `art_movements.id`, CASCADE |

**PK**: `(work_id, art_movement_id)`

**Lookup index**: `work_art_movements_art_movement_id_idx` on `(art_movement_id)`
supports movement-to-work joins.

### `work_keywords`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `keyword_id` | UUID FK → `keywords.id`, CASCADE |

**PK**: `(work_id, keyword_id)`

### `work_attributes`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `attribute_id` | UUID FK → `attributes.id`, CASCADE |

**PK**: `(work_id, attribute_id)`

### `author_contribution_types`

| Column | Type |
|---|---|
| `author_id` | UUID FK → `authors.id`, CASCADE |
| `contribution_type_id` | UUID FK → `contribution_types.id`, CASCADE |

**PK**: `(author_id, contribution_type_id)`

### `publishing_house_specialties`

| Column | Type |
|---|---|
| `publishing_house_id` | UUID FK → `publishing_houses.id`, CASCADE |
| `specialty_id` | UUID FK → `publisher_specialties.id`, CASCADE |

**PK**: `(publishing_house_id, specialty_id)`

---

## Reference Tables

### `languages`

Normalized language reference data. ISO 639-1/2/3 compliant.

**Stored language codes** (migration 0035): `editions.language` and `works.original_language` hold one form per language: the ISO 639-1 code when the language has one (`en`), otherwise ISO 639-3 (`grc`). The function `language_code(text)` resolves any code of a `languages` row (639-2 B or T: `fre`, `fra`), a regional tag (`en-US`, `en_GB`) or the English name (`English`), case-insensitively; it returns NULL for unknown values and for values that name two languages. BEFORE INSERT/UPDATE triggers on both columns store the resolved code. A value the table does not know is kept only when it already has the form of a code (2–3 lowercase letters), so a database without reference data still accepts codes; other text is rejected (`check_violation`). The app shows English names (`src/lib/utils/language.ts`).

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `iso_639_1` | VARCHAR(5) | UNIQUE |
| `iso_639_2` | VARCHAR(10) | |
| `iso_639_3` | VARCHAR(5) | |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Indexed on: `name`, `iso_639_1`. Seeded from Knowledge_Base (448 rows).

### `countries`

Normalized country/continent reference. ISO 3166 compliant.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `alpha_2` | VARCHAR(2) | UNIQUE |
| `alpha_3` | VARCHAR(3) | UNIQUE |
| `numeric_code` | SMALLINT | |
| `continent_name` | TEXT | |
| `continent_code` | VARCHAR(2) | |
| `latitude` | DOUBLE PRECISION | nullable | Geographic centroid latitude |
| `longitude` | DOUBLE PRECISION | nullable | Geographic centroid longitude |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Indexed on: `name`, `alpha_2`, `alpha_3`, `continent_name`. Seeded from Knowledge_Base (262 rows).

### `places`

Hierarchical geographic locations. Used to record birth and death places for authors (set in the author create and edit dialogs) and the address points of venues. Supports arbitrary depth (country → region → city → district → neighborhood) via a self-referential parent FK.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `name` | TEXT | NOT NULL | Short place name (e.g., "Paris") |
| `full_name` | TEXT | nullable | Precomputed full path (e.g., "Paris, Île-de-France, France") |
| `type` | TEXT | NOT NULL | `country`, `region`, `state`, `province`, `city`, `town`, `village`, `district`, `neighborhood`, `venue` (a venue's own address point, written by `createVenue`) |
| `parent_id` | UUID | FK → `places.id`, SET NULL, self-ref | Parent in hierarchy |
| `country_id` | UUID | FK → `countries.id`, SET NULL | Shortcut to country for fast filtering |
| `latitude` | DOUBLE PRECISION | nullable | |
| `longitude` | DOUBLE PRECISION | nullable | |
| `geoname_id` | INTEGER | nullable | GeoNames database ID |
| `wikidata_id` | TEXT | nullable | Wikidata entity ID (e.g., Q90 for Paris) |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Relations**: `parent` (N:1 → `places`, self-ref), `children` (1:N → `places`, self-ref), `country` (N:1 → `countries`)

Author enrichment adds birth and death places as a country → top region → place
chain. Each row is found by `wikidata_id` first, then by name, type and parent,
and a new row carries its `wikidata_id`, `country_id`, `full_name` and P625
coordinates. A birthplace that is a building is recorded as its town.

### `centuries`

Era classification for temporal context.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `label` | TEXT | UNIQUE, NOT NULL |
| `start_year` | SMALLINT | |
| `end_year` | SMALLINT | |
| `sort_order` | SMALLINT | |

Seeded from Knowledge_Base (14 values: 13th through 21st century, including cross-century spans).

### `work_types`

Classification of work forms (novel, poetry, essay, etc.).

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `description` | TEXT | nullable |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Seeded from Knowledge_Base (34 rows).

### `contribution_types`

Formalized creator roles beyond work_author and edition_contributor.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `description` | TEXT | nullable |
| `applicable_work_types` | TEXT | nullable |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Seeded from Knowledge_Base (50 rows).

### `sources`

External platforms and reference URLs.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `url` | TEXT | nullable |
| `description` | TEXT | nullable |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Seeded from Knowledge_Base (14 rows).

### `series`

Normalized book series (replaces the text `series_name` field on works).

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `title` | TEXT | NOT NULL |
| `original_title` | TEXT | nullable |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `description` | TEXT | nullable |
| `total_volumes` | SMALLINT | nullable |
| `is_complete` | BOOLEAN | default `false` |
| `is_favourite` | BOOLEAN | NOT NULL, default `false`; starred by the owner (migration `0061_favourites`) |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto |

Indexed on: `title` (GIN trigram), `slug` (B-tree). Seeded from Knowledge_Base (153 rows).

### `recommenders`

People or channels who recommended a work. Many-to-many with works via `work_recommenders`.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `url` | TEXT | nullable |
| `is_favourite` | BOOLEAN | NOT NULL, default `false`; starred by the owner (migration `0061_favourites`) |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto |

### `work_recommenders`

| Column | Type |
|---|---|
| `work_id` | UUID FK → `works.id`, CASCADE |
| `recommender_id` | UUID FK → `recommenders.id`, CASCADE |

**PK**: `(work_id, recommender_id)`

### `publishing_houses`

Migration `0040_shared_organizations` extends the existing identity row into the
shared organization root while retaining its physical table name and every
publisher UUID. Common identity fields and aliases remain in one canonical
store. The existing `kind`/`parent_id` pair is an optional book profile, not a
classification for all organizations. Shared APIs use organization terminology;
legacy publisher readers require a non-null book profile. Names are **not unique**:
unrelated organizations can share a name. Country and website distinguish them.
Existing URLs remain stable; new shared identities use a name plus UUID suffix
for deterministic collision handling under concurrent creation.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | NOT NULL; indexed, not unique |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `country` | TEXT | nullable; as written, several countries separated by `;` or `/` ("United Kingdom; United States") |
| `country_id` | UUID | FK → `countries.id`, SET NULL; the first country of `country`, matched exactly by `resolveCountry` (`src/lib/utils/countries.ts`) on save, null when the text names no country exactly (SLN-330) |
| `kind` | TEXT | Nullable book profile, default publisher: `group`, `publisher` or `imprint`; NULL for an organization without a book publishing profile |
| `parent_id` | UUID | FK → publishing_houses.id, RESTRICT; an imprint's publisher (required), a publisher's group (optional), NULL for a group and for organizations without a book profile |
| `is_favourite` | BOOLEAN | NOT NULL, default false |
| `notes` | TEXT | Personal collecting notes, nullable |
| `description` | TEXT | nullable |
| `website` | TEXT | nullable; web writes accept HTTP(S) URLs |
| `founded_year` | SMALLINT | nullable; 1000 to 2100 (`publisher_founded_year_check`). Migration `0062_publisher_founding` |
| `founded_place_id` | UUID | FK → `places.id` (ON DELETE SET NULL), nullable: the city where the house was founded |
| `search_text` | TEXT | GENERATED ALWAYS from search_normalize(name), GIN trigram index |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Three levels, as the book trade uses them (migration 0036, task 0179): a **group** owns publishers (Penguin Random House), a **publisher** owns imprints (Knopf Doubleday Publishing Group), and an **imprint** is the brand printed on the book (Vintage International). ONIX for Books keeps imprint and publisher apart; library cataloguing records the imprint. A trigger allows only imprint → publisher → group parents; types and parents may change when ownership changes, as long as the houses below still fit, and every change is logged in `publisher_hierarchy_changes`. Books stay on their imprint, so a move does not rewrite them. `publisher_family(root)` returns a house and every house below it; publisher pages, counts, the library publisher filter and `target_accepts_edition` roll up through it. The approved structure and its evidence rules live in `src/lib/publishers/taxonomy.ts` and are applied by `scripts/publishers/taxonomy.ts` (dry run by default). Sellers remain `venues`, not publisher identities.

Shared organizations (migration 0040): a museum, retailer or perfume house has
`kind = NULL` and `parent_id = NULL`; shared creation never defaults one to
publisher. Book links (`edition_publishers`, acquisition targets, specialties,
ISBN prefixes, automatic decisions) require a book profile, publisher name
matching ignores organizations without one, and a house that books use keeps its
profile. The taxonomy engine only reads houses with a profile. Shared CRUD and
audited merges are transactional; merges require compatible book profiles and
preserve roles, aliases and venue links.

Enrichment (SLN-330): `scripts/publishers/enrich.ts` researches every house with
a book profile on Wikidata (Action API, answers cached). An item is taken only
when it is a kind of publisher (an instance of a subclass of publisher or
imprint), its English label or alias is the house's name (or a close form that
the catalogue confirms), and nothing the catalogue knows contradicts it: the
country text, the publication countries of the house's books and their ISBN
registration groups. A match fills only an empty `country`, `website` and
`description` (an About text built from Wikidata facts: its description, the
founding year and the headquarters); the item is kept in
`catalogue_identifiers` (provider `wikidata`) and the facts used in
`source_records` (accepted, attribution "Wikidata (CC0)"). Rules:
`src/lib/publishers/enrichment.ts`. Dry run by default; `--apply` saves the old
values for `--undo`.

### `publisher_aliases`

Canonical organization aliases: `publisher_id` (UUID, FK → publishing_houses,
CASCADE) and `name` (TEXT, NOT NULL), composite PK. The physical legacy name is
retained. Generated `search_text = search_normalize(name)` has a GIN trigram
index. The same alias may belong to different identities; shared search presents
those choices with consistent role-filtered counts and bounded pagination.
The legacy `publisher_candidates` function considers only book profiles, so a
same-named museum cannot create an ambiguous book publisher match. Non-publishing
organization or alias edits do not rematch book editions.

### `organization_roles`

Composite PK `(organization_id, role)`; organization FK → `publishing_houses.id`,
CASCADE. Allowed roles are `perfume_house`, `brand`, `manufacturer`, `retailer`,
`production_company`, `distribution_company`, `museum`, `gallery`. A role-leading
index supports directory filters. Book roles are derived from the canonical
optional book profile, not duplicated here. An organization may have any number
of independent roles. A house or brand is not inferred to be its manufacturer or
retailer. Shared entry requires at least one explicit role; no address is required.

### `organization_venues`

Composite PK `(organization_id, venue_id, role)`, with role `operator` or `owner`.
Both foreign keys use RESTRICT: deleting an organization or venue cannot silently
discard its affiliation. An institution can operate multiple branches, and a
venue can have separate owner and operator organizations. Explicit unlinking
removes only that affiliation. This relationship does not imply original-art
custody or ownership. An `operator` link that a perfume retailer listing uses
cannot be removed (deferred constraint trigger).

### `edition_publishers`

`edition_id` (UUID, FK → editions, CASCADE) and `publisher_id` (UUID, FK → publishing_houses, RESTRICT), composite PK; publisher lookup index. Supports co-publishing and imprint associations without duplicated editions. Parent views include directly linked imprints; an imprint view does not include siblings. All counts de-duplicate edition/work IDs.

Migration 0025 adds exact matching at the database boundary for web, API and Python writes. `publisher_name_key` trims and collapses whitespace, then lowercases. Only one globally unique name/alias candidate links automatically. No fuzzy matching, inferred imprint membership, or source-text rewrites. Publisher/alias changes recompute unconfirmed links, including removing links that become ambiguous. `set_edition_publishers` locks the edition and atomically replaces links; `publisher_links_confirmed` prevents imports/rematching from altering them. The review page identifies unmatched or ambiguous nonempty source fields; missing text remains unknown.

Migration 0034 extends the matching. Names in `ignored_publisher_names` are skipped. When neither the publisher nor the imprint text identifies exactly one house, the longest `publisher_isbn_prefixes` rule that starts the edition's ISBN links it (`edition_isbn_digits` reads `isbn_13`, or `978` + the first nine digits of `isbn_10`). ISBN changes now recompute an edition's links, and rule or ignored-name changes recompute every unconfirmed edition. Name matches always win over ISBN rules.

Migration 0036 adds three rules. A name that several houses carry (Vintage in the UK, Vintage Books in the US, each with the other's spelling as an alias) links to the one whose family holds an ISBN rule for the edition. After matching, only the most specific house stays: an edition that names both Penguin and Penguin Classics links to the imprint alone. A transaction that sets `durtal.defer_publisher_refresh = 'on'` skips the per-statement recomputation and calls `refresh_all_publisher_links()` once.

Migration 0050 (task 0184) moves these rules unchanged into `edition_publisher_matches(publisher, imprint, isbn)`, which returns the houses as an array and writes nothing. `refresh_edition_publishers` stores its answer; Match calls it to show the house before it saves.

The publisher names inbox (`/publishers/review`, `src/lib/actions/publisher-names.ts`) groups unconfirmed editions without a house by publisher/imprint text (`publisher_name_key`). It suggests a house by similar name (company words, accents, punctuation and parentheses removed; aliases included) and by ISBN publisher prefix (`isbn3` ranges; linked books of exactly one house share the prefix). One decision applies to every edition with the name: link (saves an alias; an ambiguous name, or an ISBN-only suggestion, confirms each edition instead), create a house, or mark the name as not a publisher. Saving the editions' ISBN prefixes as rules is optional; it is skipped for a prefix that books of another house already use.

### `publisher_isbn_prefixes`

| Column | Type | Constraints |
|---|---|---|
| `prefix` | TEXT | PK; CHECK `^97[89][0-9]{2,10}$` (digits of GS1 prefix, group and registrant, e.g. `978159017`) |
| `publisher_id` | UUID | NOT NULL, FK → `publishing_houses.id`, CASCADE; indexed |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Edited as "ISBN prefixes" on publisher profiles (hyphens allowed on input) and saved from the inbox.

### `ignored_publisher_names`

| Column | Type | Constraints |
|---|---|---|
| `name_key` | TEXT | PK; CHECK `name_key = publisher_name_key(name)` |
| `name` | TEXT | NOT NULL; display spelling |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Publisher text that names no publisher (a distributor or a printer). Such text never matches a house; the edition's ISBN rule still applies. Restored from the inbox.

### `publisher_hierarchy_changes`

`id` (UUID PK), `publisher_id` (UUID, FK → publishing_houses, CASCADE; indexed), `old_kind`, `new_kind` (TEXT, NOT NULL), `old_parent_id`, `new_parent_id` (UUID, no FK: history), `changed_at` (TIMESTAMPTZ). A row per change of a house's type or parent, written by trigger.

### `edition_enrichments`

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `run_id` | UUID | NOT NULL; indexed; one taxonomy run |
| `edition_id` | UUID | NOT NULL, FK → `editions.id`, CASCADE; indexed |
| `field` | TEXT | NOT NULL; CHECK `imprint` or `publication_country` |
| `old_value` | TEXT | nullable |
| `new_value` | TEXT | NOT NULL |
| `source` | TEXT | NOT NULL; `open_library` or `isbn_or_place` |
| `evidence` | TEXT | NOT NULL; what the source said |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |
| `undone_at` | TIMESTAMPTZ | nullable |

Edition fields filled from a second source. An imprint is written only when Open Library names a house of the taxonomy and the edition's ISBN prefix belongs to that house's publisher (or, for divisions that share prefixes, its group), and only into an empty field. The country comes from the place of publication, or from a prefix used in one market only; existing values are never overwritten. `--undo RUN_ID` restores a run's values where they are unchanged.

### `publisher_auto_decisions`

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name_key` | TEXT | NOT NULL, UNIQUE (`publisher_name_key` of the name) |
| `name` | TEXT | NOT NULL; the source spelling |
| `action` | TEXT | NOT NULL; CHECK `alias` or `create` |
| `publisher_id` | UUID | FK → `publishing_houses.id`, SET NULL; indexed |
| `reason` | TEXT | NOT NULL; the evidence shown to the reader |
| `edition_count` | INTEGER | NOT NULL; editions that carried the name then |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |
| `undone_at` | TIMESTAMPTZ | nullable |

Log of automatic publisher decisions (`src/lib/publishers/resolution.ts`). When an edition is created, rematched or edited (publisher, imprint or ISBN), and from the inbox's "Apply safe decisions", a name without a house is decided only when it is safe:
- **alias**: exactly one house has a similar loose name, the ISBNs point at no other house, the name passes the guardrails and the edition titles match their works;
- **create**: no house is similar or related (shared two-word phrase or distinctive first word), every edition has a valid ISBN that no house uses, the name spans at most two ISBN publishers, no other new name shares its ISBN, spellings of one new name share one house, close new names are held, the name passes the guardrails and the titles match. The house gets the cleaned name ("Dedalus" for "Dedalus Limited"); the source spelling becomes its alias. At most 20 houses per 24 hours on the add-a-book path.

Guardrails hold placeholders, print-on-demand platforms, distributors and parent labels, cut-off or multi-name text, web addresses, numbers and names equal to the book's author. Automatic decisions never save ISBN rules. Undo removes the alias, or deletes the created house with its automatic links while nothing else depends on it (no confirmed links, targets, imprints, rules, specialties or added details, and not a merge survivor). A name with a logged decision, undone or not, is never decided automatically again.

### `acquisition_targets`

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK, auto |
| `work_id` | UUID | NOT NULL, FK → works, CASCADE |
| `edition_id` | UUID | nullable, FK → editions, RESTRICT |
| `publisher_id` | UUID | nullable, FK → publishing_houses, RESTRICT |
| `is_cancelled` | BOOLEAN | NOT NULL, default false |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Both optional IDs NULL means **any edition**; a publisher ID means a publisher preference; an edition ID means an exact edition. CHECK prevents both IDs being populated. Partial unique index prevents duplicate active targets, including the NULL cases. A trigger validates the edition's work; target identity is immutable. Existing targets can be removed only when no non-cancelled/non-returned orders depend on them.

**Typed targets (SLN-374).** A film, perfume or painting has targets of its own kind, never an edition or publisher one: a perfume's names a formulation (`perfume_variant_id`) and a container size (`perfume_container`, `perfume_capacity_value`, `perfume_volume_unit`); a film's a version (`film_version_id`), optionally a release of it (`film_release_id`), and a medium (`film_medium`, with an optional `film_format_label`); a painting's an object in private or unknown hands to buy (`art_object_id`) or an original or version to buy a reproduction of (`art_reproduces_object_id`). All are nullable FKs (RESTRICT); `acquisition_target_typed_check` allows one kind per row, each complete or absent. The active-target unique index adds these columns, so a book's identity is unchanged and two formulations, sizes, versions or media of one work are two targets. `book_parent_required` now runs `require_target_parent()`: an untyped target still needs a book, with the same message and constraint name. `typed_target_guard` (`validate_typed_acquisition_target()`) checks that the formulation, version, release or object belongs to the work (a harmonization merge may move the target first), refuses a museum's object ("its custody is recorded, not bought") and one you already own, and keeps the typed identity immutable. Deleting a formulation, version, release or object also deletes the targets removed from the Wanted list that name it and have no order; a target still on the list, or one an order names, stops the delete with what to do. A harmonization merge compares active targets on the same identity as the unique index, so two films or perfumes that want different versions or formulations merge.

Target state is derived, not independently stored: cancelled; received through an explicitly linked matching order or active matching copy (for a typed target: any order delivered, purchased or received); on order; otherwise wanted. Receiving another publisher's edition cannot fulfil a target. Returns or disposal of its only linked copy reopen it. Work ownership still derives from copies: owning one edition and wanting another coexist. Library Wanted/On order filters include matching acquisition targets while preserving the work's stored status.

### `acquisition_target_copies`

`target_id` UUID PK (FK → acquisition_targets, CASCADE), `instance_id` UUID NOT NULL (FK → instances, CASCADE; indexed). Introduced in migration 0026 for explicit fulfilment by a copy accessioned without an order. The trigger rejects copies of the wrong work, edition or publisher and deaccessioned copies. Moving a linked copy to an incompatible edition is rejected. Deleting or deaccessioning the copy removes its contribution to fulfilment.

### `publisher_specialties`

Publishing focus areas (e.g., "Academic Publishing", "Literary Fiction").

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Seeded from Knowledge_Base (163 rows).

---

## Taxonomy Tables

### Families, storage and applicability

`taxonomy_families` is the canonical family registry: UUID `id`, unique `name`
and `slug`, optional description/icon/color, `is_system`, optional `system_table`,
legacy `entity_level`, `hierarchical`, `sort_order` and creation timestamp.
Existing system families keep their dedicated vocabulary and junction tables.
Custom families and the new domain vocabularies use `custom_taxonomy_items`
with UUID identity, family FK, name, family-unique slug, description, color,
parent, sort order and creation timestamp. Work and edition links retain their
existing composite keys and foreign keys. No prior IDs or assignments are moved.

Custom items link to records through two junction tables
(`src/lib/db/schema/taxonomy-families.ts`):

| Table | Columns | Key |
|---|---|---|
| `custom_taxonomy_item_works` | `item_id` FK → custom_taxonomy_items, CASCADE; `work_id` FK → works, CASCADE | PK `(item_id, work_id)` |
| `custom_taxonomy_item_editions` | `item_id` FK → custom_taxonomy_items, CASCADE; `edition_id` FK → editions, CASCADE | PK `(item_id, edition_id)` |

`custom_taxonomy_item_works_work_id_idx` indexes `(work_id)` for work-to-item
joins; the primary key already supports lookups starting with `item_id`.

Migration `0041_taxonomy_applicability` adds `taxonomy_applicability`:

| Column | Type | Constraints |
|---|---|---|
| `family_id` | UUID | FK → taxonomy_families, CASCADE |
| `kind` | work_kind_enum | NOT NULL |
| `level` | TEXT | NOT NULL; valid domain/level combination required |

Composite PK `(family_id, kind, level)` and lookup index `(kind, level, family_id)`.
Every domain accepts `work`; only books accept `edition`, perfumes accept
`perfume_variant`, films accept `film_version`, and paintings accept `art_object`.
The migration backfills both the legacy declared level and actual custom links,
so a historical family used at both book levels retains both sets of assignments.
New legacy family inserts default to book applicability. Custom scope changes
are explicit; a used scope cannot be removed or silently changed.

Family management (SLN-353, `src/lib/actions/taxonomy-families.ts`):

- `createTaxonomyFamily` takes explicit scopes (at least one) and writes the
  family and exactly those scopes in one transaction; the insert trigger's
  default book scope is removed when it was not chosen. The slug is derived from
  the name (`mood`, `mood-2`) and never changes; renames keep the URL.
- `updateTaxonomyFamily` changes name, description, icon, color and, for custom
  families, hierarchy and scopes, in one transaction. System families keep their
  storage, hierarchy and scopes.
- `getTaxonomyFamilyUsage` reports the item count and, per scope, whether
  records use it (`taxonomy_scope_in_use`), so editors lock used scopes before a
  save is refused.
- `deleteTaxonomyFamily` removes a custom family with all its items only when no
  scope is in use; otherwise nothing changes and the message names the reason.
- `reorderFamilies` gives the listed families positions 0..n-1; families not
  listed (those that apply to nothing) follow, in their order.
- The directory lists families with at least one scope.
- `getTaxonomyAssignments` lists the custom-item families that apply to a work or
  book edition with its items; `searchTaxonomyItems` returns at most `limit`
  items of one family, best matches first, and whether more exist. Built-in book
  families keep their own editors; perfume notes keep their positioned editor.

Subjects, themes and keywords are shared work vocabularies. Art types and
movements retain book applicability and also apply to paintings. Book genres
and tags remain edition vocabularies. Separate built-in families are:

| Vocabulary | Domain | Levels |
|---|---|---|
| Film genres | Film | Work |
| Perfume families, accords, notes | Perfume | Work, variant |
| Painting genres | Painting | Work |
| Painting techniques, media, supports | Painting | Work, art object |

These built-ins are protected family definitions in the custom-item store.
The migration refuses to commandeer an existing name/slug that conflicts with a
new built-in. No example items or fabricated classifications are seeded.

Assignment triggers call `taxonomy_require_scope(family, kind, level)` under a
scope-row lock. All current work/edition stores enforce applicability, including
direct SQL writes. Future variant/version/art-object junctions must use this same
guard and extend the scope-in-use/deletion checks when their actual domain tables
are introduced; this foundation does not create placeholder targets.

The typed storage registry controls reads and mutations. Item edits, moves,
reordering and assignment validate family membership. Shared work/edition
assignment and multi-family book edits are atomic. Taxonomy merges use the
audited merge transaction, preserving links at every level and reparenting
children before deleting the source. Linked items and nonempty families require
reassignment/removal of their contents before deletion. Built-in family storage
and legacy level identity are immutable.

Hierarchy triggers reject same-item, ancestor cycles and cross-family parents.
An advisory transaction lock serializes concurrent hierarchy edits. Migration
preflight reports invalid historical trees without changing them. Existing
stored depths survive migration; future category/theme/literary-movement edits
maintain one-based depth across the affected subtree, including deeper trees.
New item slugs use the normalized name plus UUID, supporting Unicode-only names
and colliding transliterations. Renaming an item preserves its URL.

Legacy taxonomy pages remain book-scoped. Domain applicability queries and
assignment services support downstream domain interfaces; their distinct
taxonomy controls are delivered separately.

### `subjects`

Work-level thematic classification. Flat list.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `description` | TEXT | nullable |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Seeded from Knowledge_Base (238 rows).

### `genres`

Edition-level publishing categories. Self-referential hierarchy.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `parent_id` | UUID | FK → `genres.id`, SET NULL |
| `sort_order` | INTEGER | NOT NULL, default `0` |

### `tags`

User-defined labels applied to editions.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `color` | TEXT | nullable, hex code |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

### `book_categories`

Structured 3-level hierarchy for work classification.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `level` | SMALLINT | NOT NULL, 1–3 |
| `parent_id` | UUID | FK → `book_categories.id`, CASCADE |
| `scope_notes` | TEXT | nullable |
| `sort_order` | INTEGER | default `0` |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

**Unique**: `(parent_id, name)`. Indexed on: `name`, `slug`, `parent_id`, `level`.

Hierarchy example:
```
Level 1: Fiction
  Level 2: Literary Fiction
    Level 3: Modernist
```

Seeded from Knowledge_Base (825 rows).

### `literary_movements`

3-level hierarchy of literary movements and periods.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `level` | SMALLINT | NOT NULL, 1–3 |
| `parent_id` | UUID | FK → self, SET NULL |
| `scope_notes` | TEXT | nullable |
| `sort_order` | INTEGER | default `0` |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

**Unique**: `(parent_id, name)`. Seeded from Knowledge_Base (217 rows).

### `themes`

3-level hierarchy of thematic concerns.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `level` | SMALLINT | NOT NULL, 1–3 |
| `parent_id` | UUID | FK → self |
| `sort_order` | INTEGER | default `0` |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

**Unique**: `(parent_id, name)`. Seeded from Knowledge_Base (567 rows).

### `art_types`

Art form classification applicable to literary works.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `description` | TEXT | nullable |
| `applicable_work_types` | TEXT | nullable |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Seeded from Knowledge_Base (170 rows, filtered to literature-related types).

### `art_movements`

Art movement classification.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Seeded from Knowledge_Base (86 rows).

### `keywords`

Free-form descriptors for works.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Seeded from Knowledge_Base (287 rows).

### `attributes`

Stylistic and tonal descriptors with category grouping.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | UNIQUE, NOT NULL |
| `slug` | TEXT | UNIQUE, NOT NULL |
| `description` | TEXT | nullable |
| `category` | TEXT | nullable |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Indexed on: `name`, `category`. Seeded from Knowledge_Base (70 rows).

---

## Location & Organization Tables

### `locations`

Physical or digital storage locations.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | NOT NULL |
| `type` | TEXT | NOT NULL (`'physical'` or `'digital'`) |
| `street` | TEXT | nullable |
| `city` | TEXT | nullable |
| `region` | TEXT | nullable |
| `country` | TEXT | nullable |
| `country_code` | TEXT | nullable, ISO 3166-1 alpha-2 |
| `postal_code` | TEXT | nullable |
| `latitude` | DOUBLE PRECISION | nullable |
| `longitude` | DOUBLE PRECISION | nullable |
| `icon` | TEXT | nullable |
| `color` | TEXT | nullable |
| `sort_order` | INTEGER | NOT NULL, default `0` |
| `is_active` | BOOLEAN | NOT NULL, default `true` |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

Default locations seeded during ingestion:

| Name | Type |
|---|---|
| Mexico City | physical |
| Amsterdam | physical |
| eBooks | digital |
| Kindle | digital |
| iPad | digital |
| iPhone | digital |

### `sub_locations`

Nested subdivisions within a location (shelf, drawer, room).

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `location_id` | UUID | FK → `locations.id`, CASCADE |
| `name` | TEXT | NOT NULL |
| `sort_order` | INTEGER | NOT NULL, default `0` |

### `app_settings`

App-wide settings, one row (migration `0052_app_settings`). They apply on every device; display preferences stay in each browser's cookies (`src/lib/preferences.ts`). Read with `getAppSettings` and changed with `updateAppSettings` (`src/lib/actions/settings.ts`), from Settings → General. Before the migration runs, the app uses the defaults below.

| Column | Type | Constraints |
|---|---|---|
| `id` | BOOLEAN | PK, default `true`, CHECK `id` (only one row) |
| `new_book_status` | `catalogue_status_enum` | NOT NULL, default `'tracked'`, CHECK not `'deaccessioned'`. The status a new book starts with in the add-book wizard and Fast Track |
| `new_book_language` | TEXT | NOT NULL, default `'en'`, CHECK `^[a-z]{2,3}$`. A new book's and a new edition's language when the source gives none |
| `new_copy_location_id` | UUID | nullable, FK → `locations.id`, SET NULL. Where a new copy starts (wizard, Add copy dialog); it also sorts first in the location list. Null: pick for each copy |
| `new_copy_format` | TEXT | nullable, default `'paperback'`. An `INSTANCE_FORMATS` value; null: none |
| `new_copy_condition` | TEXT | nullable, default `'mint'`. An `INSTANCE_CONDITIONS` value; null: none |
| `home_currency` | TEXT | NOT NULL, default `'EUR'`, CHECK `^[A-Z]{3}$`. New orders start in it, orders saved without a currency get it when edited, and spending totals list it first |
| `reading_day_start_hour` | SMALLINT | NOT NULL, default `4`, CHECK 0–6 (migration `0067_reading_sessions_timer`). A session before this hour counts for the day before. Read by every writer that sets a `read_on` or defaults a reading date; a change applies to new sessions only |
| `reading_week_start` | SMALLINT | NOT NULL, default `1`, CHECK in (1, 7): Monday or Sunday. For the reading rhythm and stats |
| `reading_timer_check_minutes` | SMALLINT | NOT NULL, default `90`, CHECK 15–480. A running timer asks "Still reading?" after this much running time; past twice this, it is a forgotten timer and is never saved without an end time |
| `reading_auto_track_ebooks` | BOOLEAN | NOT NULL, default `true`. SLN-454; genuine `0087_reader_tracker_integration` generation is complete, custom assembly review and database/application pending. Permits reader auto-start after five active minutes |
| `reading_rhythm_days` | SMALLINT | nullable, CHECK 1–7 (migration `0070_reading_goals`). The days he would like to read each week; null turns the weekly rhythm off (SLN-455) |
| `reading_suggest_hide_anathema` | BOOLEAN | NOT NULL DEFAULT false (migration `0073_reading_suggestions`). On: suggestions leave out books marked Anathema; off, they show with their mark (SLN-457) |
| `reading_prediction_gate` | JSONB | nullable (migration `0073_reading_suggestions`). The predicted rating's last daily check, `{ checkedAt, on, failures, n, coverage, mae, baselineMae }` (`predictionGateSchema`). Written only by the suggestion engine, at most once in 24 hours, by one UPDATE asserting the old `checkedAt`; never a settings input (SLN-457) |
| `ebook_location_id` | UUID | nullable, FK → `locations.id`, SET NULL (migration `0076_ebook_catalogue`, SLN-490). The digital location new e-book copies go to: "eBooks" |
| `lookup_settings` | JSONB | nullable, CHECK null or `jsonb_typeof(...) = 'object'` (SLN-504; genuine `0086_reader_lookup_settings` generation complete, database/application pending). `{ v: 2, sources: [{ language, name, url }], translateTo }`; at most 50 sources, validated by `lookupSettingsSchema`. A `v: 1` value is read as `v: 2`, and one that still holds the first eight default sources gains the English ones (SLN-687). Null or obsolete content uses the default sources and English translation target. Separate settings-only reads keep this out of `getAppSettings` and the root layout payload |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto |

The migration seeds the row with the behaviour it replaces: the location the wizard picked by name (Amsterdam, else Mexico City), `tracked`, `en`, `paperback`, `mint`, `EUR`. The four reading columns are changed from Settings → Reading (`/settings/reading`).

### `collections`

User-curated groups of editions. Poster and background images are rows in `media` with `collection_id` set (migration `0029_collection_media`), managed like work images: several per type, one active, crop and adjustments. The former `cover_s3_key`, `poster_s3_key`, `poster_thumbnail_s3_key` and `background_s3_key` columns were moved into `media` and dropped by that migration. Grids and cards show the active poster; the collection page shows the active background as its banner.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `name` | TEXT | NOT NULL |
| `description` | TEXT | nullable |
| `icon` | TEXT | nullable; a Lucide icon name (PascalCase key of `lucide-react` `icons`, e.g. `BookOpen`), checked by the app on write. Shown beside the collection name. |
| `sort_order` | INTEGER | NOT NULL, default `0` |
| `is_favourite` | BOOLEAN | NOT NULL, default `false`; starred by the owner (migration `0061_favourites`) |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto |

---

## Media & Import Tables

### `media`

Images attached to works, people, collections, organizations, art objects or perfume formulations. Exactly one owner per row, each a real foreign key.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `work_id` | UUID | FK → `works.id`, CASCADE, nullable |
| `author_id` | UUID | FK → `authors.id`, CASCADE, nullable |
| `collection_id` | UUID | FK → `collections.id`, CASCADE, nullable (migration `0029_collection_media`) |
| `organization_id` | UUID | FK → `publishing_houses.id`, CASCADE, nullable (migration `0049`) |
| `art_object_id` | UUID | FK → `art_objects.id`, CASCADE, nullable (migration `0049`) |
| `perfume_variant_id` | UUID | FK → `perfume_variants.id`, CASCADE, nullable (migration `0049`) |
| `type` | TEXT | NOT NULL (`'poster'`, `'background'`, `'gallery'`; collections use poster and background; art objects and perfume formulations use poster and gallery; organizations use all three: a publishing house's logo is its poster and its banner its background, migration `0053_publisher_backgrounds`) |
| `s3_key` | TEXT | NOT NULL |
| `thumbnail_s3_key` | TEXT | nullable |
| `original_filename` | TEXT | nullable |
| `mime_type` | TEXT | nullable |
| `width` | INTEGER | nullable |
| `height` | INTEGER | nullable |
| `size_bytes` | INTEGER | nullable |
| `is_active` | BOOLEAN | NOT NULL, default `true`. For poster/background: only one active per owner+type. For gallery: always true. |
| `crop_x` | REAL | NOT NULL, default `50`. Horizontal focal-point percentage (0-100) for CSS `object-position` on the display file. |
| `crop_y` | REAL | NOT NULL, default `50`. Vertical focal-point percentage (0-100) for CSS `object-position` on the display file. |
| `crop_zoom` | REAL | NOT NULL, default `100`. Legacy CSS zoom (`transform: scale()`). A saved crop always sets it to `100`: the zoom is in the file. |
| `uncropped_s3_key` | TEXT | nullable (migration `0033_media_applied_crop`). The full-size image before the crop. Never modified. Set when `s3_key` and `thumbnail_s3_key` hold a cropped image. |
| `applied_crop` | JSONB | nullable (migration `0033_media_applied_crop`). `{ x, y, zoom, turn?, straighten? }`: the editor crop that the display files hold, relative to `uncropped_s3_key`. `turn` is a quarter turn clockwise (90, 180 or 270) and `straighten` a further -45 to 45 degrees (SLN-333); absent means 0. |
| `brightness` | REAL | NOT NULL, default `100`. Display brightness percentage (100 = unchanged; editor range 0-200). Applied as CSS `filter: brightness()`. |
| `contrast` | REAL | NOT NULL, default `100`. Display contrast percentage (100 = unchanged; editor range 0-200). Applied as CSS `filter: contrast()`. |
| `original_s3_key` | TEXT | nullable. The kept original: the colour original of an author portrait, or the full-resolution copy of a painting or art object image. |
| `processing_params` | JSONB | nullable. Monochrome processing parameters: `{ grayscale: true, contrast: number, sharpness: number, gamma: number, brightness: number }`. Author media only. |
| `color_palette` | JSONB | nullable. Extracted color palette for poster images. Contains raw Vibrant swatches (vibrant, muted, darkVibrant, darkMuted, lightVibrant, lightMuted), dominant color from sharp stats, and a post-processed `crystal` array of 3-4 colors ready for ambient rendering. Extracted at upload time via node-vibrant. |
| `color_bucket` | TEXT | nullable, check: one of the named colours (migration `0071_cover_colors`, SLN-405). The named colour of the palette's dominant tone, written with the palette (`mediaPaletteFields`). The library's colour filter reads a book's active poster's |
| `sort_order` | SMALLINT | NOT NULL, default `0` |
| `caption` | TEXT | nullable |
| `alt_text` | TEXT | nullable, 1–1000 characters. Describes the image for people who cannot see it |
| `credit` | TEXT | nullable, 1–500 characters. Creator or holder credit line |
| `license` | TEXT | nullable, 1–200 characters, such as "Public domain" or "CC BY-SA 4.0" |
| `license_url` | TEXT | nullable, HTTP(S) |
| `source_url` | TEXT | nullable, HTTP(S). Set automatically for images added from a URL |
| `source_record_id` | UUID | FK → `source_records.id`, nullable. Must belong to the same record as the image (`media_source_guard`) |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

**Check constraints**: `media_owner_check` — exactly one of the six owner columns; `media_type_check` — the owner's image types (above); `media_attribution_check` — lengths and HTTP(S) URLs. Migration `0049` stops with an error, and changes nothing, if an existing row has an unknown type or a collection gallery.

**Check constraint** `media_applied_crop_check`: `num_nonnulls(uncropped_s3_key, applied_crop) in (0, 2)` — both set, or neither.

**Indexes**: `(work_id, type, is_active)`, `(author_id, is_active)`, `(collection_id, type, is_active)`, and `(owner, type, is_active)` for each new owner.

**Domain image policy** (`src/lib/media/policy.ts`): the owner and its domain set the stored sizes and the frame. Book and film posters are portrait (1600×2400, focal crop); perfume and formulation posters are square and contained (2000×2000); painting and art object images are native and contained (4096×4096) and keep a full-resolution, metadata-free original in `original_s3_key`; backgrounds are landscape. `imagePresentation()` (`src/lib/media/presentation.ts`) turns a policy and a row into the frame ratio, fit, focal point, scale and alt text; contained frames ignore any crop, so artworks are never cut.

**One ingest path** (`src/lib/media/ingest.ts`): every upload route renders the sizes, stores the files, then records the row and makes a poster or background active in one transaction. If storing or recording fails, the files already stored are deleted again.

**Saved crops** (`src/lib/media/display.ts`): a crop on a poster or background is written into new display files at the owner's policy sizes; the uncropped image stays in `uncropped_s3_key`. A contained image (perfume, painting, art object) is never cropped. Replaced files are removed through the shared cleanup (`src/lib/s3/cleanup.ts`), which counts `uncropped_s3_key` as in use.

**Active selection**: Multiple posters/backgrounds can exist for a work, but only one is active at a time. Uploading a new poster deactivates the previous one (without deleting it). Users can switch the active poster/background or permanently delete unwanted items.

**Crop** (migration `0033_media_applied_crop`, task 0155b): the crop is in the image files, so every view shows it (cards, lists, timelines, map popups, lightboxes, thumbnails). Saving a crop in the editor (`src/lib/media/display.ts`) writes a cropped full image and thumbnail to new keys, points `s3_key` / `thumbnail_s3_key` at them, and keeps the image before the crop at `uncropped_s3_key`. The editor always crops from `uncropped_s3_key`. Reset points `s3_key` back at the uncropped image. The crop is the rectangle the editor frame shows (2:3 for posters, 16:9 for backgrounds): `cropRegion()` in `src/lib/media/crop.ts`. A turn and a straightening are written into the same files first: the image is turned, cut to the largest centred box of its shape with no empty corner (`rotatedFrame()`), then cropped. A contained image can be turned but is still never cut.

Safety rules: the uncropped image and `original_s3_key` are never modified; each new version uses fresh keys (no object is overwritten); the row is swapped in one transaction only when it is unchanged since it was read; replaced files are deleted after the swap and only when no row references them (`keysInUse` and `deleteUnusedObjects` in `src/lib/s3/cleanup.ts`, which media, collection and record deletes use too). Display settings in `image_adjustments` follow the image to its new key.

After a crop, `crop_x` / `crop_y` keep its focal point and `crop_zoom` is `100`. Views of another shape (wide banners, square avatars) then show the chosen part, and `object-position` only moves the image inside the cropped file. A crop that cuts nothing (the frame's own aspect, no zoom) writes no file. Crops saved before task 0155b as CSS framing were moved into files by `POST /api/media/apply-crops`.

**Brightness and contrast** (migration `0022_media_brightness_contrast`, task 0116): `brightness` and `contrast` work like the crop fields: CSS-only (`filter: brightness() contrast()`), edited with two sliders in the same editor, never written to S3. Every render site builds its style through `mediaImageStyle()` (`src/lib/utils/media-style.ts`), which adds the crop only when it differs from the default and the filter only when a value differs from 100. Not the same as the author monochrome `processing_params` below, which rewrites the S3 image.

**Author monochrome processing**: Every image of a person (an `authors` row: writers, translators, directors, perfumers, painters) is monochrome, whatever its type: portrait (`poster`), `background` and `gallery` (`imagePolicy`, `src/lib/media/policy.ts`). The app never serves the colour original. Images are automatically processed through a grayscale + normalization pipeline. The original color image is stored in `original_s3_key`, and the processed monochrome variant is stored in `s3_key`. Processing parameters are configurable per media item via `processing_params`, allowing per-image tuning of contrast, sharpness, gamma, and brightness. Re-processing fetches the original and applies new parameters without quality loss. It writes new files and applies the saved crop again: the new monochrome image becomes `uncropped_s3_key`. Only a person's image can be re-processed (`/api/media/reprocess-author` refuses other rows, such as paintings, which keep originals too). Images stored in colour before the rule (SLN-422) are brought over by `scripts/authors/monochrome.ts` (dry run by default; `--apply --backup FILE`; `--undo FILE`), which also points a legacy colour `authors.photo_s3_key` at a monochrome copy (the colour file stays for undo), so nothing falls back to colour when a poster image is removed, and makes that copy a poster image when the author has none.

**Color palette extraction**: For poster images (`type = 'poster'`), a color palette is extracted at upload time using node-vibrant. The multi-pass algorithm extracts six semantic swatches (Vibrant, Muted, DarkVibrant, DarkMuted, LightVibrant, LightMuted) and the dominant color via sharp stats. These are then processed through a crystal pipeline that enforces diversity (delta-E > 25 between selected colors), clamps saturation/lightness to the design language bounds (S: 12-65%, L: 18-45%), and assigns 3-4 roles (primary, secondary, accent, halo) with per-color opacity recommendations (0.08-0.18). The resulting `crystal` array drives the ambient color crystallization effect on book detail pages.

### `image_adjustments`

Shared display-only settings for stored image assets (migration `0027_shared_image_adjustments`). The table starts empty; existing media, files, crops, and defaults are unchanged.

| Column | Type | Constraints |
|---|---|---|
| `asset_key` | TEXT | PK, canonical full-image S3 key |
| `sources` | JSONB | NOT NULL, canonical app URLs for full image, thumbnail and optional Reader cover route |
| `settings` | JSONB | NOT NULL, validated exposure, brightness, contrast, saturation, grayscale, sepia and softness |
| `monochrome` | BOOLEAN | NOT NULL, default false; derived from author ownership by the server |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default now() |

Exposure uses stops (-2 to +2); brightness/contrast/saturation use 0–200% with neutral 100%; grayscale/sepia use 0–100% with neutral 0%; softness uses 0–8px with neutral 0. Author assets force grayscale 100%, saturation 100%, and sepia 0, including Reset. Color originals used by the existing author processing pipeline are not editable through this feature.

A single shared editor resolves registered assets from media, editions, author photos, venues, collections and image attachments; e-book covers are not adjusted. The app provider applies the same filter as the preview to exact asset URLs across cards, lightboxes and thumbnails. Only explicitly saved images receive rules. Preview images opt out to avoid double application. For media, existing brightness/contrast values seed the editor and are synchronized atomically on save; framed posters/backgrounds retain their crop controls. Gallery and other images receive filters without introducing unsupported cropping. Originals and extracted ambient palettes are never rewritten. Reset restores neutral display settings, not the pre-processing color original.

Collection posters, backgrounds and distinct legacy covers have separate identities. Entries are keyed by image identity rather than entity ID: replacing an image with a new S3 key starts neutral; deleting a file leaves harmless display metadata whose exact URLs no longer render. Settings are internal presentation metadata and are not baked into exported/downloaded files.

### `gallery_layouts`

Pre-computed collage grid layout specifications for gallery media on work and author detail pages. Stores the result of the layout algorithm so layouts are deterministic and do not need to be recomputed on every page view.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `entity_type` | TEXT | NOT NULL | `'work'` or `'author'` |
| `entity_id` | UUID | NOT NULL | ID of the owning work or author |
| `layout_data` | JSONB | NOT NULL | Computed `CollageLayoutData` JSON: `{ blocks: CollageBlock[] }` where each block has `columns`, `rows`, and `cells` (with `mediaId`, `row`, `col`, `rowSpan`, `colSpan`) |
| `seed` | INTEGER | NOT NULL, default `0` | Integer seed used for deterministic template selection — same seed produces the same layout |
| `image_count` | INTEGER | NOT NULL, default `0` | Number of gallery images at time of last computation; used to detect staleness |
| `container_width` | INTEGER | nullable | Pixel width of the gallery container at time of last computation; used to detect layout staleness when the container is resized |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Unique constraint**: `(entity_type, entity_id)` — one layout record per entity.

**Staleness detection**: The `image_count` field is compared against the current count of `media` rows with `type = 'gallery'` for the entity. If they differ, the layout is recomputed before rendering. The existing `seed` is reused to preserve the current visual arrangement where possible.

**Randomization**: A "Shuffle" button in the gallery UI calls `randomizeLayout()`, which generates a new random seed and recomputes the layout, storing the new result.

### `imports`

Tracks bulk import operations through the medallion pipeline. A reading history import (SLN-450) is one row: `source` is `goodreads`, `storygraph`, `durtal` (the seed CSV is a Durtal file) or `ebook_library` (the ratings and reads of the e-book library's linked books, SLN-658, made by `pnpm ebooks:reading-import`); `status` is `pending` (the preview), `completed` or `undone`. The table has no CHECK on either; `src/lib/validations/reading-import.ts` holds the lists. Its working state lives in `reading_import_rows`; the raw file in S3 is a best-effort copy, and a reading import never writes a silver key.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `source` | TEXT | NOT NULL |
| `status` | TEXT | NOT NULL, default `'pending'` |
| `s3_bronze_key` | TEXT | nullable; null when the raw file was not kept |
| `s3_silver_key` | TEXT | nullable |
| `file_name` | TEXT | nullable; the uploaded file's sanitized base name, at most 255 characters (SLN-450) |
| `total_records` | INTEGER | nullable |
| `processed_records` | INTEGER | NOT NULL, default `0` |
| `skipped_records` | INTEGER | NOT NULL, default `0` |
| `error_records` | INTEGER | NOT NULL, default `0` |
| `error_log` | JSONB | nullable |
| `started_at` | TIMESTAMPTZ | nullable |
| `completed_at` | TIMESTAMPTZ | nullable |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto |

A reading import's `error_log` is `{ missing, errors }`: what the file's columns cannot carry, and the rows the last commit could not write (row number and reason, never more than 200 characters of a cell).

### `reading_import_rows`

One data row of an uploaded reading history file (SLN-450), so an import's working state lives in Postgres. Primary key `(import_id, row_no)`; index `reading_import_rows_work_idx (work_id)`.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `import_id` | UUID | NOT NULL, FK → `imports` CASCADE | |
| `row_no` | INTEGER | NOT NULL | The file's data row number, 1 for the first row after the header |
| `data` | JSONB | NOT NULL | The parsed `ImportRow` (`src/lib/reading/import/types.ts`): everything the file carries, private notes, to-read rows and StoryGraph moods included, for Up next, notes and enrichment |
| `match` | JSONB | nullable | How the book was found, the reason, up to three candidates with scores, one duplicate verdict per reading, the section and its note |
| `decision` | TEXT | NOT NULL, default `'pending'`, CHECK in `pending`, `import`, `skip` | |
| `note_decision` | TEXT | NOT NULL, default `'pending'`, CHECK in `pending`, `import`, `skip` | His choice for the row's Goodreads private note (SLN-453, migration 0069), apart from `decision`: a row whose readings are already in Durtal can still bring its note. An upload sets `import` for rows with a note in the Exact section |
| `use_file_rating` | BOOLEAN | NOT NULL, default `false` | "Use the file's rating": the commit replaces a different book rating |
| `work_id` | UUID | nullable, FK → `works` SET NULL | The matched or chosen book; trigger `book_parent_required` |
| `written` | JSONB | nullable | What the commit wrote: each reading's outcome and id, the book rating `{ workId, before, after }`, the Goodreads identifier ids, the Up Next item, and `noteIds`, the note made from the row's private note. An `ebook_library` row also records `ratingOutcome`, `written` or `kept`: its rating is settled on its own, with or without a reading. Undo reads it. The readings' rules (a decision refused once written, the next commit) look only at the reading outcomes, the Up Next item and `ratingOutcome` (`readingsCommitted`), never at `noteIds` |

A book merge moves `work_id` like any single-column reference. Matching (`src/lib/reading/import/match.ts`) tries, in order: the Durtal work id; a reading that already has one of the row's source keys; the Goodreads Book Id (an edition's `goodreads_id` or a goodreads catalogue identifier); the id in `works.goodreads_url`; an ISBN; then title and author (`strict_word_similarity` both ways after `search_normalize`, 0.8 for likely, 0.5 for a candidate, the author's surname required for likely).

---

## Provenance Tables

### `order_groups`

A multi-book purchase has one group with its seller (`venue_id`), acquisition method, date, confirmation, URL, currency and `shipping_cost`. Its `orders` are the individual books, each retaining its own price, target, edition, receipt and status history. Shipping is held only on the group; grouped rows have null shipping and a total equal to their item price. Shared metadata changes update every member atomically. A group counts once in spending and order totals; cancelled and returned items are excluded and its shipping counts once while any paid item remains. Existing orders keep a null `group_id` and retain their previous values. No existing orders are automatically combined.

### `orders`

Tracks the acquisition pipeline for individual works — from intent to receipt. Links a work to a venue, shipping details, cost breakdown, and destination location.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `group_id` | UUID | nullable, FK → `order_groups.id`, RESTRICT | Shared multi-book purchase; null for a standalone order |
| `work_id` | UUID | FK → `works.id`, CASCADE, NOT NULL | The work being acquired |
| `acquisition_target_id` | UUID | nullable, FK → acquisition_targets, RESTRICT | Optional collecting target; database validates work, edition and copy compatibility |
| `edition_id` | UUID | FK → `editions.id`, SET NULL, nullable | Specific edition ordered (if known) |
| `instance_id` | UUID | FK → `instances.id`, SET NULL, nullable | The copy a received book order brought in (see Book orders below) |
| `film_holding_id` | UUID | FK → `film_holdings.id`, SET NULL, nullable, unique | The film copy a received typed order brought in |
| `perfume_bottle_id` | UUID | FK → `perfume_bottles.id`, SET NULL, nullable, unique | The bottle, sample or decant a received typed order brought in |
| `art_object_id` | UUID | FK → `art_objects.id`, SET NULL, nullable, unique | The object a received typed order bought, or the reproduction it brought in |
| `venue_id` | UUID | FK → `venues.id`, RESTRICT, nullable | Venue / seller from which the order was placed; archive the venue instead of deleting it |
| `acquisition_method` | `acquisition_method_enum` | NOT NULL | How the work is being acquired |
| `status` | `order_status_enum` | NOT NULL, default `'placed'` | Current stage in the acquisition pipeline |
| `order_date` | DATE | NOT NULL | Date the order was placed or acquisition initiated |
| `order_confirmation` | TEXT | nullable | Confirmation or reference number |
| `order_url` | TEXT | nullable | URL to the order page |
| `price` | NUMERIC(10,2) | nullable | Item price (before shipping) |
| `shipping_cost` | NUMERIC(10,2) | nullable | Shipping cost |
| `total_cost` | NUMERIC(10,2) | nullable | Total cost (price + shipping) |
| `currency` | TEXT | nullable | ISO 4217 currency code (e.g., `EUR`) |
| `carrier` | TEXT | nullable | Shipping carrier (e.g., `DHL`, `USPS`) |
| `tracking_number` | TEXT | nullable | Carrier tracking number |
| `tracking_url` | TEXT | nullable | Direct link to carrier tracking page |
| `shipped_date` | DATE | nullable | Date item was shipped |
| `estimated_delivery_date` | DATE | nullable | Expected arrival date |
| `actual_delivery_date` | DATE | nullable | Date the item was actually received |
| `origin_description` | TEXT | nullable | Free-text origin description (e.g., gift from person) |
| `origin_place_id` | UUID | FK → `places.id`, SET NULL, nullable | Geographic origin of the shipment |
| `destination_location_id` | UUID | FK → `locations.id`, SET NULL, nullable | Target library location |
| `destination_sub_location_id` | UUID | FK → `sub_locations.id`, SET NULL, nullable | Target shelf/drawer within location |
| `notes` | TEXT | nullable | Personal collector notes |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Relations**: `work` (N:1), `edition` (N:1), `instance` (N:1), `venue` (N:1), `originPlace` (N:1), `destinationLocation` (N:1), `destinationSubLocation` (N:1), `statusHistory` (1:N → `order_status_history`)

**Book orders.** When a book order reaches delivered, purchased or received and has no copy yet, the same write (`src/lib/catalogue/book-receipt.ts`, from `createOrder` and `updateOrderStatus`) creates its copy and sets the order's `instance_id` and `edition_id`. The copy is of the edition the order names, else of the book's only edition; with no edition or several, the change is refused until the order names one. It goes to the order's destination (with its shelf), else to the location for new copies (`app_settings.new_copy_location_id`); with neither, the change is refused. A copy at a physical location takes the new-copy format and condition from the settings, one at a digital location takes none. The copy records the receipt day, `gift` for a gift and `purchased` otherwise, and the price paid (total, else price) with its currency. A returned order deaccessions its copy (`disposition_type = 'returned'`, "Returned to the seller", with an `instance_status_history` row). Orders received before 20 October 2026 made no copy.

**Film, perfume and painting orders (SLN-374).** A non-book order needs a typed target of its work (`require_order_parent()`; an untyped one keeps the 0038 message) and has no edition or book copy. `orders_received_item_check` allows at most one of `instance_id` and the three links. When the order reaches delivered, purchased or received, the same write (`src/lib/catalogue/acquisition-receipt.ts`, from `createOrder` and `updateOrderStatus`) creates what the target names: a bottle of the formulation and size, a copy of the version, release and medium, a reproduction of the object; or it makes the bought object personal (its custody records in `art_object_whereabouts` stay as they were). The holding takes the order's destination (a physical place, or a digital one for a digital copy; any other is refused with what to change), shop, price with currency (total, else price) and delivery date. The write first asserts the order has brought nothing in, so a replayed or concurrent receipt adds nothing. `validate_target_order()` (0032 definition, book branch unchanged) checks that the link matches the target (another formulation's bottle, another version or medium, another object are refused), that a received typed order has its link, and that only a received or returned order has one. Deleting what a received order brought in is refused until the order is returned. A return marks the holding disposed ("Returned to the seller", dated). `getProvenanceStats({ kind })` totals one collection; amounts stay per currency, each order counted as its card shows it (total, else price; SLN-1485), cancelled and returned orders left out.

### `order_status_history`

Append-only audit log of every status transition for an order.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `order_id` | UUID | FK → `orders.id`, CASCADE, NOT NULL | Parent order |
| `from_status` | `order_status_enum` | nullable | Previous status (null for initial entry) |
| `to_status` | `order_status_enum` | NOT NULL | New status |
| `changed_at` | TIMESTAMPTZ | NOT NULL, auto | When the transition occurred |
| `notes` | TEXT | nullable | Optional note for this transition |

---

## Enums

### Postgres Enums (pgEnum)

These are native Postgres enum types enforced at the database level.

| pgEnum | Values |
|---|---|
| `catalogue_status_enum` | `tracked`, `shortlisted`, `wanted`, `on_order`, `accessioned`, `deaccessioned` |
| `acquisition_priority_enum` | `none`, `low`, `medium`, `high`, `urgent` |
| `instance_status_enum` | `available`, `lent_out`, `in_transit`, `in_storage`, `missing`, `damaged`, `deaccessioned` |
| `disposition_type_enum` | `sold`, `donated`, `gifted`, `traded`, `lost`, `stolen`, `destroyed`, `returned`, `expired` |
| `order_status_enum` | `placed`, `confirmed`, `processing`, `shipped`, `in_transit`, `out_for_delivery`, `delivered`, `purchased`, `received`, `bid`, `won`, `cancelled`, `returned` |
| `acquisition_method_enum` | `online_order`, `in_store_purchase`, `gift`, `digital_purchase`, `auction`, `event_purchase` |
| `venue_type_enum` | `bookshop`, `online_store`, `cafe`, `library`, `museum`, `gallery`, `auction_house`, `market`, `fair`, `publisher`, `individual`, `other` |
| `gender_enum` | `male`, `female` |

### Application-Level Enums

Defined as `const` arrays in `src/lib/types/index.ts` and enforced via Zod validation at the application layer.

| Enum | Values |
|---|---|
| `WORK_AUTHOR_ROLES` | `author`, `co_author` |
| `EDITION_CONTRIBUTOR_ROLES` | `translator`, `editor`, `illustrator`, `foreword`, `afterword`, `introduction`, `narrator`, `photographer`, `compiler`, `contributor` |
| `INSTANCE_FORMATS` | `hardcover`, `paperback`, `ebook`, `audiobook`, `pdf`, `epub`, `other` |
| `INSTANCE_CONDITIONS` | `mint`, `fine`, `very_good`, `good`, `fair`, `poor` |
| `ACQUISITION_TYPES` | `purchased`, `gift`, `inherited`, `borrowed`, `found`, `review_copy`, `other` |
| `BINDING_TYPES` | `hardcover`, `paperback`, `leather`, `cloth`, `boards`, `wrappers`, `spiral`, `saddle_stitch`, `other` |
| `LOCATION_TYPES` | `physical`, `digital` |
| `MEDIA_TYPES` | `poster`, `background`, `gallery` |

---

## Cascade Behavior

| Parent | Child | On Delete |
|---|---|---|
| `works` | `editions` | CASCADE |
| `works` | `work_status_history` | CASCADE |
| `editions` | `instances` | CASCADE |
| `instances` | `instance_status_history` | CASCADE |
| `locations` | `instances` | CASCADE |
| `sub_locations` | `instances.sub_location_id` | SET NULL |
| `works` | `work_authors` | CASCADE |
| `authors` | `work_authors` | CASCADE |
| `editions` | `edition_contributors` | CASCADE |
| `authors` | `edition_contributors` | CASCADE |
| `works` | `work_subjects` | CASCADE |
| `subjects` | `work_subjects` | CASCADE |
| `editions` | `edition_genres` | CASCADE |
| `genres` | `edition_genres` | CASCADE |
| `genres` | `genres.parent_id` | SET NULL |
| `editions` | `edition_tags` | CASCADE |
| `tags` | `edition_tags` | CASCADE |
| `collections` | `collection_editions` | CASCADE |
| `editions` | `collection_editions` | CASCADE |
| `collections` | `collection_works` | CASCADE |
| `works` | `collection_works` | CASCADE |
| `works` | `media` | CASCADE |
| `authors` | `media` | CASCADE |
| `locations` | `sub_locations` | CASCADE |
| `locations` | `app_settings.new_copy_location_id` | SET NULL |
| `works` | `work_categories` | CASCADE |
| `book_categories` | `work_categories` | CASCADE |
| `book_categories` | `book_categories.parent_id` | CASCADE |
| `works` | `work_literary_movements` | CASCADE |
| `literary_movements` | `work_literary_movements` | CASCADE |
| `literary_movements` | `literary_movements.parent_id` | CASCADE |
| `works` | `work_themes` | CASCADE |
| `themes` | `work_themes` | CASCADE |
| `themes` | `themes.parent_id` | CASCADE |
| `works` | `work_art_types` | CASCADE |
| `art_types` | `work_art_types` | CASCADE |
| `works` | `work_art_movements` | CASCADE |
| `art_movements` | `work_art_movements` | CASCADE |
| `works` | `work_keywords` | CASCADE |
| `keywords` | `work_keywords` | CASCADE |
| `works` | `work_attributes` | CASCADE |
| `attributes` | `work_attributes` | CASCADE |
| `works` | `work_recommenders` | CASCADE |
| `recommenders` | `work_recommenders` | CASCADE |
| `authors` | `author_contribution_types` | CASCADE |
| `contribution_types` | `author_contribution_types` | CASCADE |
| `publishing_houses` | `publishing_house_specialties` | CASCADE |
| `publisher_specialties` | `publishing_house_specialties` | CASCADE |
| `publishing_houses` | `publisher_isbn_prefixes` | CASCADE |
| `publishing_houses` | `publisher_auto_decisions` | SET NULL |
| `publishing_houses` | `publisher_hierarchy_changes` | CASCADE |
| `editions` | `edition_enrichments` | CASCADE |
| `countries` | `publishing_houses.country_id` | SET NULL |
| `series` | `works.series_id` | SET NULL |
| `work_types` | `works.work_type_id` | SET NULL |
| `works` | `orders` | CASCADE |
| `editions` | `orders.edition_id` | SET NULL |
| `instances` | `orders.instance_id` | SET NULL |
| `venues` | `orders.venue_id` | RESTRICT |
| `places` | `orders.origin_place_id` | SET NULL |
| `locations` | `orders.destination_location_id` | SET NULL |
| `sub_locations` | `orders.destination_sub_location_id` | SET NULL |
| `orders` | `order_status_history` | CASCADE |

---

## Table Summary

| Category | Tables | Junction Tables |
|---|---|---|
| Core three-tier | `works`, `editions`, `instances` | — |
| Audit trail | `work_status_history`, `instance_status_history` | — |
| People | `authors` | `work_authors`, `edition_contributors`, `author_contribution_types` |
| Taxonomy (edition) | `genres`, `tags` | `edition_genres`, `edition_tags` |
| Taxonomy (work) | `subjects`, `book_categories`, `literary_movements`, `themes`, `art_types`, `art_movements`, `keywords`, `attributes` | `work_subjects`, `work_categories`, `work_literary_movements`, `work_themes`, `work_art_types`, `work_art_movements`, `work_keywords`, `work_attributes` |
| Recommenders | `recommenders` | `work_recommenders` |
| Reference | `languages`, `countries`, `centuries`, `work_types`, `contribution_types`, `sources`, `series` | — |
| Publishing | `publishing_houses`, `publisher_specialties`, `publisher_isbn_prefixes`, `ignored_publisher_names`, `publisher_auto_decisions`, `publisher_hierarchy_changes`, `edition_enrichments` | `publishing_house_specialties` |
| Location | `locations`, `sub_locations` | — |
| eBooks | `ebooks`, `ebook_files`, `ebook_positions`, `ebook_annotations`, `ebook_annotation_retired_ids` (proposed), `ebook_annotation_cursors` (proposed), `ebook_ingest_runs`, `ebook_ingest_items` | — |
| Settings | `app_settings` | — |
| Organization | `collections` | `collection_editions` |
| Media | `media`, `gallery_layouts` | — |
| Import | `imports` | — |
| Provenance | `orders`, `order_status_history` | — |
| **Total** | **35 entity tables** | **17 junction tables** |

---

## Location Seed Data

Default locations seeded during ingestion:

| Name | Type | Icon | Color |
|---|---|---|---|
| Mexico City | physical | `map-pin` | `#c0a36e` |
| Amsterdam | physical | `map-pin` | `#648493` |
| eBooks | digital | `book-open` | `#76946a` |
| Kindle | digital | `tablet` | `#586e75` |
| Audiobook | digital | `headphones` | `#7d3d52` |

---

## Example Queries

**"Show me all books I own in Mexico"**:
```sql
SELECT DISTINCT w.*, e.*
FROM works w
JOIN editions e ON e.work_id = w.id
JOIN instances i ON i.edition_id = e.id
JOIN locations l ON l.id = i.location_id
WHERE l.name = 'Mexico City'
  AND w.catalogue_status = 'accessioned';
```

**"Show me all editions of Don Quixote I own"**:
```sql
SELECT e.*, l.name AS location
FROM editions e
JOIN instances i ON i.edition_id = e.id
JOIN locations l ON l.id = i.location_id
WHERE e.work_id = '{don_quixote_work_id}';
```

**"Show me all books translated by Gregory Rabassa"**:
```sql
SELECT DISTINCT w.title AS work_title, e.title AS edition_title, e.language
FROM edition_contributors ec
JOIN authors a ON a.id = ec.author_id
JOIN editions e ON e.id = ec.edition_id
JOIN works w ON w.id = e.work_id
WHERE a.name = 'Gregory Rabassa'
  AND ec.role = 'translator';
```

**"Which books do I own physically but not digitally?"**:
```sql
SELECT DISTINCT w.*, e.*
FROM works w
JOIN editions e ON e.work_id = w.id
JOIN instances i ON i.edition_id = e.id
JOIN locations l ON l.id = i.location_id
WHERE l.type = 'physical'
  AND w.id NOT IN (
    SELECT DISTINCT w2.id
    FROM works w2
    JOIN editions e2 ON e2.work_id = w2.id
    JOIN instances i2 ON i2.edition_id = e2.id
    JOIN locations l2 ON l2.id = i2.location_id
    WHERE l2.type = 'digital'
  );
```

**"What books are currently lent out?"**:
```sql
SELECT w.title, e.title AS edition, i.lent_to, i.lent_date, l.name AS from_location
FROM instances i
JOIN editions e ON e.id = i.edition_id
JOIN works w ON w.id = e.work_id
JOIN locations l ON l.id = i.location_id
WHERE i.status = 'lent_out';
```

---

## Venues Table

### `venues`

Real-world and online establishments where works are acquired, browsed, seen or experienced: bookshops, museums, galleries, perfumeries, cinemas. This is the "Places" section of the catalogue. Venues stay separate from geographic `places` and from personal storage `locations`.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, auto-generated | |
| `name` | TEXT | NOT NULL | Venue name, 1–500 characters after trim |
| `slug` | TEXT | UNIQUE, nullable | URL slug. New venues get `<name>-<uuid>` in the same write; a rename never changes it |
| `type` | `venue_type_enum` | NOT NULL | Category: `bookshop`, `online_store`, `cafe`, `library`, `museum`, `gallery`, `auction_house`, `market`, `fair`, `publisher`, `individual`, `other`, `perfumery`, `cinema` |
| `subtype` | TEXT | nullable | More specific classification (e.g. "second-hand", "academic") |
| `description` | TEXT | nullable | Description of the venue |
| `website` | TEXT | nullable | Website URL |
| `instagram_handle` | TEXT | nullable | Instagram handle |
| `social_links` | JSONB | nullable | Additional social links `{ twitter, facebook, ... }` |
| `place_id` | UUID | FK → `places.id`, nullable, SET NULL | Geographic place reference |
| `formatted_address` | TEXT | nullable | Full street address |
| `google_place_id` | TEXT | nullable | Google Places API identifier |
| `phone` | TEXT | nullable | Phone number |
| `email` | TEXT | nullable | Contact email |
| `opening_hours` | JSONB | nullable | Opening hours as Google Places gives them: `regularOpeningHours`, or its `weekdayDescriptions` and `periods` (days numbered from Sunday, 0). The venue page reads it with `openingHoursRows`. Nothing fills it yet: the create dialog does not call `/api/venues/place-details` |
| `timezone` | TEXT | nullable | IANA timezone identifier |
| `poster_s3_key` | TEXT | nullable | S3 key for venue poster image |
| `thumbnail_s3_key` | TEXT | nullable | S3 key for thumbnail image |
| `color` | TEXT | nullable | Brand/accent color for display |
| `is_favorite` | BOOLEAN | NOT NULL, default `false` | Starred by the owner. US spelling kept; the app maps it to the shared favourite (`src/lib/actions/favourites.ts`) |
| `personal_rating` | SMALLINT | nullable | Personal rating 1–5 |
| `notes` | TEXT | nullable | Personal notes |
| `specialties` | TEXT | nullable | What the venue specialises in |
| `tags` | TEXT[] | nullable | Free-form tags |
| `first_visit_date` | DATE | nullable | Date of first visit |
| `last_visit_date` | DATE | nullable | Date of most recent visit |
| `total_orders` | INTEGER | NOT NULL, default `0` | Unused, to be dropped (SLN-1307). Nothing writes or reads it; values are stale |
| `total_spent` | NUMERIC(12,2) | NOT NULL, default `0` | Unused, to be dropped (SLN-1307). Nothing writes or reads it; values are stale |
| `last_order_date` | DATE | nullable | Unused, to be dropped (SLN-1307). Nothing writes or reads it; values are stale |
| `archived_at` | TIMESTAMPTZ | nullable | Set when archived. Archived venues leave default lists and counts but keep their URL and history |
| `search_text` | TEXT | GENERATED, STORED | `search_normalize(name + formatted_address)`; trigram GIN index `venues_search_idx` |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Relations**: `place` (N:1 → `places`, optional); organizations through `organization_venues`; perfume retailer listings through `perfume_retailer_links.venue_id`.

**Order totals**: a venue's orders are counted and summed live from `orders` (the venue page, /provenance). The three total columns above are kept only so a rollback never meets a schema without them: no Drizzle read names them (`WITHOUT_VENUE_TOTALS`, `src/lib/catalogue/venue-totals.ts`), a Harmonize merge neither offers nor rewrites them, and an export still carries them as stored until the interchange format drops them. Drizzle still names them in a venue insert, so the release that removes them from the schema is the one that drops them.

**Enum `venue_type_enum`**: `bookshop`, `online_store`, `cafe`, `library`, `museum`, `gallery`, `auction_house`, `market`, `fair`, `publisher`, `individual`, `other`, `perfumery`, `cinema`. The TypeScript source is `VENUE_TYPES` in `src/lib/catalogue/venues.ts`.

**Rules (migration 0045)**:

- The trigger `venue_write_guard` rejects a blank or over-long name, a rating outside 1–5 and a last visit before the first visit. The migration stops with an error, and changes nothing, if an existing venue breaks these rules.
- Deletion is blocked when orders, identifiers, source observations or artwork location history reference the venue (RESTRICT and `venue_delete_guard`). Use archive and restore instead. A deleted venue's images are removed after commit unless another row still uses them (`src/lib/s3/cleanup.ts`).
- Online establishments need no address or place. Coordinates without a `place_id` create an `address` place in the same atomic write.
- Create, edit and search inputs are validated with Zod (`src/lib/validations/venues.ts`). Results and counts share one filter builder, so they cannot disagree.

---

## eBooks (SLN-490)

The e-book catalogue (the e-book epic, SLN-489). An e-book is one text in one or
more files. Linked, it **is** a digital copy: `ebooks.instance_id` names the copy,
and its edition and work come through the copy (`instance_id` → `instances.edition_id`
→ `editions.work_id`). An e-book links only to a copy of a book. A copy that is
deleted or merged away sends its e-book back to review; its files are never lost.
Migration `0075_ebook_library_guards` renamed the old e-book library's digital
location to "eBooks" in place (its copies stay), or made one, after checking that
the old library's tables and the copies' links to it were empty; migration
`0076_ebook_catalogue` added these tables and dropped the old ones. Reads live in
`src/lib/ebooks/queries.ts`; formats in `src/lib/ebooks/formats.ts`.

A file belongs to exactly one e-book, so nothing can point at another e-book's
file (`0080_ebook_constraints`, SLN-518): `ebook_files` is UNIQUE (`id`, `ebook_id`)
(`ebook_files_id_ebook_unique`), and the preferred file, a position and an annotation
each reference that pair with their own e-book's id. The routes and services check
the same; these keys are the backstop under them. A refused row answers SQLSTATE
`23503` with the key's name.

### Reader integration migration inventory

The existing migration history through `0081_ebook_ingest` stays byte for byte
unchanged. This isolated source proposal includes genuinely generated SQL,
snapshots and journal entries through `0088_ebook_upload`. Generation is complete;
custom SQL is reconciled separately from Drizzle metadata. The 0082 assembly and
0083 assembly proposal have source review approval. Raw-output and full assembly
review of 0084–0088, disposable database rehearsal, backup and live application
remain pending. File presence or source approval does not prove an installed schema.

| Slot | Source in this proposal | Generation/custom SQL/application |
|---|---|---|
| 0082 | `0082_ebook_matching`; matching declarations and reviewed manual guards | Genuine metadata; accepted source assembly, database/application pending |
| 0083 | `0083_ebook_annotations_search`; annotation/retirement/cursor declarations | Genuine metadata; approved source assembly proposal with locked quote refusal, locator validator, lifecycle guards and backfills; database/application pending |
| 0084 | `0084_ebook_library`; existing `title_sort` plus natural-sort functions/backfill and four indexes | Genuine metadata; custom assembly proposed, raw/full assembly review and database/application pending |
| 0085 | `0085_reader_preferences`; device-class and optional-book preference scopes | Genuine metadata; generated SQL only, raw/full chain review and database/application pending |
| 0086 | `0086_reader_lookup_settings`; nullable `app_settings.lookup_settings` and object check | Genuine metadata; generated SQL only, raw/full chain review and database/application pending |
| 0087 | `0087_reader_tracker_integration`; tracker receipts, auto-track setting and note annotation FK | Genuine metadata; tracker/deferred-quote/Undo custom assembly proposed, raw/full assembly review and database/application pending |
| 0088 | `0088_ebook_upload`; upload capacity/operations, constraints and indexes | Genuine metadata; immutable identity/history and four ALWAYS trigger settings reconciled in proposed custom assembly, raw/full assembly review and database/application pending |

The 0083 migration begins with a separate annotation table write lock, then a
fresh Read Committed check that refuses every existing `style = 'quote'` row,
including deleted quote tombstones, before annotation DDL/checks/updates/UUID work.
No old quote association or binding epoch is guessed. Recheck under that lock in
the reviewed backup/apply operation and hold it on the same connection through the
whole migration transaction's commit or rollback. Serialized migration jobs and
one transaction across the chain avoid an application-write gap before 0087 installs
the real `reading_notes.ebook_annotation_id` FK and composed quote contract.

The combined disposable checks remain coordinator work. This proposal does not
register migration 0089 or repair missing installed schemas by silently inventing
client defaults. Reader preference read failures surface before opening the book.

### `ebooks`

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `title` | TEXT | NOT NULL | |
| `title_sort` | TEXT | nullable | Existing nullable column since 0081; database-owned natural-key functions/backfill/indexes proposed in 0084 (SLN-497): `search_normalize`, one article removed for the declared language, each integer encoded as a ten-digit significant-length prefix, colon and value padded to at least six digits. Leading-zero spellings tie; larger integers never truncate. Ordered with `COLLATE "C"` and `id` as tie-breaker |
| `subtitle` | TEXT | nullable | |
| `authors` | TEXT[] | NOT NULL, default `{}` | Natural order: "Jorge Luis Borges" |
| `author_sort` | TEXT | nullable | |
| `language` | TEXT | nullable | ISO 639-1 where one exists, else 639-2/3: the file's declared language |
| `isbns` | TEXT[] | NOT NULL, default `{}`, GIN index | Valid ISBN-13s only, canonical |
| `identifiers` | JSONB | NOT NULL, default `{}` | Other ids (asin, goodreads, google, openlibrary, oclc, doi, uuid), each a list of strings |
| `series`, `series_index`, `publisher`, `published_year`, `description` | | nullable | `published_year` null when unknown |
| `cover_key` | TEXT | nullable | The preferred file's derived cover; an S3 key in `KEY_COLUMNS` |
| `preferred_file_id` | UUID | nullable, FK → `ebook_files.id`, SET NULL; FK (`preferred_file_id`, `id`) → `ebook_files` (`id`, `ebook_id`), SET NULL (`preferred_file_id`) (`ebooks_preferred_file_ebook_fk`) | The file the reader opens first: one of this e-book's own files |
| `instance_id` | UUID | nullable, UNIQUE, FK → `instances.id`, SET NULL | The digital copy this e-book is |
| `match_state` | TEXT | NOT NULL, default `'pending'`, CHECK in (`pending`, `linked`, `standalone`, `excluded`) | `linked` exactly when `instance_id` is set (CHECK `ebooks_linked_check`) |
| `match_method` | TEXT | nullable, CHECK in (`isbn`, `identifier`, `score`, `manual`, `accession`) (`ebooks_match_method_check`) | |
| `match_probability` | REAL | nullable, finite 0–1; rejects NaN and either infinity (SLN-495; genuine 0082 with reviewed source assembly, database/application pending) | Existing invalid values must be explicitly reconciled before migration; preflight refuses them |
| `matched_at` | TIMESTAMPTZ | nullable | |
| `match_tier` | TEXT | nullable, allowed review tiers; null when not pending | SLN-495; genuine `0082_ebook_matching` with reviewed source assembly, database/application pending |
| `match_fingerprint` | TEXT | nullable, lowercase SHA-256 | Bibliographic metadata and file checksums only; excludes decision state |
| `match_model_version` | INTEGER | nullable, positive | Records the model even for zero-candidate classifications; repeat/resume can prove matching is current (SLN-495 amended declaration, genuine generation complete; database/application pending) |
| `duplicate_of_id` | UUID | nullable, FK → `ebooks.id`, SET NULL; no self-reference | Present only for a pending duplicate proposal; deletion of its target clears the obsolete tier |
| `link_written` | JSONB | nullable object | Versioned operation identity and exact before/after link/accession receipt for guarded undo |
| `exclusion_reason` | TEXT | nullable, `duplicate`, `not_a_book`, `other`; present exactly when excluded | Existing exclusions backfill to `other`, never inferred from a tier |
| `import_source` | TEXT | NOT NULL, CHECK in (`folder`, `upload`) (`ebooks_import_source_check`) | |
| `import_ref` | TEXT | nullable | A sidecar `metadata.opf` uuid; UNIQUE (`import_source`, `import_ref`) where set |
| `search_text` | TEXT | NOT NULL, default `''` | Trigram index `ebooks_search_text_trgm_idx` |
| `created_at`, `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

`match_state`: `pending`, no decision yet; `linked`, a copy is set; `standalone`, kept
as an e-book without a book record (readable, not catalogued); `excluded`, not a
book, a duplicate or junk, hidden and never deleted.

Triggers (custom SQL in migration `0076_ebook_catalogue`):

- `ebook_book_instance_required` (BEFORE INSERT OR UPDATE OF `instance_id`,
  function `require_ebook_book_instance()`): a copy must belong to a work of kind
  `book`, else SQLSTATE `23514`, constraint `ebook_book_instance`, "An eBook can
  only be a copy of a book". The e-book form of `book_parent_required`.
- `ebook_copy_removed` (BEFORE UPDATE OF `instance_id`, function
  `ebook_copy_removed()`): when the copy goes (the foreign key's SET NULL) while
  the e-book is `linked`, it becomes `pending` and loses `match_method`,
  `match_probability` and `matched_at`.

`ebooks_preferred_file_ebook_fk` is custom SQL in migration `0080_ebook_constraints`:
Drizzle cannot declare a SET NULL that clears one column of a composite key (it needs
PostgreSQL 15 or later). The schema's single-column key stays; both clear
`preferred_file_id` when the file is deleted, and the e-book stays.

### `ebook_match_candidates` (0082 source assembly; database/application pending)

Up to three proposals for a pending e-book: `id` UUID PK; `ebook_id` FK CASCADE;
`rank` SMALLINT 1–3, UNIQUE (`ebook_id`, `rank`); `work_id` book FK CASCADE;
nullable `edition_id` and `instance_id` FKs SET NULL; `edition_rule` in
`isbn_edition`, `fill_copy`, `new_isbn_edition`, `placeholder_copy`, `new_edition`.
`probability`, `weight_bits`, and nullable `margin_bits` are finite REAL values:
NaN and either infinity are explicitly rejected; probability is 0–1 and only
rank 1 may have a margin. `reasons` is a JSONB array of `{code,text}`, `flags` an
allowed TEXT array, `model_version` a positive INTEGER, `created_at` TIMESTAMPTZ.
The proposed 0082 assembly adds `book_parent_required` and candidate-reference
triggers: a copy must have its edition and both must belong to the proposed book.
Deletion of an edition may clear both proposal references. The exact custom SQL
is retained in `src/lib/db/migration-proposals/0082_ebook_matching.manual.sql` as
custom source evidence and reconciled in the reviewed genuine 0082 source assembly.
Database/application checks remain pending. Linking clears candidates and the review tier.
Parent-side triggers invalidate proposals on edition-work or copy-edition
reparenting. Candidate validation locks its parents FOR SHARE so concurrent
non-key reparenting cannot commit a stale proposal. An instance without its
edition is rejected; edition deletion may clear both references atomically.
Deleting a linked copy also clears obsolete link provenance and review state.

An ebook link is its digital instance at an active digital location. Automatic
creation uses `app_settings.ebook_location_id`; explicitly selected existing
copies and explicit new-copy destinations may use another active digital
location. Every new-copy destination is checked against the loader's active
digital locations, including a location-only choice. Linking preserves work status.
Accession creates a book work and edition with `metadata_source='ebook'`, leaves
original year unknown, and records accessioned status and available-copy history.
Undo checks the exact operation identity, row state and dependencies in its write
transaction; it retains edited/referenced rows and always preserves file objects.
Restore of Keep or Set aside reclassifies without automatically linking.

Migration `0084_ebook_library` has genuine metadata and four generated indexes.
The isolated custom assembly proposal remains under source review, with database
rehearsal/application pending. The nullable text `title_sort` column already exists
since 0081; 0084 adds no column. Its custom SQL defines immutable
`ebook_title_sort(title, language)`
and the before-insert/title-or-language-update trigger `ebook_title_sort_set`,
then backfills every row. Unknown languages keep their leading article; an
article-only title is retained. Its indexes are `ebooks_state_title_sort_idx`
(`match_state`, `title_sort COLLATE "C"`, `id`), `ebooks_created_at_idx`
(`created_at DESC NULLS LAST`), and the partial `ebooks_active_title_sort_idx`
(`title_sort COLLATE "C"`, `id`) for non-excluded rows. Runtime ordering must
use the same collation. `ebook_ingest_items_ebook_created_idx`
(`ebook_id`, `created_at DESC NULLS LAST`, `id`) supports bounded detail-history queries.

### `ebook_files`

One stored file, keyed by its bytes. No work id: it reaches a work only through its e-book.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `ebook_id` | UUID | NOT NULL, FK → `ebooks.id`, RESTRICT, index | |
| `sha256` | TEXT | NOT NULL, UNIQUE, CHECK 64 lowercase hex | |
| `format` | TEXT | NOT NULL, CHECK in `EBOOK_FORMATS` | Readable: epub, kepub, pdf, mobi, azw, azw3, fb2, fbz, cbz |
| `size_bytes` | BIGINT | NOT NULL | |
| `content_type` | TEXT | NOT NULL | |
| `original_filename` | TEXT | nullable | |
| `s3_key` | TEXT | NOT NULL, UNIQUE | In `KEY_COLUMNS` |
| `status` | TEXT | NOT NULL, CHECK in (`stored`, `verified`, `missing`, `quarantined`, `replaced`) | |
| `verified_at` | TIMESTAMPTZ | nullable | |
| `drm` | TEXT | nullable, CHECK in (`adobe-adept`, `kindle`, `readium-lcp`, `apple-fairplay`, `pdf-password`, `unknown`) (`ebook_files_drm_check`) | A DRM file is stored and listed, never opened |
| `source_host`, `source_path`, `source_mtime` | | nullable | Where the file was found |
| `metadata` | JSONB | NOT NULL, default `{}` | What the file itself says (below) |
| `word_count`, `char_count`, `front_back_word_count`, `page_estimate`, `text_language`, `text_tool_version` | | nullable | Text counts, agreed with the book enrichment epic |
| `manifest_key`, `cover_key` | TEXT | nullable | Derived objects; in `KEY_COLUMNS` |
| `created_at`, `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

UNIQUE (`id`, `ebook_id`) (`ebook_files_id_ebook_unique`): the key the preferred file,
positions and annotations reference.

SLN-569 adds `metadata.medallion` without changing the schema: version,
bronze/silver references (key, SHA-256, size, content type), integrity/DRM and
native-reader/download decisions, and the complete gold publication references.
Rejected files name bronze in `s3_key` and remain quarantined. Accepted files
name gold; cover and manifest columns retain exact report-bound keys. Legacy
rows and their stored keys remain valid.

`metadata`, written by the ingestion (SLN-494), holds what the file says, as
`src/lib/ebooks/ingest/inspect/types.ts` reads it: `title`, `subtitle`,
`titleSort`, `authors` (each with `name`, `fileAs` and `role`), `description`,
`subjects`, `publisher`, `language`, `date`, `identifiers` (each a `scheme` and a
`value`), `series`, `seriesIndex` and `contributors`. A sidecar `metadata.opf`
wins field by field; then the file's own fields are kept under `embedded`, and
`sidecar` is `true`. A sidecar's rating, read dates and custom columns are
never read in. Also: `details` (what the format adds, such as an EPUB's version,
layout and direction, a PDF's page count, a comic's pages), `problem` (why a
quarantined file was quarantined), `textReason` (why the text has no counts)
and `coverReason` (why there is no cover).

The reader adds `openFailure` (`{ reason, at }`, SLN-685) when a file does not
open as a book, through `POST /api/ebooks/files/[fileId]/open-failure`, and
removes it the next time the file opens. The e-book page shows such a file as
damaged; its `status` and `updated_at` do not change, so Retry and downloads
still work.

### `ebook_positions`

The reader's place in one file, per device, written by the reader (SLN-492) through
`POST /api/reader/[ebookId]/position` (`savePosition`, `src/lib/reader/positions.ts`).
`device_id` is the `durtal-device` cookie (a random uuid that `POST /api/reader/device`
makes the first time a browser opens the reader, under a Web Lock so tabs opened at
once share one; SLN-668) and `device_label` comes from the user agent ("iPhone · Safari").

The rule: the newest place by the reader's own clock wins. A save upserts on
(`file_id`, `device_id`) and changes `locator`, `progression`, `chapter`,
`device_label` and `updated_at` only when its `client_updated_at` is newer than the
stored one, or equal to it with a greater `progression` (two saves under one
clock keep the further place), so a request that arrives late never moves a
device back;
`furthest_progression` keeps the greatest progression any save sent, late or not, and
`client_updated_at` the newest time. A `client_updated_at` more than 5 minutes in the
future is refused.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK, auto |
| `ebook_id` | UUID | NOT NULL, FK → `ebooks.id`, CASCADE |
| `file_id` | UUID | NOT NULL; FK (`file_id`, `ebook_id`) → `ebook_files` (`id`, `ebook_id`), CASCADE (`ebook_positions_file_ebook_fk`) |
| `device_id`, `device_label` | TEXT | NOT NULL |
| `locator` | JSONB | NOT NULL (a `DurtalLocator`) |
| `progression`, `furthest_progression` | REAL | NOT NULL, CHECK 0–1 |
| `chapter` | TEXT | nullable |
| `client_updated_at` | TIMESTAMPTZ | NOT NULL |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto |

UNIQUE (`file_id`, `device_id`); index (`ebook_id`, `updated_at` desc).

SLN-499 keeps the v1 JSON locator shape. Fresh `position` values are one-based, size-based Locations (1500 linear markup bytes per location), independent of text size. Existing persisted numbers are never navigation addresses: resolution uses CFI, then quote, then fraction, and display labels are recomputed from section progression. `pageLabel` carries the publisher's print label, including Roman front matter, on relocated and selection locators. The EPUB page-list wins over Adobe page-map fallback.

On a non-linear excursion, `href`, CFI, `sectionIndex` and within-section `progression` describe the real destination, while `totalProgression` retains the last committed linear reading projection. The same locator/projection goes to UI, bridge/context, event payloads, save requests and rehydration; excursions produce no completion or pace sample. Navigation commits only after an owned destination and paint, so cancellation/recovery never saves an intermediate place. The save/furthest rules above remain unchanged. History, index cache, running-line choices and pace learning stay in this browser; no migration or additional database write is introduced.

SLN-493 reads all file/device rows ordered by `client_updated_at`. The page query includes this device's current-file place and book history, plus the newest other-device place, in the same database round trip. No device overwrites another's row. The reader offers a newer different place; it moves only on Go there, except when this device has never opened the e-book. Cross-file resume uses total progression in the current file. This adds no schema or migration and writes no tracker tables.

### `reader_preferences`

SLN-501; genuine `0085_reader_preferences` SQL/snapshot/journal are included in
this isolated proposal. Raw/full chain review and database/application remain
pending. The single-user catalogue has no user
column. All devices of one class share its defaults; an optional e-book row
overrides only its stored fields for that class.

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` |
| `device_class` | TEXT | NOT NULL; CHECK in (`phone`, `tablet`, `desktop`) (`reader_preferences_device_class_check`) |
| `ebook_id` | UUID | nullable; FK → `ebooks.id`, CASCADE |
| `presentation` | JSONB | NOT NULL; complete `presentationSchema` for defaults, nonempty `presentationOverrideSchema` for a book |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` |

UNIQUE NULLS NOT DISTINCT (`device_class`, `ebook_id`)
(`reader_preferences_scope_unique`) makes null a single defaults scope per
class. Index `reader_preferences_ebook_id_idx` supports the cascade. No custom
SQL or trigger is proposed: Drizzle declares the check, unique key and FK;
actions validate the JSON fields. Stored fields are recovered independently
so an old invalid value or a future field does not discard valid preferences.

Effective presentation layers built-in class defaults, the class's defaults
row, then the book's partial row. One reader query returns at most six rows:
three defaults and that book's three overrides. Shared JSON includes SLN-502's
`fixedFit` (`page` for desktop/tablet, `width` for phone), `cropMargins` (`auto`
for all classes) and `pdfThemePages` (`true` for all classes). Fixed zoom remains
session-local and is not stored. Adding these fields requires no extra table.

### `ebook_annotations`

Highlights, notes and bookmarks. SLN-500's declarations below have genuine
`0083_ebook_annotations_search` metadata and an approved isolated source assembly
proposal; database rehearsal/application remain pending. The existing table comes
from 0076/0080. Custom source evidence is retained in
`scripts/review/0083_ebook_annotations_search.sql`. The locked legacy-quote refusal
precedes all annotation changes, as specified in the migration inventory above.

| Column                     | Type           | Constraints                                                                                                |
| -------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------- |
| `id`                       | UUID           | PK, auto; identity/original passage immutable                                                              |
| `ebook_id`                 | UUID           | NOT NULL, FK → `ebooks.id`, RESTRICT                                                                       |
| `file_id`                  | UUID           | NOT NULL; FK (`file_id`, `ebook_id`) → `ebook_files` (`id`, `ebook_id`), RESTRICT; locator hash must match |
| `kind`                     | TEXT           | NOT NULL, CHECK in (`highlight`, `bookmark`)                                                               |
| `style`                    | TEXT           | NOT NULL, default `'highlight'`, CHECK in (`highlight`, `underline`, `quote`)                              |
| `color`                    | TEXT           | nullable, CHECK in (`ochre`, `sage`, `slate`, `rose`, `violet`)                                            |
| `locator`                  | JSONB          | NOT NULL; complete DurtalLocator, whole text quote ≤10,000 Unicode codepoints, each context ≤64            |
| `progression`              | REAL           | NOT NULL; CHECK 0–1                                                                                        |
| `chapter`                  | TEXT           | nullable; ≤300 Unicode codepoints                                                                          |
| `text`, `note`             | TEXT           | nullable; each ≤10,000 Unicode codepoints; no truncation                                                   |
| `anchor_state`             | TEXT           | NOT NULL, default `'exact'`, CHECK in (`exact`, `healed`, `approximate`, `orphaned`)                       |
| `device_id`                | TEXT           | nullable                                                                                                   |
| `quote_binding_version`    | UUID           | nullable opaque server-issued epoch; non-null exactly for quote style                                      |
| `client_updated_at`        | TIMESTAMPTZ(6) | NOT NULL; strict newer-wins user clock                                                                     |
| `created_at`, `updated_at` | TIMESTAMPTZ(6) | NOT NULL; server-owned finite times                                                                        |
| `deleted_at`               | TIMESTAMPTZ(6) | nullable; final tombstone                                                                                  |

Bookmarks have default highlight style and null colour/text/note/binding epoch.
Highlights require a nonblank original passage and locator quote. Normal highlights
and underlines require a semantic colour; quote highlights have null colour and a
server-issued binding epoch. Stored originals do not change during re-anchoring.
String timestamp declarations and explicit six-digit UTC query formatting retain
PostgreSQL precision; a JavaScript Date is never an annotation cursor/version.

Indexes: existing (`ebook_id`, `deleted_at`, `progression`); sync
(`ebook_id`, `updated_at`, `id`); live-row GIN trigram `ebook_annotations_search_idx`
on `search_normalize(coalesce(text, '') || ' ' || coalesce(note, ''))`.

### `ebook_annotation_retired_ids` (0083 source proposal; database/application pending)

| Column       | Type           | Constraints                                                        |
| ------------ | -------------- | ------------------------------------------------------------------ |
| `id`         | UUID           | global PK; never reused, updated or deleted by annotation services |
| `ebook_id`   | UUID           | NOT NULL, FK → `ebooks.id`, RESTRICT; indexed                      |
| `retired_at` | TIMESTAMPTZ(6) | NOT NULL, finite; original server retirement time                  |

A deletion retires even an absent UUID. Full tombstones may be purged after
90 days; this minimal identity ledger is permanent; row UPDATE/DELETE and statement-level
TRUNCATE (including CASCADE) are refused. The per-book cursor table also refuses
statement-level TRUNCATE so its monotonic clock cannot reset. It rejects delayed edits or
quote effects after purge. Its FK means ingestion undo must count retired IDs,
not infer that an e-book is unused merely because its full annotation rows are gone.

### `ebook_annotation_cursors` (0083 source proposal; database/application pending)

| Column        | Type           | Constraints                       |
| ------------- | -------------- | --------------------------------- |
| `ebook_id`    | UUID           | PK, FK → `ebooks.id`, CASCADE     |
| `server_time` | TIMESTAMPTZ(6) | NOT NULL, finite; may not regress |

READ COMMITTED annotation transactions lock this row, then affected global UUIDs
in sorted order before annotation/note row locks. The logical clock advances by
`greatest(clock_timestamp(), previous + interval '1 microsecond')`. Pulls advance
and hold this bound while fetching changed rows; inclusive lower bounds overlap
safely. A cursor at least 90 days old requires a full live-row reset, preserving
pending genuinely new local creates. A POST response time never advances the
client's pull cursor. The global UUID lock coordinates cross-book create/retire races.

Quote privilege is an internal server composition, with no browser-controlled
flag or connection-local bypass. SLN-454/0087 owns
`reading_notes.ebook_annotation_id`, its real book ownership guard and binding
epoch rotation; 0083 does not introduce a duplicate opposite-direction note FK.
Deferred keep/delete choices carry exact note/binding versions in one durable
operation. Before sealing, Undo removes both intents; after sealing, one composed
transaction validates both versions/ownership and applies both effects or neither.
Already-retired IDs never cause a delayed quote deletion. Tracker-origin deletion
of a live linked quote keeps its annotation and atomically converts it to a plain
highlight, preserving identity, passage, note, locator and user edit time.

### Reader tracker source proposal (SLN-454; database/application pending)

The declarations in `src/lib/db/schema/reader-tracking.ts` and the annotation
reference in `readings.ts` now have genuine `0087_reader_tracker_integration`
SQL/snapshot/journal in this isolated proposal. Raw/full assembly review and
database rehearsal/application remain pending; no installed-schema claim follows.
`scripts/qa/reader-tracking-schema-proposal.sql` remains source evidence for the
exact custom functions/triggers and structural comparison. Deferred quote functions
are reconciled only after 0087 creates the note FK and shared lock helpers, and
before the paired Undo wrappers. Historical 0075/0076 remain unchanged: they
checked old history was empty and dropped `reading_progress`; no historical
preservation table exists at the reviewed reader baseline.

`reader_quote_undo_receipts` holds short-lived server-owned evidence for paired
Undo of a deleted quote. It keeps the original note, e-book, annotation, work,
instance and edition UUIDs without foreign keys that could rewrite their identity.
The browser supplies the token, not the saved note snapshot. The receipt records
`note_snapshot`, the annotation fingerprint, an expiry and an optional use time;
checks require a quote snapshot matching the stored note/work/annotation IDs, a
32-digit lowercase hexadecimal fingerprint and finite times. `token` is the UUID
primary key and `note_id` has an index. This is part of the isolated 0087 source
proposal described above; it does not claim live database application.

`legacy_reader_progress` is additive recovery input, populated only from actual
reviewed recovery evidence or a synthetic disposable fixture. It never reads
history from positions, external e-book metadata, sidecars or preservation timestamps.

| Column | Type | Constraints |
|---|---|---|
| `ebook_id` | UUID | PK, FK → `ebooks.id`, RESTRICT |
| `progress_fraction` | REAL | nullable, CHECK 0–1; converted to tracker percent 0–100 at the service boundary |
| `started_at`, `last_read_at`, `finished_at` | TIMESTAMPTZ | nullable, finite when supplied; no defaults and no inferred dates |
| `preserved_at` | TIMESTAMPTZ | NOT NULL, default now; audit time only |

`reader_sitting_receipts` permanently remembers each client sitting's cumulative
flush. Its only live identity FK is `session_id`. Original reading, e-book and
session UUIDs have no FK: deletion/merge/Undo must not erase or rewrite them.

| Column | Type | Constraints |
|---|---|---|
| `sitting_id` | UUID | PK, supplied by client; permanent |
| `reading_id`, `ebook_id`, `device_id`, `original_session_id` | UUID | NOT NULL, immutable original identities; device comes from the validated server cookie |
| `session_id` | UUID | nullable FK → `reading_sessions.id`, SET NULL; may only clear after insert |
| `revision` | INTEGER | NOT NULL, 1–2147483647; same revision cannot change cumulative values |
| `started_at`, `ended_at` | TIMESTAMPTZ | NOT NULL, finite, ordered; started time immutable |
| `active_seconds` | INTEGER | NOT NULL, 1–86400, at most floor of elapsed wall seconds; cumulative, never regresses |
| `start_percent`, `end_percent` | NUMERIC(5,2) | NOT NULL, 0–100; start immutable |
| `end_chapter` | TEXT | nullable, at most 300 characters |
| `time_zone` | TEXT | NOT NULL, 1–100 characters, valid database time-zone name; immutable |
| `going_back` | BOOLEAN | NOT NULL default false, immutable; explicit backward segment |
| `state` | TEXT | NOT NULL default active, active or retired |
| `retired_at` | TIMESTAMPTZ | nullable, finite; required only for retired |
| `retire_reason` | TEXT | nullable; required only for retired: session_deleted, session_edited, reading_deleted, reading_closed, reading_edited, binding_changed, book_merged, compensated or session_missing |
| `updated_at` | TIMESTAMPTZ | NOT NULL default now |

Indexes cover `session_id`, `reading_id` and `ebook_id`. Active state requires a
live session and null retirement fields. Retired state requires a null session
and both retirement fields. The BEFORE receipt guard handles FK SET NULL before
the active-state CHECK runs. Retired receipts cannot change or be reactivated;
DELETE/TRUNCATE is refused. Restoring a canonical session does not revive an old
sitting UUID; a new sitting uses a new UUID. There is no TTL purge.

Proposed session/reading/e-book/copy/edition guards retire affected receipts in
the same transaction as edits, closure, deletion or rebinding. Shared derived
session-start recomputation may proceed; explicit user edits additionally retire
before mutation, even if submitted values match the stored row. Tracker
extension uses a transaction-local session token plus proof that its active
receipt was written in that same transaction, with deferred canonical-session
validation. The token alone is insufficient. This is an internal SQL protocol,
not access control against a privileged database owner. Canonical reader time
equals cumulative active receipt time; overlapping receipt intervals are refused.
No sitting extends an unrelated, retired or manually edited canonical session.

`reading_notes.ebook_annotation_id` is nullable UNIQUE UUID with FK →
`ebook_annotations.id` SET NULL. The revised `guard_reading_note` preserves both
existing reference guards and the audited merge pass-through, adding
`reading_note_ebook_work` (23514) for another book's annotation. Null clearing is
allowed. Deferred binding checks permit temporary merge ordering but require
the final linked e-book and note to belong to the same work. Relink retaining
an old quote clears its annotation reference in that same transaction. Actual
quote save/delete/Undo composition belongs to the reviewed SLN-454/500 service
contract, not these declarations.

The corrected proposal depends on SLN-500's concrete 0083 annotation lock/cursor/
epoch functions. Every linked note INSERT/UPDATE/DELETE locks its e-book binding,
annotation IDs and note rows, then re-reads ownership after waits. E-book/copy/
edition binding guards use the same book/annotation locks before rebinding;
the deferred final check repeats binding locks and reads a fresh snapshot.
Application batches prelock before their DML in book → annotation → note order;
row-trigger fallback preserves correctness but a caller with inverted locks may
need bounded deadlock retry. These callsite compositions remain integration work.

Real changes to a note's annotation/work/reading/edition association and to the
e-book/copy/edition binding rotate the live quote's server-generated UUID epoch.
Epochs never come from client input and cannot survive A→B→A as the same token.
Tombstones and retired marks are excluded from epoch updates. Deleting an
ordinary kept tracker quote does not recreate or modify its retired mark.
Linked quote updates and user content/timestamp changes stamp `updated_at` with
the greater of PostgreSQL's clock and the previous timestamp plus one microsecond.
SQL emits exact UTC six-digit fractional versions; JavaScript Date is not the
version round-trip. Automatic reference-only changes to ordinary unlinked notes
preserve their timestamp, keeping the import's unedited/Undo contract. Finite
versions are required where stamps advance. The dedicated disposable integration
suite authors race, epoch and version checks but is not yet run; it requires
approved generated 0083/0087 and actual composed quote functions, not review SQL
installed as a test-only migration.

### `ebook_ingest_runs`

One apply of the ingestion, one browser upload batch or one verification
(SLN-494, migration `0081_ebook_ingest`). Read by `/ebooks/runs`.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `kind` | TEXT | NOT NULL, CHECK in (`apply`, `upload`, `verify`) (`ebook_ingest_runs_kind_check`) | |
| `state` | TEXT | NOT NULL, default `'running'`, CHECK in (`running`, `finished`, `interrupted`, `failed`) (`ebook_ingest_runs_state_check`) | `finished` when its reconciliation is exact, `failed` when it is not; `interrupted` until a resume. An upload's run settles in the write that settles its last file (added, canceled or expired): `failed` when a file was canceled after its check failed, else `finished` |
| `host` | TEXT | nullable | The machine's name; null for uploads |
| `roots` | TEXT[] | NOT NULL, default `{}` | The folders given |
| `plan_sha256` | TEXT | nullable | The SHA-256 of the plan file an apply executed |
| `tool_version` | INTEGER | NOT NULL | |
| `counts` | JSONB | NOT NULL, default `{}` | One count per item outcome, plus `failed` and `pending`; a verification counts `verified`, `missing`, `differ`, `noKey`, `unreferenced` and `inFlight` |
| `reconciliation` | JSONB | nullable | Written when the run ends: `onDisk`, `inNeon`, `inS3`, `exact`, `exceptions` (each a `side`, `kind`, `path`, `reason` and whether it is `blocking`), `noLongerInInbox`, `inFlight` |
| `started_at`, `updated_at` | TIMESTAMPTZ | NOT NULL, auto | Index `ebook_ingest_runs_started_idx` (`started_at`) |
| `finished_at` | TIMESTAMPTZ | nullable | |

### `ebook_ingest_items`

One file a run considered. Every path a run saw stays, so where a file came from
is always answerable.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `run_id` | UUID | NOT NULL, FK → `ebook_ingest_runs.id`, CASCADE | |
| `source_host`, `source_path` | TEXT | `source_path` NOT NULL | UNIQUE (`run_id`, `source_path`) (`ebook_ingest_items_run_path_unique`) |
| `size_bytes` | BIGINT | NOT NULL | |
| `source_mtime` | TIMESTAMPTZ | nullable | |
| `sha256` | TEXT | nullable, index | Null for a file never hashed (ignored) |
| `format` | TEXT | nullable, CHECK in `EBOOK_FORMATS` (`ebook_ingest_items_format_check`) | |
| `state` | TEXT | NOT NULL, default `'pending'`, CHECK in (`pending`, `stored`, `registered`, `done`, `failed`) (`ebook_ingest_items_state_check`) | `stored`: its object and derived objects are in S3 and verified; `registered`: its rows are written; index (`run_id`, `state`) |
| `outcome` | TEXT | nullable, CHECK (`ebook_ingest_items_outcome_check`) | Below |
| `reason` | TEXT | nullable | Plain words, for ignored, quarantined, changed and failed items |
| `attempts` | INTEGER | NOT NULL, default `0` | A resume skips an item after 5 |
| `last_error` | TEXT | nullable | |
| `ebook_id` | UUID | nullable, FK → `ebooks.id`, SET NULL | |
| `file_id` | UUID | nullable, FK → `ebook_files.id`, SET NULL | A duplicate names the file its first path stored |
| `created_at`, `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

Outcomes (`INGEST_OUTCOMES` in `src/lib/db/schema/ebook-ingest.ts`):

- `new_ebook`: the file made a new e-book, `pending` until matched.
- `new_format`: a new file of an e-book already catalogued, or of one the same
  run made (another file in its folder, or a folder with the same sidecar uuid).
- `replaced_file`: a changed file of a format the e-book has. The old file
  becomes `replaced` and the preferred file moves to the new one.
- `already_stored`: its checksum is in `ebook_files`. Nothing is written.
- `duplicate_in_run`: the same bytes as another path in the run. Stored once.
- `quarantined`: stored with status `quarantined`, with the reason, and never
  served.
- `ignored`: not an e-book, too large, or a text file outside a sidecar folder.
  Never stored.
- `changed_since_plan`: the file changed between the plan and the apply. Plan
  again to take it.

Readings alone hold read status, dates and ratings: a read-through, with its
dates, sessions and rating, is a `readings` row (below). The reader keeps its
place in `ebook_positions`; sub-issue 10 of the reading tracker feeds reader
sessions into readings.

### `ebook_upload_capacity` and `ebook_upload_operations` (0088)

SLN-505 declarations in `src/lib/db/schema/ebook-upload.ts` have genuine
`0088_ebook_upload` SQL/snapshot/journal. The same migration installs the custom
guards: `ebook_upload_operation_immutable` (an operation's identity, input,
receipt and committed effect never change) and `ebook_upload_history_no_removal`
(upload history is never deleted or truncated). On `ebook_upload_capacity` it
installs `ebook_upload_capacity_immutable` (identity, limits and volume binding
never change; fences never move back) with the same no-removal guard.

`ebook_upload_capacity` is keyed by `volume_id`. It records the binding hash,
fixed 32 GiB quota / 8 GiB free reserve / 80 MiB global allowance, reserved and
unaccounted bytes, monotonic revision/owner fence/measurement generation, owner
and worker leases, active part-writer count and measured available/allocated bytes.
Checks enforce the configured limits, accounting bounds, state vocabulary,
owner/worker field consistency and at most eight active part writers.

`ebook_upload_operations` has immutable operation/idempotency identity, request,
target and binding hashes, protocol version, parent/volume/run/item references,
input, optional upload size and original creation time. Mutable progress, state,
leases and accounting use monotonic revision/generation. A committed receipt and
effect timestamp cannot be rewritten. Checks enforce upload-size/reservation,
JSON shape/size, hash, state, lease, receipt and release consistency. Idempotency
keys and ingest-item associations are unique; history references use RESTRICT.
Dispatch, retention, run and parent indexes support bounded worker queries.

Four custom triggers guard operation/capacity immutability and forbid DELETE or
TRUNCATE of either history table. All four are ENABLE ALWAYS, including replica
sessions; these safeguards are custom SQL alongside genuine generated metadata.
Volume binding can change only while recovering/blocked, unowned and idle,
with no part writers, no pending accounting and no historical operations.

## Reading tracker (SLN-444)

A reading is one read-through of a book. A book has many (re-reads); at most
one is open (reading or paused). Reading is book-only consumption state: the
three tables accept only works of kind `book` (`book_parent_required`), and
they never touch `catalogue_status`, which is about buying. A book's reading
state is derived from its readings, like ownership. Constants live in
`src/lib/reading/constants.ts`; every write goes through
`src/lib/reading/service.ts`.

### `readings`

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `work_id` | UUID | NOT NULL, FK → `works` CASCADE | `book_parent_required` (`require_book_parent()`, 0038) |
| `edition_id` | UUID | nullable, FK → `editions` SET NULL | Must belong to `work_id` (`guard_reading`) |
| `instance_id` | UUID | nullable, FK → `instances` SET NULL | The copy; set only with `edition_id` and belonging to it. Set to null when `edition_id` becomes null |
| `location_id` | UUID | nullable, FK → `locations` SET NULL | The home the read happens in: always a physical place. Defaults to the copy's location when physical |
| `format` | TEXT | NOT NULL, default `'print'` | `print`, `ebook`, `audio` |
| `status` | TEXT | NOT NULL, default `'reading'` | `reading`, `paused`, `finished`, `abandoned`; changes only along `READING_TRANSITIONS` |
| `started_on` | DATE | nullable | First day of the known period: 2009-01-01 for "2009", 2019-04-01 for "Apr 2019" |
| `started_precision` | TEXT | NOT NULL, no default | `day`, `month`, `year`, `unknown`; `unknown` exactly when `started_on` is null |
| `finished_on` | DATE | nullable | Same convention; only on a finished or abandoned read (for abandoned, the day it stopped) |
| `finished_precision` | TEXT | NOT NULL, default `'unknown'` | Same rule |
| `unit` | TEXT | NOT NULL, default `'pages'` | `pages`, `percent`, `minutes` |
| `total_pages` / `total_minutes` | INTEGER | nullable, above 0 | Pages to read in this edition (from `editions.page_count`, editable) and audio length; never below the start or current position |
| `start_page`, `start_percent`, `start_minutes` | INTEGER / NUMERIC(5,2) / INTEGER | nullable | Where tracking began, for a book begun before tracking; within the totals |
| `current_page`, `current_percent`, `current_minutes`, `current_chapter` | INTEGER / NUMERIC(5,2) / INTEGER / TEXT | nullable | The position; `current_percent` is kept whenever it can be known, whatever the unit |
| `last_read_at` | TIMESTAMPTZ | nullable | Last progress or session |
| `rating` | NUMERIC(2,1) | nullable, 0.5–5.0 in half steps | This read's rating |
| `review_html`, `review_json` | TEXT, JSONB | nullable | Sanitized HTML (`sanitizeCommentHtml`) and the Tiptap document |
| `abandon_reason`, `abandon_note` | TEXT | nullable; only on `abandoned` | Reason in `ABANDON_REASONS`; note up to 2000 characters |
| `source` | TEXT | NOT NULL, default `'manual'` | `manual`, `reader`, `import`, `backfill` |
| `import_id` | UUID | nullable, FK → `imports` SET NULL | |
| `source_key` | TEXT | UNIQUE, nullable | Idempotency key, built only by `src/lib/reading/source-keys.ts` |
| `created_at`, `updated_at` | TIMESTAMPTZ | NOT NULL, auto | Every write to the reading or its sessions sets `updated_at`, so its fingerprint (`md5(to_jsonb(r)::text)`) changes |

Constraints: `reading_open_unique` (one open reading per book), `reading_precision_check`, `reading_dates_check` (`public.reading_period_end(finished_on, finished_precision) >= started_on`: a start of 14 Apr 2019 accepts a finish of "Apr 2019" or "2019", not "Mar 2019"), `reading_status_dates_check` (an open reading has no finish date), `reading_abandon_check`, `reading_values_check`, `reading_position_check`, `reading_rating_check`, `reading_note_check`. Indexes on `work_id`, `status`, `finished_on`, `last_read_at`, `import_id`, `edition_id`, `instance_id`, `location_id`.

`public.reading_period_end(date, precision)` returns the last day of a month or year date (the stored date is already the period's first day), with built-ins only so a restore with an empty search path can evaluate it; `readingPeriodEnd` in `src/lib/reading/dates.ts` is its TypeScript twin.

### `reading_sessions`

One sitting or one progress update.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `reading_id` | UUID | NOT NULL, FK → `readings` CASCADE | |
| `edition_id` | UUID | nullable, FK → `editions` SET NULL | The edition read in this session; may differ from the reading's, but belongs to its book (`guard_reading_session`) |
| `format` | TEXT | NOT NULL | May differ from the reading's |
| `read_on` | DATE | NOT NULL | The reading day: `readingDay(started_at ?? save time, time_zone, app_settings.reading_day_start_hour)`; hours before the start hour (04:00 by default) count for the evening before. A timer's is the day it started. Stored, never recomputed, also when the setting changes |
| `time_zone` | TEXT | NOT NULL | IANA zone the session was read in |
| `started_at`, `ended_at` | TIMESTAMPTZ | nullable | `ended_at >= started_at` |
| `duration_seconds` | INTEGER | nullable, 1–86400 | |
| `start_page`, `end_page`, `start_percent`, `end_percent`, `start_minutes`, `end_minutes` | INTEGER / NUMERIC(5,2) / INTEGER | nullable | Positions in the session's edition |
| `end_chapter`, `note` | TEXT | nullable | Up to 300 and 2000 characters |
| `pages_total` | INTEGER | nullable | The page count the session was logged against |
| `pages_read` | INTEGER | generated | `greatest(end_page - start_page, 0)` when both are known; for the session list only |
| `source` | TEXT | NOT NULL, default `'manual'` | `manual`, `timer`, `reader`, `import` |
| `paused_at` | TIMESTAMPTZ | nullable | Set while the running timer is paused (migration `0067_reading_sessions_timer`) |
| `paused_seconds` | INTEGER | NOT NULL, default `0`, 0–86400 | The running timer's paused time so far; `duration_seconds = ended_at - started_at - paused_seconds` when it stops |
| `created_at`, `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

`reading_session_timer_unique` allows one running timer (`source = 'timer'` with `ended_at` null) in the whole app. The running timer moves nothing while it runs: position recompute, `countedPagesSql`, pace and every total leave it out, and it counts once stopped. `reading_session_paused_check`: `paused_at is null or (source = 'timer' and ended_at is null)`, so only a running timer is paused. `reading_session_paused_seconds_check` keeps `paused_seconds` within 0–86400. Indexes on `(reading_id, read_on)`, `read_on`, `edition_id`.

### `reading_status_history`

Every status change of a reading, shaped like `work_status_history`: `id`, `reading_id` (FK → `readings` CASCADE), `from_status` (null for the first row), `to_status`, `changed_at`, `notes`. Index on `(reading_id, changed_at)`. Pause intervals for pace come from it.

### `reading_queue`

Up Next (SLN-452, migration `0068_reading_queue`): the books he wants to read next, in his order. Separate from what he wants to buy: it never changes `catalogue_status`, so a book can be wanted and not queued, or queued and not owned.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `work_id` | UUID | NOT NULL, UNIQUE, FK → `works` CASCADE | Books only (`book_parent_required`). Deleting the book deletes the row |
| `edition_id` | UUID | nullable, FK → `editions` SET NULL | The edition he means to read; it belongs to the book (`guard_reading_queue`) |
| `position` | INTEGER | NOT NULL | The order, with gaps of 1024; a move takes the middle, and a full renumber restores the gaps when none is left |
| `note` | TEXT | nullable, CHECK at most 500 characters | "M. says start with this one" |
| `source` | TEXT | NOT NULL, default `'manual'`, CHECK in (`manual`, `import`, `suggestion`) | |
| `import_id` | UUID | nullable, FK → `imports` SET NULL | The import that added it |
| `source_key` | TEXT | nullable, UNIQUE | `goodreads-to-read:<Book Id>` (else `isbn13:` or `title:` fallbacks) or `storygraph-to-read:<hash>`, built only by `src/lib/reading/source-keys.ts`; a re-import never duplicates |
| `added_at` | TIMESTAMPTZ | NOT NULL, default now | |

Index on `position`. `guard_reading_queue` (BEFORE INSERT OR UPDATE) checks the edition only when it is set and new, changed, or its row moved to another book: an edition of another book raises 23514 `reading_queue_edition_work`, "This edition belongs to another book". Clearing the edition (an edition delete) and a renumber of positions or a note change never re-check it. Starting a book takes it off Up Next in the same write (`createReading`, and `writeReadings` for an open or paused row); a finished or abandoned past read leaves it.

### `reading_notes`

The commonplace book (SLN-453, migration `0069_reading_notes`): a passage he keeps (a quote, with his thought about it) or his own note, against a book and, when known, its page, chapter, edition and reading.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `work_id` | UUID | NOT NULL, FK → `works` CASCADE | Books only (`book_parent_required`). Deleting the book deletes its notes |
| `reading_id` | UUID | nullable, FK → `readings` SET NULL | The read it belongs to; on the note's book (`guard_reading_note`) |
| `edition_id` | UUID | nullable, FK → `editions` SET NULL | The edition its page is in: the printing in his hands (SLN-480). On the note's book. A note on a reading takes the reading's edition unless it names another; the note dialog always names one when the book has an edition. None only for a book with no edition, a Goodreads note whose reading has none, a deleted edition, or an API note by `workId` on a book with several editions and no open reading |
| `kind` | TEXT | NOT NULL, CHECK in (`quote`, `note`) | |
| `body` | TEXT | NOT NULL, CHECK 1 to 10,000 characters | The passage or the note: plain text with its line breaks |
| `comment_html` | TEXT | nullable | His thought about a quote, from `TiptapEditor`, sanitized on the server with `sanitizeCommentHtml` |
| `comment_json` | JSONB | nullable | The same thought as a Tiptap document |
| `page` | INTEGER | nullable, CHECK 0 or more | A page of the note's edition. Front matter in roman numerals is stored as its number (xiv is 14) |
| `end_page` | INTEGER | nullable | The last page of a passage over a page turn (SLN-480, migration `0074_quote_editions`): after `page`, and needs it. The name follows `reading_sessions.end_page` |
| `page_roman` | BOOLEAN | NOT NULL, default `false` | `page` and `end_page` are front matter printed in roman numerals (SLN-480); needs a `page` of 1 or more |
| `chapter` | TEXT | nullable, CHECK 1 to 300 characters | |
| `percent` | NUMERIC(5,2) | nullable, CHECK 0 to 100 | When not given, worked out at save against the note's own edition (SLN-480): `percentOf` the page and the reading's `total_pages` when the note's reading is on the note's edition (both may have none), else the edition's `page_count`, else null. Null for front matter; `end_page` does not count. Worked out again only when the note's page, edition or reading changes; a note with no page keeps its typed percent. A snapshot: no other write recomputes it (edition edits, matches, enrichment, harmonization, `updateReading`, `moveToExistingEdition`). Never shown for a note with a page, and never an order before the page |
| `is_favourite` | BOOLEAN | NOT NULL, default `false` | The star. A star counts as an edit for an import's undo |
| `source` | TEXT | NOT NULL, default `'manual'`, CHECK in (`manual`, `reader`, `import`) | Pages always write `manual` |
| `import_id` | UUID | nullable, FK → `imports` SET NULL | The import that wrote it |
| `source_key` | TEXT | nullable, UNIQUE | `goodreads-note:<Book Id>` (else `isbn13:` or `title:` fallbacks), built only by `goodreadsNoteKey`; a re-import never duplicates |
| `search_text` | TEXT | GENERATED ALWAYS, STORED | `search_normalize(body \|\| ' ' \|\| coalesce(chapter, ''))`, like `authors.search_text`: accent-free, lower case |
| `created_at`, `updated_at` | TIMESTAMPTZ | NOT NULL, default now | An imported note whose `updated_at` is still its `created_at` is unedited |

`reading_note_comment_check`: only a quote carries a thought (`kind = 'quote'` or both comment columns null). `reading_note_values_check` holds the kind, source, body, page, chapter and percent rules. `reading_note_page_range_check` (SLN-480): `end_page is null or (page is not null and end_page > page)`, and `not page_roman or (page is not null and page >= 1)`. Indexes: `reading_note_work_page_idx (work_id, page)`, `reading_note_created_idx (created_at)`, `reading_note_search_trgm_idx` (GIN `gin_trgm_ops` on `search_text`), and `reading_note_reading_idx`, `reading_note_edition_idx`, `reading_note_import_idx` for the `on delete set null` cascades. No e-book anchor here: the e-book reader keeps its own highlights.

`guard_reading_note` (BEFORE INSERT OR UPDATE), in order: (1) the audited book merge passes: an UPDATE that moves `work_id`, keeps `reading_id` and is allowed by `harmonization_allows_move('works', old, new)` returns at once, since the merge moves `reading_notes` before `readings`; (2) a set edition that is new, changed or moved with its note must be on the note's book, else 23514 `reading_note_edition_work`, "This edition belongs to another book"; (3) the same for the reading, 23514 `reading_note_reading_work`, "This reading belongs to another book". An update that only sets references to null never raises. A direct move of a note to another book with its reading is refused.

Keeping notes consistent: a book merge moves `work_id` with no merge code (a single-column reference); a note keeps its edition and page, as editions move first. An edition moved to another book is cleared from the old book's notes (`updateEdition`; the note keeps its book, page and percent), like its readings, sessions and Up Next items; if an edition-move flow is ever built, it decides for every reading table at once. A deleted edition leaves its notes on the book with their page and percent, without the edition; its delete confirmation names them. A placeholder's notes move to the real edition with the page as typed and the percent unchanged (`moveToExistingEdition`); a placeholder identified in place, re-matched or given a page count keeps its notes. Edit reading can refile a reading's notes under its new edition (`updateReading` with `moveNotes`, SLN-480): only that reading's notes on its old edition (or with none when it had none) move; the page and percent stay, notes naming another edition never move. No such write, and not the backfill below, touches `updated_at`. Whoever builds an edition merge (there is none: editions are review-only) moves the notes the way `moveToExistingEdition` does. A quote on one specific copy (marginalia) is out of scope; an `instance_id` can be added later without changing this design. A deleted reading leaves its notes on the book with no reading; `deleteReading`'s snapshot holds their ids and `restoreReading` links back the ones still without a reading on the same book. `getReadingCounts` also returns `quotes` and `notes`, for the book delete's warning.

The Goodreads import files an imported note under its reading's edition (SLN-480), when that edition is on the note's book. Migration `0074_quote_editions` backfills the notes imported before: `update reading_notes n set edition_id = r.edition_id from readings r where n.reading_id = r.id and n.edition_id is null and r.edition_id is not null and n.source = 'import' and exists (an edition of that id on the note's book)`, without touching `updated_at`.

### `reading_goals`

Optional yearly goals (SLN-455, migration `0070_reading_goals`). No book, so no `book_parent_required`. Progress is computed per request (`getGoalProgress`), never stored.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `year` | SMALLINT | NOT NULL, CHECK 1900–2200 | |
| `metric` | TEXT | NOT NULL, CHECK in (`books`, `pages`, `hours`) | |
| `target` | INTEGER | NOT NULL, CHECK 1–100,000 | |
| `count_rereads` | BOOLEAN | NOT NULL, default `true` | Off: a re-read (`rereadSql`: a finished reading of the book before it) adds no books, pages or hours |
| `excluded_work_type_ids` | UUID[] | NOT NULL, default `'{}'` | Work types left out (reference books); an id that no longer exists is ignored |
| `created_at`, `updated_at` | TIMESTAMPTZ | NOT NULL, default now | |

Unique `(year, metric)` (`reading_goal_year_metric_unique`): a books goal and an hours goal can sit side by side, never two of one metric. The counts (`src/lib/actions/reading-goals.ts`, one query): **books**, finished readings with a known finish in the year, at day, month or year precision (unknown and abandoned never count); **pages**, `countedPagesSql` rows whose day falls in the year, summed then rounded (each page once, from the start page, the closing session of a finish included; an audiobook without `total_pages` counts 0); **hours**, the `duration_seconds` of sessions whose `read_on` falls in the year, the running timer left out. The year runs on reading days: a session's `read_on` is its day in its own zone with the day start hour. The **rhythm** reads the same `read_on` (an ended session; the running timer never counts) and day-precision finishes.


### `recommendation_feedback`

Suggestion feedback (SLN-457, migration `0073_reading_suggestions`), shared with the book enrichment epic and defined once in the reading tracker's parent issue: Not now (until a date), Never, and Not for me with reasons. One row a book. Every write is an upsert on `work_id`: the newer verdict replaces the older one; `reasons`, `note` and `until` are replaced, not merged; `source` becomes the latest writer. Removing the row (Undo in the Hidden view) makes the book a candidate again. `book_parent_required` keeps it on books; a book merge keeps the newer row (`recommendationFeedbackMergeQueries`).

| Column | Type | Notes |
| -- | -- | -- |
| `id` | UUID | PK, `gen_random_uuid()` |
| `work_id` | UUID | NOT NULL, UNIQUE, FK `works.id` ON DELETE CASCADE |
| `verdict` | TEXT | NOT NULL, CHECK `not_now`, `never`, `rejected` |
| `reasons` | TEXT[] | NOT NULL DEFAULT `'{}'`; codes from `FEEDBACK_REASONS` (`src/lib/reading/constants.ts`), checked: `too_long`, `too_short`, `not_in_the_mood`, `prose`, `genre`, `too_popular`, `already_read`, `other` |
| `note` | TEXT | nullable, 500 characters at most |
| `until` | DATE | nullable; for `not_now`, hidden until then (30 days after the verdict by default) |
| `source` | TEXT | NOT NULL DEFAULT `suggestions`, CHECK `suggestions`, `agent`, `enrichment`: the latest writer |
| `created_at`, `updated_at` | TIMESTAMPTZ | NOT NULL DEFAULT now() |

### Guards and null rules

`edition_id` and `instance_id` are `on delete set null`, and Postgres applies that as an UPDATE that fires BEFORE UPDATE triggers, so the guards check a reference only when it is set and new or changed: `guard_reading` clears `instance_id` when `edition_id` is null, then checks the edition's book (`reading_edition_work`, "This edition belongs to another book") and the copy's edition (`reading_instance_edition`, "This copy belongs to another edition"); `guard_reading_session` checks a session's edition (`reading_session_edition_work`). An update that only sets references to null never raises, so deleting an edition, a copy, a location or the book needs no extra code. A book merge moves `readings.work_id` after the editions, so the guard lets it through; it is refused while both books have an open reading. An edition moved to another book clears it from the old book's readings and their sessions (`updateEdition`); a placeholder edition's readings and sessions move to the real edition (`moveToExistingEdition`). The same two steps clear or carry a queued edition in `reading_queue` (SLN-452). A book merge moves `reading_queue.work_id` with `readingQueueMergeQueries` (`src/lib/harmonization/reading-queue-merge.ts`): `work_id` is unique, so when both books are queued the row with the later position goes and the earlier one keeps its place, note and edition.

### Positions, state and counting

A reading has a start position; the first session starts there (else at 0), each later one where the one before it ended, in the order `(read_on, coalesce(ended_at, started_at, created_at), created_at)` with the running timer left out. An open reading is where its latest session ended; a session in another edition moves it through its `end_percent` (`remapPosition`), never its `end_page`. Going back by mistake replaces the latest session's end ("fix my last log"); going back on purpose writes a session that counts nothing ("I went back"). A reader sitting that ends behind the furthest point counts nothing and leaves the position. A timer Stop preserves its captured position, advanced by progress saved during it. Its immediate, fingerprint-guarded Undo restores the pre-stop position and chapter plus the timer's original start and edition context from a validated snapshot (SLN-996); this does not change later manual session replay or fill the reading start columns.

`src/lib/reading/summary.ts` gives SQL fragments over a work id: `readingStateSql` (the open reading's status, else `read`, `abandoned` or `unread`), `readCountSql` (finished readings only), `lastFinishedOnSql`, `lastFinishedPrecisionSql`, `lastReadAtSql`, `openReadingPercentSql`, `readingOrdinalSql` (all readings by `coalesce(started_on, finished_on)`, unknown first, then source key, creation and id; the open reading last) and `countedPagesSql`. Pages read are never a sum of raw session deltas: a session counts only past the furthest point reached before it, as a share of its page total; a finished reading without sessions counts `total_pages - start_page` in its finish period.

Which rating feeds what: the book's rating is `works.rating` (library filters and sorts, author averages, the Goodreads export); a read's rating is `readings.rating` (`readingRatingSql`, falling back to the book's when it is the only finished read); taste evidence (`tasteRatingSql`) is the book's rating of a book with at least one finished reading, so a rating on a book never finished, which may be a seed priority, is never evidence.

### Source keys and duplicates

`src/lib/reading/source-keys.ts` builds every key: `goodreads:<Book Id>#<n>` (else `goodreads:isbn13:<ISBN>#<n>`, else `goodreads:title:<hash>#<n>`), `storygraph:<hash>#<n>`, `seed:<hash>`, `durtal:<reading id>`, `durtal-import:<hash of the row>`, `reader:<e-book id>` (the reader's own e-book record, an opaque id), the Up Next keys `goodreads-to-read:` and `storygraph-to-read:` (SLN-452), and the note key `goodreads-note:` (SLN-453). A hash is the SHA-256 of the normalized parts (NFKD, marks dropped, lower case, runs of non-letters and non-digits as one space) joined with `|`. `src/lib/reading/duplicates.ts` holds the one duplicate rule: the same reading or source key; the same read (same status, the same finish date at the coarser precision); an undated read against that status's unmatched readings (imports create only the undated reads beyond those already there; elsewhere it is a possible duplicate, written only when chosen). Each existing reading matches one row at most.

## Activity & Comments

### `activity_events`

Audit log of changes to works of every collection, people, organizations and venues. Polymorphic via `entity_type` + `entity_id`; the types are `ACTIVITY_ENTITY_TYPES` in `src/lib/activity/entities.ts`, and `resolveEntity` (`src/lib/activity/owners.ts`) gives a row's record as it is now: its name and page, following merge redirects, or null once deleted. Film, perfume and painting edits record readable differences (`src/lib/activity/work-changes.ts`): title, each credit, organization and classification item added or removed, containers added, changed or removed, and painting moves (from, to, custody and certainty). Pages read it newest first on `(created_at, id)`, so entries with one timestamp page without repeats or gaps.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `entity_type` | TEXT | NOT NULL | `"work"`, `"author"`, `"organization"` or `"venue"` |
| `entity_id` | UUID | NOT NULL | References `works`, `authors`, `publishing_houses` or `venues` (no FK) |
| `event_key` | TEXT | NOT NULL | e.g. `"work.title_changed"`, `"work.credit_added"`, `"author.poster_uploaded"` |
| `metadata` | JSONB | nullable | Structured: `{ oldValue, newValue, targetName, targetId, taxonomyType, editionIsbn, locationName, collectionName, commentId, extra }` |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Indexes**: composite on `(entity_type, entity_id)`, single on `created_at`

### `comments`

Rich-text comments attached to works, people, organizations or venues. Content stored as both rendered HTML and Tiptap JSON for re-editing. `POST /api/comments` refuses a record that does not exist (404). Deleting an organization or a venue removes its comments, history and gallery layout in the same transaction, then its comment files.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `entity_type` | TEXT | NOT NULL | `"work"`, `"author"`, `"organization"` or `"venue"` |
| `entity_id` | UUID | NOT NULL | References the record of that type (no FK) |
| `content_html` | TEXT | NOT NULL | Server-sanitized HTML for display |
| `content_json` | JSONB | nullable | Tiptap JSON document for re-editing |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Indexes**: composite on `(entity_type, entity_id)`, single on `created_at`
**Relations**: `attachments` (1:N -> `comment_attachments`)

### `comment_attachments`

File attachments on comments, stored in S3.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | UUID | PK, auto | |
| `comment_id` | UUID | NOT NULL, FK -> `comments.id` CASCADE | |
| `file_name` | TEXT | NOT NULL | Original filename |
| `file_size` | INTEGER | NOT NULL | Size in bytes |
| `mime_type` | TEXT | NOT NULL | e.g. `"image/png"`, `"application/pdf"` |
| `s3_key` | TEXT | NOT NULL | Full S3 object key |
| `is_image` | BOOLEAN | NOT NULL, default `false` | For inline thumbnail rendering |
| `thumbnail_url` | TEXT | nullable | Pre-signed or public URL for image previews |
| `created_at` | TIMESTAMPTZ | NOT NULL, auto | |

**Relations**: `comment` (N:1 -> `comments`)

## Harmonization

`/harmonize` derives its findings from current catalogue records using a capability registry; findings are not copied into a second catalogue. Migration `0032_harmonization` adds three persistence tables:

| Table | Columns | Purpose |
|---|---|---|
| `harmonization_decisions` | `finding_key TEXT PK`, `fingerprint TEXT NOT NULL`, `reason TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()` | Persistent dismissals. A changed evidence fingerprint resurfaces the finding. |
| `harmonization_operations` | `id UUID PK DEFAULT gen_random_uuid()`, `action TEXT`, `entity TEXT`, `source_id UUID`, `target_id UUID NULL`, `label TEXT`, `before JSONB`, `after JSONB NULL`, `created_at TIMESTAMPTZ DEFAULT now()` | Atomic resolution audit. All fields except `target_id` and `after` are required; completed operations include the resulting snapshot. Indexed on `created_at`. IDs deliberately have no FK so history survives deletion. |
| `harmonization_redirects` | `source_id UUID PK`, `entity TEXT NOT NULL`, `source_slug TEXT NULL`, `target_id UUID NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()` | Old IDs/slugs follow surviving records. Indexed on `(entity, source_slug)`. Repeated merges flatten redirect chains. |

Merges discover inbound foreign keys from the Drizzle schema and explicitly include polymorphic comments, activity and gallery layouts (for works, authors, collections, publishers as `organization` and venues as `venue`). Composite-key membership links are unioned; editions, copies, acquisitions, media, annotations and other linked records are transferred. Derived gallery layouts are invalidated. All affected rows are retained in the original audit snapshot. Any previously unknown database foreign key blocks the merge pending an explicit strategy. Existing active collecting targets with colliding identities block a merge, preserving orders and fulfilment provenance.

The transaction takes ordered table locks, verifies the preview fingerprint, records its audit, transfers references, removes the source, reconciles survivor fields, validates acquisition compatibility and saves the resulting snapshot. `harmonization_allows_move` recognizes only the exact audited identity move in the current transaction. Existing edition, target, publisher and order guard functions retain their checks outside that path, including cancelled acquisition history. Lock and statement timeouts bound contention. Merges have no automatic undo; before/after records can be inspected and downloaded.

Films, perfumes and paintings (SLN-373, migration `0060_domain_work_merges`).
A merge joins two works of one
kind; a film and a book are never merged. Each of these works has one profile
row (`film_details`, `perfume_details`, `painting_details`) that its other rows
hang from. The merge keeps the kept work's profile (or gives it a copy of the
merged one's when it has none), applies the profile values chosen in the
preview (`detail.*` choices, with dates shown as text), and moves every row
under the merged profile: film companies, countries, languages, versions and
copies; perfume notes, houses, formulations and retailer listings; painting
objects. Releases, containers, reproductions and object locations stay on their
version, formulation or object, so they move with it. Sources and identifiers
move first, so every moved row still cites a source of its own work. Credits the
kept work already has (same role and person, credited name or attribution)
collapse to one. A profile date no record points at afterwards is removed.
Identities that would collide block the merge with what to fix first: two film
versions with one label, two formulations with one concentration and labels,
two retailer listings of one page, two originals or versions of a painting
with one label. The migration replaces `guard_catalogue_source_owner`,
`guard_film_record`, `guard_film_holding`, `guard_perfume_record`,
`guard_perfume_retailer_link` and `guard_painting_record` so that only this
audited merge may change a row's work; every other change is refused with the
same messages. A merged work's old address opens the kept work on its own
collection's page. The scan's `duplicate-work` rule pairs two works of one kind
with the same title and a shared maker (a film's director, a perfume's house
or brand, a painting's painter); a different maker, release or creation years
more than one apart, or a recorded link between the two (a remake) keeps a pair
out, and a pair with no maker on one side is a low-confidence finding.

Work merges preserve the **Work → Edition → Instance** separation. Edition/copy/order duplicates require individual review; the generic merger never collapses distinct printings, ownership or provenance into a work.

## Television shows

Migration `0093_shows` introduces the immutable `show` work kind. A show shares its work's rating, Favourite, Anathema, notes, keywords and collection memberships. Shows have no editions, holdings or book acquisition states. `show_details` has one row per work, a unique TMDB series ID, an archive flag and a revision counter used to detect concurrent edits.

The replaceable `data` snapshot contains series, seasons, episodes, crew, guest roles, artwork and regional metadata. `personal` holds the watch log, rewatch cycle, dated verdicts, reviews and artwork overrides. Optional poster and backdrop frames store independent horizontal and vertical positions (0–100 percent) and zoom (1–3). Episodes use their stable TMDB episode ID inside the show, independent of season order. A null viewing date means unknown. Archive and restore preserve both snapshots. Permanent removal deletes the show work and cascades its memberships and viewing history.

`show_people` maps each TMDB person ID to a unique canonical `authors` row and a portrait path. `work_credits` links people to shows, while job details and episode membership remain in the show snapshot. On the first profile insert, `ensure_show_roles()` registers six shared work roles and the work-level keywords, themes and subjects scopes after the enum migration has committed.

Migration `0094_show_provenance` permits a show to own a catalogue identifier and source observations under the same owner checks as other works.

Migration `0095_show_original_title` extends the original-title constraint to shows. Search can match the original title alongside its translated display title. A schedule update preserves the work’s activity timestamp and refuses snapshots that lose any known episode or season.
