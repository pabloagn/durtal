# Task 1192 — Shorten eBook page loads and preserve review history order

**Status** Implemented

**Created** 2026-12-31

**Priority** HIGH

**Type** Performance

**Depends On** 1191

**Blocks** None

## Overview

The review page opened a new database session for each visit. Library cards also carried redundant author names and return links.

## Implementation Details

Read review counts, languages, and one bounded page in one read-only snapshot. Keep the existing filters and projection. Review planning, writes and Undo retain their independent checks. Sort decisions by the resulting record version, including when transaction times move backwards.

Batch independent reads for the eBook shelf and detail page. Share detail data within a request, preserving early 404 responses and device limits. Start the run summary and sections together. Send multi-author data and reader return links only on cards that need them.

## Verification

Exercise filtered and empty review queues, out-of-range pages, linked and unlinked cards, reversed transaction clocks and file permissions in isolated tests. Check Library size and eBook timings with the existing page budgets.
