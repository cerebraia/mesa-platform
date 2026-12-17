-- Migration 053: catalog_info_section in restaurant_config
--
-- Adds optional jsonb column for a per-store informational section
-- rendered after the product grid in the public catalog.
--
-- Expected shape (all fields optional):
--   {
--     "title":    string,
--     "body":     string,          -- supports \n line breaks
--     "wa_button": boolean,        -- shows a WhatsApp CTA
--     "guides": [                  -- expandable image panels (details/summary)
--       { "title": string, "path": string }  -- path relative to restaurant-assets
--     ]
--   }
--
-- null = section not shown (all stores not explicitly configured keep null).
-- AGENTS.md rule: every column in the anon SELECT must have GRANT SELECT here.

ALTER TABLE restaurant_config
  ADD COLUMN IF NOT EXISTS catalog_info_section jsonb;

-- Required: without this grant the entire anon config query returns null,
-- breaking all catalog themes (see AGENTS.md rule 1).
GRANT SELECT (catalog_info_section) ON restaurant_config TO anon;
