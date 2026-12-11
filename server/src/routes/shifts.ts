/** Manajemen shift & penugasan (FR-DSH-02). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run, tx, update } from "../db/index.ts";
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

/** Setup cepat: buat/perbarui shift default dan opsional terapkan ke semua karyawan aktif. */
shiftRoutes.post("/api/shifts/apply-default", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  validateShift(body);
  const name = String(body.name).slice(0, 80);
  const data = {
    name, start_time: body.start_time, end_time: body.end_time,
    tolerance_min: Number(body.tolerance_min ?? 15), break_min: Number(body.break_min ?? 60),
    crosses_midnight: body.end_time <= body.start_time ? 1 : 0,
    timezone: body.timezone || "Asia/Jakarta", is_active: 1,
  };
  let shift = get<any>("SELECT * FROM shifts WHERE name = ? ORDER BY id LIMIT 1", name);
  const shiftId = shift ? (update("shifts", shift.id, data), shift.id) : insert("shifts", data);
  let assigned = 0;
  if (body.apply_to_all) {
    const today = new Date().toISOString().slice(0, 10);
    const employees = all<{ id: number }>("SELECT id FROM employees WHERE status = 'active'");
    tx(() => {
      for (const e of employees) {
        run("UPDATE shift_assignments SET effective_to = ? WHERE employee_id = ? AND effective_to IS NULL", today, e.id);
        insert("shift_assignments", { employee_id: e.id, shift_id: shiftId, effective_from: today, effective_to: null });
      }
    });
    assigned = employees.length;
  }
  audit({
    actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "shift.apply_default",
    objectType: "shift", objectId: shiftId, detail: { ...data, assigned }, ip: ctx.ip,
  });
  return ctx.json({ ok: true, shift_id: shiftId, assigned });
}, { auth: "user", rate: 30 });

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
  requireFields(body, ["shift_id", "effective_from"]);
  const employeeIds: number[] = Array.isArray(body.employee_ids) && body.employee_ids.length
    ? body.employee_ids.map(Number)
    : (body.employee_id ? [Number(body.employee_id)] : []);
  if (!employeeIds.length) throw new HttpError(422, "Pilih minimal satu karyawan.", "validation_error");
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

/* ------------------- Rotasi shift bergantian (FR-DSH-02) ------------------ */

function parseRotation(r: any) {
  let pattern: any[] = [];
  try { pattern = JSON.parse(r.pattern); } catch { pattern = []; }
  const shifts = all<any>("SELECT id, name, start_time, end_time FROM shifts");
  const map = new Map(shifts.map((s: any) => [s.id, s]));
  const steps = pattern.map((p: any) => ({
    shift_id: Number(p.shift_id),
    days: Number(p.days),
    shift_name: map.get(Number(p.shift_id))?.name ?? "(shift dihapus)",
    start_time: map.get(Number(p.shift_id))?.start_time ?? "-",
    end_time: map.get(Number(p.shift_id))?.end_time ?? "-",
  }));
  return { ...r, steps, cycle_days: steps.reduce((a, s) => a + (Number(s.days) || 0), 0) };
}

shiftRoutes.get("/api/shift-rotations", async (ctx) => {
  const rows = all<any>("SELECT * FROM shift_rotations ORDER BY name");
  return ctx.json({ items: rows.map(parseRotation) });
}, { auth: "user" });

shiftRoutes.post("/api/shift-rotations", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["name", "pattern"]);
  const pattern: any[] = Array.isArray(body.pattern) ? body.pattern : [];
  if (pattern.length < 2) throw new HttpError(422, "Pola rotasi minimal terdiri dari 2 langkah shift.", "validation_error");
  for (const step of pattern) {
    if (!step.shift_id || !(Number(step.days) >= 1)) throw new HttpError(422, "Setiap langkah memerlukan shift dan jumlah hari minimal 1.", "validation_error");
    if (!get("SELECT id FROM shifts WHERE id = ?", Number(step.shift_id))) throw new HttpError(404, `Shift #${step.shift_id} tidak ditemukan.`, "not_found");
  }
  try {
    const id = insert("shift_rotations", {
      name: String(body.name).slice(0, 80),
      pattern: JSON.stringify(pattern.map((s: any) => ({ shift_id: Number(s.shift_id), days: Math.max(1, Number(s.days)) }))),
    });
    audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "rotation.created", objectType: "shift_rotation", objectId: id, detail: { name: body.name, pattern }, ip: ctx.ip });
    return ctx.json({ id, ok: true }, 201);
  } catch {
    throw new HttpError(409, "Nama rotasi sudah digunakan.", "duplicate");
  }
}, { auth: "user" });

shiftRoutes.delete("/api/shift-rotations/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  const used = get<{ n: number }>("SELECT COUNT(*) n FROM rotation_assignments WHERE rotation_id = ?", id)?.n ?? 0;
  if (used) throw new HttpError(409, "Rotasi masih dipakai pada penugasan karyawan. Hapus penugasan terlebih dahulu.", "rotation_in_use");
  run("DELETE FROM shift_rotations WHERE id = ?", id);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "rotation.deleted", objectType: "shift_rotation", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });

shiftRoutes.get("/api/rotation-assignments", async (ctx) => {
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  if (ctx.query.get("employee_id")) { conds.push("ra.employee_id = ?"); params.push(Number(ctx.query.get("employee_id"))); }
  if (ctx.user!.role === "employee") { conds.push("ra.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1); }
  const rows = all<any>(
    `SELECT ra.*, sr.name AS rotation_name, e.name AS employee_name, e.nip
     FROM rotation_assignments ra
     JOIN shift_rotations sr ON sr.id = ra.rotation_id
     JOIN employees e ON e.id = ra.employee_id
     WHERE ${conds.join(" AND ")} ORDER BY ra.start_date DESC LIMIT 500`, ...params);
  return ctx.json({ items: rows });
}, { auth: "user" });

shiftRoutes.post("/api/rotation-assignments", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["rotation_id", "start_date"]);
  const ids: number[] = Array.isArray(body.employee_ids) && body.employee_ids.length
    ? body.employee_ids.map(Number)
    : (body.employee_id ? [Number(body.employee_id)] : []);
  if (!ids.length) throw new HttpError(422, "Pilih minimal satu karyawan.", "validation_error");
  if (!get("SELECT id FROM shift_rotations WHERE id = ?", Number(body.rotation_id))) throw new HttpError(404, "Rotasi tidak ditemukan.", "not_found");
  for (const employeeId of ids) {
    if (!get("SELECT id FROM employees WHERE id = ?", employeeId)) throw new HttpError(404, `Karyawan #${employeeId} tidak ditemukan.`, "not_found");
    insert("rotation_assignments", {
      employee_id: employeeId, rotation_id: Number(body.rotation_id),
      start_date: body.start_date, end_date: body.end_date ?? null,
    });
  }
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "rotation.assigned", objectType: "shift_rotation", objectId: Number(body.rotation_id), detail: { employees: ids, start_date: body.start_date, end_date: body.end_date ?? null }, ip: ctx.ip });
  return ctx.json({ ok: true, count: ids.length }, 201);
}, { auth: "user" });

shiftRoutes.delete("/api/rotation-assignments/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  run("DELETE FROM rotation_assignments WHERE id = ?", id);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "rotation.unassigned", objectType: "rotation_assignment", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });
