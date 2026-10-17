# Task 0876: Associate DatePicker labels with their buttons

**Status**: In Progress
**Created**: 2026-10-18
**Priority**: HIGH
**Type**: Fix
**Depends On**: SLN-932 item 1
**Blocks**: Final native reading date-field label checks

## Overview

DatePicker accepted an optional ID but used an absent ID for both its label and button. ReadingDateField and other callers that omit an ID therefore rendered a visible label without an associated control.

## Implementation Details

- Call React `useId` unconditionally and use its stable value only when the caller supplies no ID.
- Preserve explicit IDs and use the same resolved ID for the existing label and button.
- Leave calendar limits, selection, surface ownership, focus restoration, styles and date values unchanged.
- Add coverage for multiple generated IDs, rerenders, explicit-ID transitions, ReadingDateField labels, and server rendering/hydration with and without StrictMode.

## Completion Notes

Focused validation passed in an isolated copy: all 28 tests across the label, calendar-limit and surface-ownership suites passed with no failures or skips. The full nonincremental TypeScript check passed. Validation took 28.388 seconds, including the 22.411-second typecheck; source remained unchanged and owned processes and temporary dependency links were cleaned up.

This addresses only SLN-932 item 1, the DatePicker label slice. The remaining SLN-932 items stay open. Native acceptance, the full `pnpm test:local` suite and final integration checks remain pending.
