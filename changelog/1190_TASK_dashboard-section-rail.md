# Task 1190 — Dashboard section rail spacing

**Status** Completed on the feature branch

**Created** 2026-12-31

**Priority** MEDIUM

**Type** Fix

**Depends On** 1189

**Blocks** None

## Overview

The desktop section indicator and its outline sit 20px from the right edge. The scrollbar and phone section menu keep their existing behaviour.

## Implementation Details

The dashboard reserves symmetric gutters for fine pointers, including space for the full 24px hover target. The wider outer frame preserves the original maximum content width. The alignment audit checks the clearance on both sides of the target.

## Completion Notes

Checked the indicator at widths from 768 to 1600px, including the transition to the mobile menu. Covered hover, keyboard navigation, scrolling and the clearance checks.
