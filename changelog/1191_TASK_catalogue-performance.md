# Task 1191 — Load catalogue pages on demand

**Status** Implemented on the feature branch

**Created** 2026-12-31

**Priority** HIGH

**Type** Performance

**Depends On** 1190

**Blocks** None

## Overview

Opening a show fetched the entire catalogue of shows. On other pages, visible links triggered dozens of speculative requests before the reader chose a destination.

## Implementation Details

Load the selected show first and fill in the other shows in the background. Check both work and show row versions before reusing summaries. Refresh list memberships, tags and the local day, compress responses and support conditional reads. Backups and reminders wait for the full library.

Disable speculative requests from shared navigation, shelves and catalogue cards. Fetch only the fields used by book cards, reuse counts on unfiltered pages, and batch independent catalogue reads. Stream secondary dashboard, reading and person sections separately. Full records remain available from the API.

The dashboard checks the current order and membership of the watch queue on every visit. It recalculates progress for changed shows and on a new day. People filters use shared sets of visible identities, so the database can check credit visibility once per directory query.

## Verification

Regression coverage includes list and detail transitions, competing reads and saves, date changes, fresh tags and collections, conditional responses, card parity, pagination and empty collections. Compare the same preview data and viewport before and after a build. Measure the visible show and resource requests separately from the initial HTML.
