-- Migration 056: suspension_reason in restaurants
--
-- Adds a structured reason for suspension separate from free-text audit notes.
-- The catalog uses this to decide whether to show a neutral message; the reason
-- itself is never exposed to visitors.
--
-- suspension_reason values:
--   'payment'      — falta de pago (el motivo más común en producción)
--   'policy'       — incumplimiento de términos
--   'admin_hold'   — retención administrativa (revisión interna)
--   'other'        — otro motivo indicado en el audit log
--
-- suspended_at: timestamp when the restaurant was last suspended.
-- These columns are only readable/writable by platform_admin (server actions).
-- Anon SELECT on restaurants only reads: id, name, slug, status, currency (migration 005).

ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS suspension_reason text
    CHECK (suspension_reason IS NULL OR
           suspension_reason IN ('payment','policy','admin_hold','other')),
  ADD COLUMN IF NOT EXISTS suspended_at timestamptz;

COMMENT ON COLUMN restaurants.suspension_reason IS
  'Internal reason for suspension. Never shown to visitors or owners.';
COMMENT ON COLUMN restaurants.suspended_at IS
  'Timestamp of the most recent suspension. Set by admin action; cleared on reactivation.';
