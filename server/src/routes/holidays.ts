/** Hari libur (FR-DSH-13). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { requireRole } from "../lib/rbac.ts";
import { isPayrollLocked } from "../lib/payroll.ts";

export const holidayRoutes = new Router();

holidayRoutes.get("/api/holidays", async (ctx) => {
  const year = ctx.query.get("year");
  const rows = year
    ? all("SELECT * FROM holidays WHERE date >= ? AND date <= ? ORDER BY date", `${year}-01-01`, `${year}-12-31`)
    : all("SELECT * FROM holidays ORDER BY date");
  return ctx.json({ items: rows });
}, { auth: "user" });

holidayRoutes.post("/api/holidays", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["date", "name"]);
  if (isPayrollLocked(String(body.date))) {
    throw new HttpError(409, `Periode ${String(body.date).slice(0, 7)} sudah dikunci payroll.`, "payroll_locked");
  }
  try {
    const id = insert("holidays", { date: String(body.date), name: String(body.name).slice(0, 100), is_national: body.is_national === false ? 0 : 1 });
    audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "holiday.created", objectType: "holiday", objectId: id, detail: body, ip: ctx.ip });
    return ctx.json({ id, ok: true }, 201);
  } catch {
    throw new HttpError(409, "Tanggal libur sudah ada.", "duplicate");
  }
}, { auth: "user" });

holidayRoutes.delete("/api/holidays/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const holiday = get<{ date: string }>("SELECT date FROM holidays WHERE id = ?", Number(ctx.params.id));
  if (holiday && isPayrollLocked(holiday.date)) {
    throw new HttpError(409, `Periode ${holiday.date.slice(0, 7)} sudah dikunci payroll.`, "payroll_locked");
  }
  run("DELETE FROM holidays WHERE id = ?", Number(ctx.params.id));
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "holiday.deleted", objectType: "holiday", objectId: Number(ctx.params.id), ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });
