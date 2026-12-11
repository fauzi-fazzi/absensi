/** Health check untuk monitoring/uptime. Tidak menampilkan data sensitif. */
import { Router } from "../lib/http.ts";
import { get } from "../db/index.ts";
import { config } from "../config.ts";
import { lastBackupAt } from "../jobs/backup.ts";

export const healthRoutes = new Router();
const startedAt = Date.now();

healthRoutes.get("/api/health", async (ctx) => {
  let dbOk = true;
  let pendingExports = 0;
  try {
    get("SELECT 1");
    pendingExports = get<{ n: number }>("SELECT COUNT(*) n FROM export_jobs WHERE status IN ('queued','processing')")?.n ?? 0;
  } catch { dbOk = false; }
  const body = {
    status: dbOk ? "ok" : "degraded",
    version: config.version,
    time: new Date().toISOString(),
    uptime_sec: Math.round((Date.now() - startedAt) / 1000),
    database: dbOk ? "ok" : "error",
    pending_exports: pendingExports,
    last_backup_at: lastBackupAt() ?? null,
  };
  return ctx.json(body, dbOk ? 200 : 503);
}, { auth: "none", rate: 120 });
