-- Migration 066: business_lifecycle
--
-- Adds 'archived' as a valid restaurant status and 'is_test' as an explicit
-- classification flag, independent of status.
--
-- Security model for unavailability page
-- ────────────────────────────────────────
-- The catalog page at /r/[slug] must show a neutral "unavailable" page when a
-- restaurant is suspended or archived, instead of a plain 404.
--
-- A broad anon SELECT policy (status IN ('active','suspended','archived')) would
-- allow mass enumeration of all non-active stores. That is unnecessary: the page
-- only needs to resolve a single slug to its status.
--
-- Solution: the existing anon policy (status = 'active') is left unchanged.
-- A SECURITY DEFINER function get_catalog_status(p_slug) performs the targeted
-- lookup for non-active restaurants.  Anon can call it only by exact slug;
-- the function returns nothing for onboarding, deleted, or truly absent slugs.
-- No sensitive columns are exposed (no suspension_reason, is_test, timezone,
-- payment data, or administrative fields).
--
-- Changes:
--   1. Extend restaurants.status CHECK: 'archived' added.
--   2. Add is_test boolean column (classification only, default false).
--   3. Add get_catalog_status(p_slug): returns status text for suspended/archived
--      restaurants. SECURITY DEFINER, search_path fixed, minimal output.
--   4. Update get_restaurant_slug_by_host: routes suspended/archived domains so
--      the proxy delivers /r/[slug] and the catalog page renders the unavailable
--      page. Excludes deleted and onboarding restaurants.

-- ── 1. Extend status check ────────────────────────────────────────────────────

ALTER TABLE restaurants
  DROP CONSTRAINT IF EXISTS restaurants_status_check;

ALTER TABLE restaurants
  ADD CONSTRAINT restaurants_status_check
  CHECK (status IN ('onboarding', 'active', 'suspended', 'archived'));

-- ── 2. Add is_test flag ───────────────────────────────────────────────────────

ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN restaurants.is_test IS
  'True when this account is used for internal testing or demos. '
  'Independent of status: a test account may be active, suspended or archived. '
  'Only platform_admin can change this flag.';

CREATE INDEX IF NOT EXISTS restaurants_is_test_idx
  ON restaurants (is_test)
  WHERE is_test = true;

-- ── 3. SECURITY DEFINER lookup for catalog unavailability ─────────────────────
-- Purpose: allow the catalog page to show "unavailable" instead of 404 for
--          suspended and archived stores without expanding the anon SELECT policy.
-- Design decisions:
--   · Takes slug as input → no enumeration possible (no wildcard / full-table scan).
--   · Returns ONLY operational status ('suspended' | 'archived').
--     Does NOT return: id, name, currency, suspension_reason, is_test, timestamps.
--   · Returns NULL for onboarding, deleted, or truly absent slugs (→ 404).
--   · SECURITY DEFINER bypasses RLS so it can see non-active rows.
--   · search_path = public prevents search_path injection attacks.
--   · GRANT EXECUTE limited to anon and authenticated.

CREATE OR REPLACE FUNCTION get_catalog_status(p_slug text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT status
  FROM   public.restaurants
  WHERE  slug       = lower(trim(p_slug))
    AND  deleted_at IS NULL
    AND  status     IN ('suspended', 'archived')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION get_catalog_status(text) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION get_catalog_status(text) TO anon;
GRANT  EXECUTE ON FUNCTION get_catalog_status(text) TO authenticated;

COMMENT ON FUNCTION get_catalog_status(text) IS
  'Returns the status of a suspended or archived restaurant identified by slug. '
  'Used by the catalog page to show a neutral unavailability notice. '
  'Returns NULL for active, onboarding, deleted, or non-existent slugs. '
  'SECURITY DEFINER: bypasses anon SELECT policy intentionally. '
  'Exposes only: status text. No PII, no administrative data, no enumeration.';

-- ── 4. Update get_restaurant_slug_by_host ─────────────────────────────────────
-- Route custom-domain requests for suspended/archived restaurants to /r/[slug]
-- so the catalog page (not the proxy) renders the appropriate unavailability page.
-- Deleted and onboarding restaurants are still excluded → proxy returns 404.
-- The function returns only the slug (already public information).

CREATE OR REPLACE FUNCTION get_restaurant_slug_by_host(p_host text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.slug
  FROM   public.restaurant_domains rd
  JOIN   public.restaurants r ON r.id = rd.restaurant_id
  WHERE  rd.host   = lower(trim(p_host))
    AND  rd.status = 'active'
    AND  r.deleted_at IS NULL
    AND  r.status IN ('active', 'suspended', 'archived')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION get_restaurant_slug_by_host(text) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION get_restaurant_slug_by_host(text) TO anon;
GRANT  EXECUTE ON FUNCTION get_restaurant_slug_by_host(text) TO authenticated;
