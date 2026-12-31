# Task 1194 — Stop requesting missing covers repeatedly

**Status** Implemented

**Created** 2026-12-31

**Priority** LOW

**Type** Performance

**Depends On** 1174

**Blocks** None

## Overview

SLN-1438. Book cards retried failed downloads with different URLs even when the artwork was missing.

## Implementation Details

Use the shared image component's fallback immediately. Keep the hidden title, the responsive image sizes, cropping and priority. A replacement or new version starts a fresh load. A transient failure can recover on a new visit.

## Verification

Simulate a failed cover, advance beyond the old retry timers, then supply a replacement URL. Verify request counts and letter placement in real browser engines, including errors before the page becomes interactive.
