# Task 1185 — Show tracking, episode guides and artwork

**Status** Completed on the feature branch

**Created** 2026-12-30

**Priority** HIGH

**Type** Enhancement

**Depends On** 1181, 1182, 1183, 1184

**Blocks** None

## Overview

A show can go straight from discovery to watch history. The library, search, show pages and filmographies share the same action. The catalogue search window also offers it for saved shows. The show page distinguishes the next episode from the full series.

## Implementation details

The server saves the series and missing aired regular episodes atomically, without guessing viewing dates. The current watch cycle determines progress. A finished series becomes Completed and an ongoing series becomes Caught up when its known aired schedule is covered. Undo restores the prior shelf and preserves earlier watches. On a first save, Undo leaves the title in the library with no new viewings. Only the latest viewing action for a series offers Undo.

Season controls show progress and support touch and keyboard navigation. Spoiler protection can be dismissed for one season or changed in Show settings. Cast and people cards reserve the same space for portraits, names and roles. Posters and backdrops use separate framing preferences, saved with the viewer's existing personal data and included in backups. Credits live in Show settings.

## Completion notes

The full local run passed 9,402 application tests in 905 files. All 14 Python modules passed, with the 47 eBook simulator tests completed in separate runs after a stalled pipe read. After the final touch layout adjustment, 112 affected tests, type checking, lint on the changed UI, the production build and browser checks passed. The build retains an eBook file-tracing warning.

The layout audit covered 22 views in five desktop and phone configurations. Additional checks covered narrow and landscape search, a first watch from search, preserving a partial watch through Undo, cast alignment, thumbnail visibility and saving, reloading and resetting both crops. The Shows route measured 69 KB. The browser journey runs on a disposable preview seeded with the four example shows. No live migration, deployment or physical phone acceptance was performed.

### Coming soon and Calendar follow-up

Both lists use the same padded, full-width episode links. The date moves below the episode number on screens narrower than 390 pixels. The poster and date have equal outer insets at larger widths, including on hover and keyboard focus.

Verified both lists with The Pitt in five desktop and mobile layouts. The January 7 entry opens Season 3. All 78 Shows tests, type checking, lint on the changed file and the production build passed. The Shows page measured 69 KB. Both local preview addresses now serve the same build with attribution confined to Settings.

## Library and Watchlist controls

Search, sort and the shared filter picker now use the same 32px field height and 44px touch targets. Narrow layouts give search a full row and split the next row evenly. The picker accepts multiple statuses, genres, marks, lists, tags and networks. Results match any selection in each category and every category in use. Individual chips remove a choice, and the address keeps selections and sort order, including earlier detail links. Removed shows remain opt-in.

The Mac release can now read the optional TMDB token through its server-only runtime allowlist. Public and build settings reject it.

The full-library rehearsal exposed repeated navigation and card styles in every response. The sidebar, favourite button and card details now use shared CSS rules, preserving the same controls and number of records per page.
