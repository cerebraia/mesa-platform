// /admin/estadisticas — Platform analytics dashboard
// Auth and platform_admin authorization are handled by admin/layout.tsx.

import { AdminStatsClient } from "./stats-client";

export const dynamic = "force-dynamic";

export default function AdminEstadisticasPage() {
  return <AdminStatsClient />;
}
