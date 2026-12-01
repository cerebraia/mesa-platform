// Regression test: catbar category selection must work after plain clicks,
// after arrow navigation, and after a mouse drag.
//
// Tests the pure state-machine logic that mirrors CatBarScroller in
// public-menu-client.tsx. No DOM / React required.

import test from "node:test";
import assert from "node:assert/strict";

// ── Minimal replica of CatBarScroller drag state machine ─────────

type DragState = { active: boolean; startX: number; scrollStart: number; moved: number };
type FlagRef   = { current: boolean };
type ClassSet  = Set<string>;

function mousedown(drag: DragState, flag: FlagRef, x: number): void {
  drag.active    = true;
  drag.startX    = x;
  drag.scrollStart = 0;
  drag.moved     = 0;
  flag.current   = false;
  // ✅ Fix: --grabbing is NOT added here (the original bug was adding it here,
  // which set pointer-events:none on tabs and broke click delivery).
}

function mousemove(drag: DragState, classes: ClassSet, x: number): void {
  if (!drag.active) return;
  drag.moved = Math.abs(x - drag.startX);
  // --grabbing is added only once the drag threshold is exceeded
  if (drag.moved > 4) classes.add("rm-catbar-inner--grabbing");
}

function mouseup(drag: DragState, flag: FlagRef, classes: ClassSet): void {
  if (!drag.active) return;
  drag.active = false;
  classes.delete("rm-catbar-inner--grabbing");
  if (drag.moved > 4) {
    flag.current = true;
    // The 100 ms setTimeout in the real component resets this for keyboard nav;
    // in tests we simulate the reset where needed.
  }
}

// Returns true when the click should be allowed (not suppressed).
function clickCapture(flag: FlagRef): boolean {
  if (flag.current) { flag.current = false; return false; }
  return true;
}

// ── Tests ─────────────────────────────────────────────────────────

test("simple click: tab onClick fires (no drag, no suppression)", () => {
  const drag: DragState = { active: false, startX: 0, scrollStart: 0, moved: 0 };
  const flag: FlagRef   = { current: false };
  const classes         = new Set<string>();

  mousedown(drag, flag, 100);
  // no mousemove
  mouseup(drag, flag, classes);

  assert.equal(clickCapture(flag), true,
    "Click must be allowed when the user simply presses and releases a tab");
});

test("simple click: --grabbing class is never added during a plain click", () => {
  const drag: DragState = { active: false, startX: 0, scrollStart: 0, moved: 0 };
  const flag: FlagRef   = { current: false };
  const classes         = new Set<string>();

  mousedown(drag, flag, 100);
  assert.equal(classes.has("rm-catbar-inner--grabbing"), false,
    "--grabbing must NOT be added on mousedown — the CSS rule would set pointer-events:none on tabs");

  mouseup(drag, flag, classes);
  assert.equal(classes.has("rm-catbar-inner--grabbing"), false,
    "--grabbing must NOT be present after a plain click");
});

test("real drag: --grabbing added after threshold, removed on mouseup", () => {
  const drag: DragState = { active: false, startX: 0, scrollStart: 0, moved: 0 };
  const flag: FlagRef   = { current: false };
  const classes         = new Set<string>();

  mousedown(drag, flag, 100);
  assert.equal(classes.has("rm-catbar-inner--grabbing"), false, "not yet grabbing before movement");

  mousemove(drag, classes, 110); // +10 px > threshold
  assert.equal(classes.has("rm-catbar-inner--grabbing"), true, "--grabbing added once threshold exceeded");

  mouseup(drag, flag, classes);
  assert.equal(classes.has("rm-catbar-inner--grabbing"), false, "--grabbing removed on mouseup");
});

test("real drag: spurious click right after mouseup is suppressed", () => {
  const drag: DragState = { active: false, startX: 0, scrollStart: 0, moved: 0 };
  const flag: FlagRef   = { current: false };
  const classes         = new Set<string>();

  mousedown(drag, flag, 100);
  mousemove(drag, classes, 160); // 60 px drag
  mouseup(drag, flag, classes);

  assert.equal(flag.current, true, "flag set after drag");
  assert.equal(clickCapture(flag), false, "spurious click right after drag must be suppressed");
  assert.equal(flag.current, false, "flag reset after suppression");
});

test("click after drag (once flag resets) activates the tab", () => {
  const drag: DragState = { active: false, startX: 0, scrollStart: 0, moved: 0 };
  const flag: FlagRef   = { current: false };
  const classes         = new Set<string>();

  // 1. Drag
  mousedown(drag, flag, 100);
  mousemove(drag, classes, 160);
  mouseup(drag, flag, classes);

  // 2. Simulate the 100 ms setTimeout that resets the flag in the real component
  flag.current = false;

  // 3. Next click
  mousedown(drag, flag, 200);
  mouseup(drag, flag, classes);
  assert.equal(clickCapture(flag), true, "click must be allowed after drag flag has been reset");
});

test("multiple sequential clicks all activate (no residual drag state)", () => {
  const drag: DragState = { active: false, startX: 0, scrollStart: 0, moved: 0 };
  const flag: FlagRef   = { current: false };
  const classes         = new Set<string>();

  for (let i = 0; i < 5; i++) {
    mousedown(drag, flag, 50 + i * 20);
    mouseup(drag, flag, classes);
    assert.equal(clickCapture(flag), true, `click ${i + 1} must be allowed`);
  }
});

test("small movement under threshold does not set drag flag", () => {
  const drag: DragState = { active: false, startX: 0, scrollStart: 0, moved: 0 };
  const flag: FlagRef   = { current: false };
  const classes         = new Set<string>();

  mousedown(drag, flag, 100);
  mousemove(drag, classes, 103); // 3 px — under 4 px threshold
  mouseup(drag, flag, classes);

  assert.equal(classes.has("rm-catbar-inner--grabbing"), false, "--grabbing not added for sub-threshold movement");
  assert.equal(flag.current, false, "drag flag not set for sub-threshold movement");
  assert.equal(clickCapture(flag), true, "click allowed after sub-threshold movement");
});
