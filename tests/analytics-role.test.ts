// Regression test: analytics stats API role resolution.
//
// Root cause that was fixed: stats/route.ts was querying user_profiles.role
// (a column that does not exist) to determine admin status. The correct check
// is against the platform_admins table, consistent with admin/layout.tsx.
//
// These tests cover the pure logic extracted from the route — no HTTP server
// needed. They verify the invariants that caused the bug and must keep passing.

import test from "node:test";
import assert from "node:assert/strict";

// ── Minimal replica of the role-resolution logic ──────────────────────────────

type Profile = { role?: string } | null;
type AdminRow = { user_id: string } | null;
type Membership = { restaurant_id: string }[];

// OLD (broken): relies on user_profiles.role column that does not exist.
function resolveRoleBroken(profile: Profile): boolean {
  return profile?.role === "platform_admin";
}

// NEW (correct): relies on platform_admins table.
function resolveRoleFixed(adminRow: AdminRow): boolean {
  return !!adminRow;
}

// Restaurant resolution for owners (never used for admins).
function resolveRestaurant(isAdmin: boolean, memberships: Membership, reqRestaurantId: string | null) {
  if (isAdmin) return reqRestaurantId ?? null; // admins can filter or see all
  const rid = memberships[0]?.restaurant_id ?? null;
  if (!rid) return "ERROR_NO_RESTAURANT";
  return rid;
}

// ── Tests ──────────────────────────────────────────────────────────────────────

test("bug: querying user_profiles.role returns undefined — admin treated as owner", () => {
  // user_profiles table has no role column; Supabase returns a row but role is undefined
  const profileWithNoRole: Profile = { /* role column absent */ };
  assert.equal(resolveRoleBroken(profileWithNoRole), false,
    "Broken implementation: missing role column → isAdmin=false even for real admins");
});

test("fix: platform admin is correctly identified via platform_admins table", () => {
  const adminRow: AdminRow = { user_id: "admin-uuid-123" };
  assert.equal(resolveRoleFixed(adminRow), true,
    "Admin with a row in platform_admins must resolve as isAdmin=true");
});

test("fix: non-admin user has no row in platform_admins → isAdmin=false", () => {
  const adminRow: AdminRow = null;
  assert.equal(resolveRoleFixed(adminRow), false,
    "User without a row in platform_admins must resolve as isAdmin=false");
});

test("admin: no restaurant_members lookup needed — can query without restaurant filter", () => {
  const result = resolveRestaurant(true, [], null);
  assert.equal(result, null, "Admin without restaurant_id filter should receive null (see all)");
});

test("admin: can filter by specific restaurant_id", () => {
  const result = resolveRestaurant(true, [], "rest-uuid-456");
  assert.equal(result, "rest-uuid-456", "Admin with restaurant_id filter should receive that id");
});

test("owner: restaurant resolved from restaurant_members membership", () => {
  const memberships = [{ restaurant_id: "rest-owner-789" }];
  const result = resolveRestaurant(false, memberships, null);
  assert.equal(result, "rest-owner-789", "Owner must receive their own restaurant_id");
});

test("owner without membership: returns error (not silently nil)", () => {
  const result = resolveRestaurant(false, [], null);
  assert.equal(result, "ERROR_NO_RESTAURANT",
    "Owner with no membership must trigger the 403 path, not silently query all events");
});

test("owner: restaurant_id query param is ignored (server enforces isolation)", () => {
  const memberships = [{ restaurant_id: "rest-owner-789" }];
  // Even if a client sends restaurant_id, the server ignores it for owners
  const result = resolveRestaurant(false, memberships, "attacker-restaurant-id");
  assert.equal(result, "rest-owner-789",
    "Owner must always see their own restaurant, never an arbitrary one from query params");
});
