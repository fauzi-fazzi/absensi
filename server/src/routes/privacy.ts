/** Hak subjek data: permintaan akses/koreksi/penghapusan data wajah (US-E09, NFR-SEC-05). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run, tx, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { requireRole } from "../lib/rbac.ts";
import { guardSelfAction } from "../lib/sod.ts";
import { notifyEmployee } from "./helpers.ts";

export const privacyRoutes = new Router();

privacyRoutes.post("/api/privacy/requests", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["type"]);
  if (!["delete", "update", "export"].includes(body.type)) throw new HttpError(422, "Jenis permintaan tidak valid.", "validation_error");
  const employeeId = body.employee_id && ["hrd", "superadmin"].includes(ctx.user!.role) ? Number(body.employee_id) : ctx.user!.employeeId;
  if (!employeeId) throw new HttpError(403, "Akun tidak terhubung ke karyawan.", "no_employee");
  const id = insert("data_requests", { employee_id: employeeId, type: body.type, note: body.note ? String(body.note).slice(0, 500) : null });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: `privacy.${body.type}_requested`, objectType: "employee", objectId: employeeId, detail: { request_id: id, note: body.note ?? null }, ip: ctx.ip });
  return ctx.json({ id, ok: true, message: "Permintaan diterima. HRD akan memproses sesuai kebijakan perlindungan data pribadi." }, 201);
}, { auth: "user", rate: 10 });

privacyRoutes.get("/api/privacy/requests", async (ctx) => {
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  if (ctx.user!.role === "employee") { conds.push("dr.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1); }
  const rows = all<any>(
    `SELECT dr.*, e.name AS employee_name, e.nip FROM data_requests dr JOIN employees e ON e.id = dr.employee_id
     WHERE ${conds.join(" AND ")} ORDER BY dr.created_at DESC LIMIT 200`, ...params);
  return ctx.json({ items: rows });
}, { auth: "user" });

privacyRoutes.post("/api/privacy/requests/:id/process", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  const req = get<any>("SELECT * FROM data_requests WHERE id = ?", id);
  if (!req) throw new HttpError(404, "Permintaan tidak ditemukan", "not_found");
  guardSelfAction(ctx.user!, req.employee_id, "memproses permintaan data pribadi sendiri", ctx.ip);
  const body = await ctx.body();
  requireFields(body, ["status"]);
  if (!["processing", "done", "rejected"].includes(body.status)) throw new HttpError(422, "Status tidak valid.", "validation_error");
  if (req.type === "delete" && body.status === "done") {
    tx(() => {
      run("UPDATE consents SET revoked_at = ? WHERE employee_id = ? AND revoked_at IS NULL", new Date().toISOString(), req.employee_id);
      run("DELETE FROM face_templates WHERE employee_id = ?", req.employee_id);
      update("employees", req.employee_id, { enrollment_status: "not_enrolled", updated_at: new Date().toISOString() });
    });
    notifyEmployee(req.employee_id, "Data wajah dihapus", "Permintaan penghapusan data wajah Anda telah diproses. Anda dapat mendaftar ulang kapan saja.", "success", "#/my-privacy");
  } else if (body.status === "done") {
    notifyEmployee(req.employee_id, "Permintaan data diproses", `Permintaan ${req.type} Anda telah diproses HRD.`, "success", "#/my-privacy");
  }
  update("data_requests", id, { status: body.status, processed_at: new Date().toISOString(), processed_by: ctx.user!.id });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: `privacy.request_${body.status}`, objectType: "data_request", objectId: id, detail: { employee_id: req.employee_id, type: req.type }, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });
