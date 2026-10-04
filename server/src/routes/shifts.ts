/** Manajemen shift & penugasan (FR-DSH-02). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { requireRole } from "../lib/rbac.ts";

export const shiftRoutes = new Router();

function validateShift(body: any) {
  requireFields(body, ["name", "start_time", "end_time"]);
  const re = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!re.test(body.start_time) || !re.test(body.end_time)) throw new HttpError(422, "Format jam harus HH:MM.", "validation_error");
}

shiftRoutes.get("/api/shifts", async (ctx) => {
  return ctx.json({ items: all("SELECT * FROM shifts ORDER BY start_time") });
}, { auth: "user" });

shiftRoutes.post("/api/shifts", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  validateShift(body);
  const id = insert("shifts", {
    name: String(body.name).slice(0, 80), start_time: body.start_time, end_time: body.end_time,
    tolerance_min: Number(body.tolerance_min ?? 15), break_min: Number(body.break_min ?? 60),
    crosses_midnight: body.crosses_midnight ? 1 : (body.end_time <= body.start_time ? 1 : 0),
    timezone: body.timezone || "Asia/Jakarta",
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "shift.created", objectType: "shift", objectId: id, detail: body, ip: ctx.ip });
  return ctx.json({ id, ok: true }, 201);
}, { auth: "user" });

shiftRoutes.put("/api/shifts/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  if (!get("SELECT id FROM shifts WHERE id = ?", id)) throw new HttpError(404, "Shift tidak ditemukan", "not_found");
  const body = await ctx.body();
  validateShift(body);
  update("shifts", id, {
    name: String(body.name).slice(0, 80), start_time: body.start_time, end_time: body.end_time,
    tolerance_min: Number(body.tolerance_min ?? 15), break_min: Number(body.break_min ?? 60),
    crosses_midnight: body.crosses_midnight ? 1 : (body.end_time <= body.start_time ? 1 : 0),
    timezone: body.timezone || "Asia/Jakarta", is_active: body.is_active === false ? 0 : 1,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "shift.updated", objectType: "shift", objectId: id, detail: body, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });

shiftRoutes.delete("/api/shifts/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  const used = get<{ n: number }>("SELECT COUNT(*) n FROM shift_assignments WHERE shift_id = ?", id)?.n ?? 0;
  if (used) throw new HttpError(409, "Shift masih dipakai pada penugasan. Hapus penugasan terlebih dahulu.", "shift_in_use");
  run("DELETE FROM shifts WHERE id = ?", id);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "shift.deleted", objectType: "shift", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });

/* ----------------------------- Penugasan shift ---------------------------- */

shiftRoutes.get("/api/shift-assignments", async (ctx) => {
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  if (ctx.query.get("employee_id")) { conds.push("sa.employee_id = ?"); params.push(Number(ctx.query.get("employee_id"))); }
  if (ctx.user!.role === "employee") { conds.push("sa.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1); }
  const rows = all<any>(
    `SELECT sa.*, s.name AS shift_name, s.start_time, s.end_time, e.name AS employee_name, e.nip
     FROM shift_assignments sa JOIN shifts s ON s.id = sa.shift_id JOIN employees e ON e.id = sa.employee_id
     WHERE ${conds.join(" AND ")} ORDER BY sa.effective_from DESC, e.name LIMIT 500`, ...params);
  return ctx.json({ items: rows });
}, { auth: "user" });

shiftRoutes.post("/api/shift-assignments", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["employee_id", "shift_id", "effective_from"]);
  const employeeIds = Array.isArray(body.employee_ids) && body.employee_ids.length ? body.employee_ids.map(Number) : [Number(body.employee_id)];
  for (const employeeId of employeeIds) {
    get("SELECT id FROM employees WHERE id = ?", employeeId) || (() => { throw new HttpError(404, `Karyawan #${employeeId} tidak ditemukan`, "not_found"); })();
    if (body.effective_to) {
      run(`UPDATE shift_assignments SET effective_to = ? WHERE employee_id = ? AND (effective_to IS NULL OR effective_to > ?)`,
        body.effective_to, employeeId, body.effective_from);
    } else {
      run(`UPDATE shift_assignments SET effective_to = ? WHERE employee_id = ? AND (effective_to IS NULL OR effective_to > ?)`,
        body.effective_from, employeeId, body.effective_from);
    }
    insert("shift_assignments", {
      employee_id: employeeId, shift_id: Number(body.shift_id),
      effective_from: body.effective_from, effective_to: body.effective_to ?? null,
    });
  }
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "shift.assigned", objectType: "shift", objectId: body.shift_id, detail: { employees: employeeIds, from: body.effective_from, to: body.effective_to ?? null }, ip: ctx.ip });
  return ctx.json({ ok: true, count: employeeIds.length }, 201);
}, { auth: "user" });

shiftRoutes.delete("/api/shift-assignments/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  run("DELETE FROM shift_assignments WHERE id = ?", id);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "shift.unassigned", objectType: "shift_assignment", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });
