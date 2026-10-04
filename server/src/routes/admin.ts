/** Audit log & pengaturan sistem (FR-DSH-12, US-S02/S03). */
import { Router, HttpError, paginate } from "../lib/http.ts";
import { all, get, run, setSetting, setting } from "../db/index.ts";
import { requireRole } from "../lib/rbac.ts";
import { audit } from "../lib/audit.ts";
import { DEFAULT_SETTINGS } from "../config.ts";

export const adminRoutes = new Router();

adminRoutes.get("/api/audit", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 50, max: 200 });
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const q = ctx.query;
  if (q.get("action")) { conds.push("action LIKE ?"); params.push(`%${q.get("action")}%`); }
  if (q.get("actor")) { conds.push("actor_name LIKE ?"); params.push(`%${q.get("actor")}%`); }
  if (q.get("object_type")) { conds.push("object_type = ?"); params.push(q.get("object_type")); }
  if (q.get("from")) { conds.push("created_at >= ?"); params.push(new Date(q.get("from")! + "T00:00:00").toISOString()); }
  if (q.get("to")) { conds.push("created_at <= ?"); params.push(new Date(q.get("to")! + "T23:59:59").toISOString()); }
  const where = conds.join(" AND ");
  const total = get<{ n: number }>(`SELECT COUNT(*) n FROM audit_logs WHERE ${where}`, ...params)?.n ?? 0;
  const rows = all<any>(`SELECT * FROM audit_logs WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  return ctx.json({ items: rows, total, page, limit });
}, { auth: "user" });

adminRoutes.get("/api/settings", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const rows = all<any>("SELECT key, value, updated_at, updated_by FROM settings ORDER BY key");
  return ctx.json({ items: rows, defaults: DEFAULT_SETTINGS });
}, { auth: "user" });

adminRoutes.put("/api/settings", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const body = await ctx.body();
  if (!body || typeof body !== "object") throw new HttpError(422, "Body harus berupa objek key-value.", "validation_error");
  const changes: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    const str = String(value);
    const before = setting(key);
    if (before !== str) changes[key] = str;
    setSetting(key, str, ctx.user!.id);
  }
  if (Object.keys(changes).length) {
    audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "settings.updated", objectType: "settings", objectId: "global", detail: changes, ip: ctx.ip });
  }
  return ctx.json({ ok: true, updated: Object.keys(changes).length, changes });
}, { auth: "user", rate: 30 });
