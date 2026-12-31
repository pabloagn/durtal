# Task 1195 — Make watch tracking immediate

**Status** Implemented

**Created** 2026-12-31

**Priority** HIGH

**Type** Performance

**Depends On** 1193

**Blocks** None

## Overview

SLN-1560. Marking an episode waited for the save and a fresh copy of the entire show and its people, blocking other taps.

## Implementation Details

Use the same watch rules in the browser and on the server. Display the new checkmark, counts and next episode on tap. Keep separate revision-ordered saves for each series and roll back dependent edits on failure. Confirm saves with just the viewing data and next episodes. Older clients and new imports retain the full response.

## Verification

Exercise rapid taps, undo before confirmation, conflicting changes, network failure, rewatch history, archive restoration and navigation during a save. Compare tap-to-checkmark latency on desktop and phone layouts with delayed responses against a disposable database.
