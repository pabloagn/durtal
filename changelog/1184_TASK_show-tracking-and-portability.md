# Task 1184 — Viewing history, portability and browser verification

**Status** Completed on the feature branch

**Created** 2026-12-30

**Priority** HIGH

**Type** Feature

**Depends On** 1181, 1182, 1183

**Blocks** None

## Overview

SLN-1557, SLN-1558 and SLN-1559 cover the saved library, diary, ratings, transfers, recovery and the integrated desktop and phone experience.

## Implementation details

Migrations 0093–0095 store each series snapshot separately from personal history, register credits and allow original titles. An edit checks the saved revision and applies its changes atomically. A rewatch starts another pass through the regular episodes while keeping prior viewings in the diary. Repeated requests cannot create the same viewing twice. Undo targets the events from that action. Unknown dates stay unknown.

Durtal backups include personal choices, lists, reviews and viewing history. Import checks the file locally and adds missing series only. CSV and TSV history use an existing TMDB ID or an unambiguous saved title with season and episode numbers. The preview identifies skipped and unmatched entries. The diary reuses Durtal’s statistics, ratings, date and duration controls.

## Completion notes

Use `python3 scripts/qa/preview-local.py --port 3548 --start --seed-shows` after building, with the TMDB read token configured locally. The opt-in seed adds Mr Inbetween, the UK Utopia, Peaky Blinders and Industry to a disposable watchlist. Run `node scripts/qa/journeys.mjs --disposable http://127.0.0.1:3548 shows` to check actor search, watch, undo and reload.

The local run passed 9,383 Vitest tests across 902 files, 14 Python test modules, type checking and the production build. The eBook simulator used the system Python interpreter. The Shows page measured 71 KB. Browser checks covered Chromium and WebKit, including narrow portrait and landscape emulation. A separate sacrificial series verified backups, removal, restoration and history. Live migration, deployment and physical phone acceptance remain separate.
