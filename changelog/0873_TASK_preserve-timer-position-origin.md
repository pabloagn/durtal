# Task 0873: Preserve a timer's pre-stop position

**Status** In review
**Created**: 2026-10-17
**Priority**: HIGH
**Type**: Fix
**Depends On**: SLN-451, SLN-475, SLN-926
**Blocks**: SLN-930 acceptance

## Overview

SLN-996: Stop and Undo could erase a known current position by replaying from the reading's original start. This affected unknown starts and a known original start behind the timer's actual start.

## Implementation Details

- Preserve the timer's captured start; progress recorded during the timer still advances it, avoiding double counting. Keep a correction's existing zero-page sitting semantics.
- Return an optional complete pre-stop snapshot in the existing Undo payload: reading position/chapter/last-read time, timer start tuple, edition, format, page total and note. Validate normal numeric bounds, exact nulls, enum/UUID/date/text fields and same-work edition ownership.
- Lock the original edition row for shared access and recheck same-work ownership inside Undo's atomic transaction, including the unchanged-edition-ID path. A held-reading-lock regression observes the real blocked waiter before reassigning that edition.
- Restore the snapshot only in the existing lock/fingerprint-protected Undo transaction. Older payloads retain legacy behavior. No database column, migration or backfill; ordinary manual session replay is unchanged.
- Add unit boundary tests and disposable database cases for API-created and legacy timers, original reading start0/current60, captured timer0/current60, partial/unknown coordinates, audio, earlier sessions, correction, chapter restoration, cross-edition/null-edition context, paused clocks, repeats and concurrent refusal.

## Integration notes

The current reading service already restores pre-stop position and counts only the pages reached after the timer started. Preserve that rule through later edits. Validate the edition under a shared lock, keep unknown values distinct from zero and retain the current date picker and complete rating history controls. Statistics tiles now reflow with the available width.
