// Shared utilities for catalog session API routes.

const SESSION_FIELDS = [
  "shop_name", "slug_candidate", "owner_email", "whatsapp",
  "instagram_url", "city", "address", "delivery_notes",
  "primary_color", "secondary_color", "bg_color",
  "currency", "timezone", "plan_id",
  "client_brief", "style_notes", "images",
] as const;

type SessionField = (typeof SESSION_FIELDS)[number];

/** Returns only the allowed session fields from an arbitrary payload. */
export function sanitizeSessionFields(body: Record<string, unknown>): Partial<Record<SessionField, unknown>> {
  const out: Partial<Record<SessionField, unknown>> = {};
  for (const k of SESSION_FIELDS) {
    if (k in body && body[k] !== undefined) out[k] = body[k];
  }
  return out;
}
