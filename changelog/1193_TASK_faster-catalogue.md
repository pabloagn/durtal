# Task 1193 — Reduce catalogue round trips and first-load work

**Status** Implemented

**Created** 2026-12-31

**Priority** HIGH

**Type** Performance

**Depends On** 1192

**Blocks** None

## Overview

Search, reading and the library made separate network requests for independent reads. The first Shows list after a restart also transferred full artwork and cast details for every show.

## Implementation Details

Group independent lookups through the existing bounded read adapter. Run work and person matches in parallel with query compilation disabled for those transactions. Start checking book availability as soon as the matching books arrive. Resolve cast portraits with the selected show and its lists in one trip.

Ask PostgreSQL for the list fields needed by filtering, episode history, discovery and streaming. Keep full details available when opening a show. After the Mac service passes readiness, warm the list once over loopback in the background. The service remains available if warming fails. The database still validates row versions, tags, collections and ordering on every request.

## Verification

Compare summary and full projections, including refreshed credits, provider regions, related titles and the next episode. Exercise direct show links and changed portraits. Check the local-only warmup on success and timeout. Validate catalogue pages against a disposable database and measure live reads after release.
