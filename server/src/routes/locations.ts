/** Lokasi kerja & geofence + penugasan luar (FR-GEO-01/05). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run, setting, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { requireRole } from "../lib/rbac.ts";
import { notifyEmployee, notifyManagement } from "./helpers.ts";

export const locationRoutes = new Router();

/** Validasi & normalisasi penugasan luar (radius, rentang waktu, koordinat). */
function normalizeFieldWindow(body: any) {
  const radius = body.radius_m != null ? Number(body.radius_m) : 200;
  if (!Number.isFinite(radius) || radius < 10 || radius > 5000) {
    throw new HttpError(422, "Radius harus antara 10 dan 5000 meter.", "validation_error");
  }
  const start = new Date(body.start_at), end = new Date(body.end_at);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new HttpError(422, "Waktu mulai/selesai tidak valid.", "validation_error");
  }
  if (end <= start) throw new HttpError(422, "Waktu selesai harus setelah waktu mulai.", "validation_error");
  if (end.getTime() - start.getTime() > 31 * 86400000) {
    throw new HttpError(422, "Durasi tugas luar maksimal 31 hari. Ajukan ulang bila lebih lama.", "validation_error");
  }
  let lat = body.lat != null && body.lat !== "" ? Number(body.lat) : null;
  let lng = body.lng != null && body.lng !== "" ? Number(body.lng) : null;
  if (body.location_id) {
    const loc = get<any>("SELECT lat, lng FROM locations WHERE id = ? AND is_active = 1", Number(body.location_id));
    if (!loc) throw new HttpError(422, "Lokasi tidak ditemukan atau nonaktif.", "validation_error");
    if (lat == null) lat = loc.lat;
    if (lng == null) lng = loc.lng;
  }
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new HttpError(422, "Isi lokasi (location_id) atau koordinat (lat/lng).", "validation_error");
  }
  return { lat, lng, radius, startAt: start.toISOString(), endAt: end.toISOString() };
}

/** Manager hanya boleh menugaskan/menyetujui karyawan di departemennya. */
function assertTeamScope(user: { role: string; employeeId: number | null }, employeeId: number) {
  if (user.role !== "manager") return;
  const emp = get<any>("SELECT department_id FROM employees WHERE id = ?", employeeId);
  const me = get<any>("SELECT department_id FROM employees WHERE id = ?", user.employeeId ?? -1);
  if (!emp?.department_id || emp.department_id !== me?.department_id) {
    throw new HttpError(403, "Anda hanya dapat mengelola karyawan di departemen Anda.", "forbidden");
  }
}

function assertNoFieldOverlap(employeeId: number, startAt: string, endAt: string) {
  const row = get<any>(
    `SELECT id FROM field_assignments WHERE employee_id = ? AND start_at < ? AND end_at > ? LIMIT 1`,
    employeeId, endAt, startAt,
  );
  if (row) throw new HttpError(409, "Karyawan sudah memiliki penugasan luar pada rentang waktu tersebut.", "overlap");
}

function locationDto(l: any) {
  return {
    ...l,
    is_active: !!l.is_active,
    employee_count: l.employee_count ?? undefined,
    maps_url: `https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lng}#map=17/${l.lat}/${l.lng}`,
  };
}

locationRoutes.get("/api/locations", async (ctx) => {
  const isManager = ["hrd", "superadmin"].includes(ctx.user!.role);
  const rows = all<any>(
    `SELECT l.*, (SELECT COUNT(*) FROM employee_locations el WHERE el.location_id = l.id) AS employee_count
     FROM locations l ${isManager ? "" : "WHERE l.is_active = 1"} ORDER BY l.name`);
  return ctx.json({ items: rows.map(locationDto) });
}, { auth: "user" });

locationRoutes.post("/api/locations", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["code", "name", "lat", "lng"]);
  if (!Number.isFinite(Number(body.lat)) || !Number.isFinite(Number(body.lng))) throw new HttpError(422, "Koordinat tidak valid.", "validation_error");
  const id = insert("locations", {
    code: String(body.code).toUpperCase().slice(0, 20), name: String(body.name).slice(0, 100),
    address: body.address ?? null, lat: Number(body.lat), lng: Number(body.lng),
    radius_m: Number(body.radius_m ?? 100), policy: body.policy === "flexible" ? "flexible" : "strict",
    timezone: body.timezone || "Asia/Jakarta",
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "location.created", objectType: "location", objectId: id, detail: body, ip: ctx.ip });
  return ctx.json({ id, ok: true }, 201);
}, { auth: "user" });

locationRoutes.put("/api/locations/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  if (!get("SELECT id FROM locations WHERE id = ?", id)) throw new HttpError(404, "Lokasi tidak ditemukan", "not_found");
  const body = await ctx.body();
  requireFields(body, ["name", "lat", "lng"]);
  const data: any = {
    name: String(body.name).slice(0, 100), address: body.address ?? null,
    lat: Number(body.lat), lng: Number(body.lng),
    radius_m: Number(body.radius_m ?? 100), policy: body.policy === "flexible" ? "flexible" : "strict",
    timezone: body.timezone || "Asia/Jakarta", is_active: body.is_active === false ? 0 : 1,
  };
  if (body.code) data.code = String(body.code).toUpperCase().slice(0, 20);
  update("locations", id, data);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "location.updated", objectType: "location", objectId: id, detail: body, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });

locationRoutes.get("/api/locations/:id/employees", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin", "manager"]);
  const rows = all<any>(
    `SELECT e.id, e.nip, e.name, d.name AS department_name FROM employee_locations el
     JOIN employees e ON e.id = el.employee_id LEFT JOIN departments d ON d.id = e.department_id
     WHERE el.location_id = ? ORDER BY e.name`, Number(ctx.params.id));
  return ctx.json({ items: rows });
}, { auth: "user" });

locationRoutes.post("/api/locations/:id/employees", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  const body = await ctx.body();
  requireFields(body, ["employee_ids"]);
  const ids: number[] = Array.isArray(body.employee_ids) ? body.employee_ids.map(Number) : [];
  if (body.mode !== "add") run("DELETE FROM employee_locations WHERE location_id = ?", id);
  for (const employeeId of ids) {
    try { insert("employee_locations", { employee_id: employeeId, location_id: id }); } catch { /* duplikat diabaikan */ }
  }
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "location.employees_updated", objectType: "location", objectId: id, detail: { mode: body.mode ?? "replace", count: ids.length }, ip: ctx.ip });
  return ctx.json({ ok: true, count: ids.length });
}, { auth: "user" });

locationRoutes.post("/api/locations/sync", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["lat", "lng"]);
  const lat = Number(body.lat), lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    throw new HttpError(422, "Koordinat lokasi tidak valid.", "validation_error");
  }
  const radius = body.radius_m != null ? Number(body.radius_m) : 300;
  if (!Number.isFinite(radius) || radius < 10 || radius > 5000) {
    throw new HttpError(422, "Radius harus antara 10 dan 5000 meter.", "validation_error");
  }
  const code = String(body.code ?? "TLG").toUpperCase().slice(0, 20);
  const name = body.name ? String(body.name).slice(0, 100) : setting("company_name");
  const address = body.address ? String(body.address).slice(0, 200) : null;
  const existing = get<any>("SELECT id FROM locations WHERE code = ?", code);
  let id: number;
  if (existing) {
    // Sinkronisasi hanya memperbarui koordinat/radius; nama lama dipertahankan
    // kecuali memang dikirim eksplisit agar tidak menimpa nama lokasi.
    update("locations", existing.id, {
      lat, lng, radius_m: radius, ...(address ? { address } : {}), ...(body.name ? { name } : {}), is_active: 1,
    });
    id = existing.id;
  } else {
    id = insert("locations", { code, name, address, lat, lng, radius_m: radius, policy: "strict", timezone: setting("company_timezone") || "Asia/Jakarta", is_active: 1 });
  }
  let assigned = 0;
  if (body.assign_all !== false) {
    for (const e of all<{ id: number }>("SELECT id FROM employees WHERE status = 'active'")) {
      try { insert("employee_locations", { employee_id: e.id, location_id: id }); assigned++; } catch { /* sudah ditugaskan */ }
    }
  }
  audit({
    actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "location.synced",
    objectType: "location", objectId: id,
    detail: { code, name, lat, lng, radius, assigned, updated: !!existing }, ip: ctx.ip,
  });
  return ctx.json({ ok: true, id, code, name, lat, lng, radius_m: radius, assigned, updated: !!existing });
}, { auth: "user", rate: 20 });

/* --------------------------- Penugasan tugas luar ------------------------- */

locationRoutes.get("/api/field-assignments", async (ctx) => {
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  if (ctx.query.get("employee_id")) { conds.push("fa.employee_id = ?"); params.push(Number(ctx.query.get("employee_id"))); }
  if (ctx.user!.role === "employee") { conds.push("fa.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1); }
  const rows = all<any>(
    `SELECT fa.*, e.name AS employee_name, e.nip, l.name AS location_name
     FROM field_assignments fa JOIN employees e ON e.id = fa.employee_id
     LEFT JOIN locations l ON l.id = fa.location_id
     WHERE ${conds.join(" AND ")} ORDER BY fa.start_at DESC LIMIT 300`, ...params);
  return ctx.json({ items: rows });
}, { auth: "user" });

locationRoutes.post("/api/field-assignments", async (ctx) => {
  requireRole(ctx.user, ["manager", "hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["employee_id", "start_at", "end_at"]);
  const employeeId = Number(body.employee_id);
  const emp = get<any>("SELECT id, name FROM employees WHERE id = ?", employeeId);
  if (!emp) throw new HttpError(404, "Karyawan tidak ditemukan", "not_found");
  assertTeamScope(ctx.user!, employeeId);
  const norm = normalizeFieldWindow(body);
  assertNoFieldOverlap(employeeId, norm.startAt, norm.endAt);
  const id = insert("field_assignments", {
    employee_id: employeeId, location_id: body.location_id ? Number(body.location_id) : null,
    label: body.label ?? "Tugas Luar", lat: norm.lat, lng: norm.lng, radius_m: norm.radius,
    start_at: norm.startAt, end_at: norm.endAt, created_by: ctx.user!.id,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "field_assignment.created", objectType: "employee", objectId: employeeId, detail: body, ip: ctx.ip });
  notifyEmployee(employeeId, "Penugasan tugas luar", `${ctx.user!.name} menugaskan Anda di luar kantor (${body.label ?? "Tugas Luar"}) mulai ${norm.startAt.slice(0, 16).replace("T", " ")}.`, "info", "#/my-history");
  return ctx.json({ id, ok: true }, 201);
}, { auth: "user" });

locationRoutes.delete("/api/field-assignments/:id", async (ctx) => {
  requireRole(ctx.user, ["manager", "hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  const row = get<any>("SELECT employee_id FROM field_assignments WHERE id = ?", id);
  if (!row) throw new HttpError(404, "Penugasan tidak ditemukan", "not_found");
  assertTeamScope(ctx.user!, row.employee_id);
  run("DELETE FROM field_assignments WHERE id = ?", id);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "field_assignment.deleted", objectType: "field_assignment", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });

/* ---------------------- Pengajuan tugas luar (mandiri) -------------------- */

locationRoutes.get("/api/field-assignment-requests", async (ctx) => {
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const status = ctx.query.get("status");
  if (status) { conds.push("r.status = ?"); params.push(status); }
  if (ctx.user!.role === "employee") {
    conds.push("r.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1);
  } else if (ctx.user!.role === "manager") {
    conds.push("e.department_id = (SELECT department_id FROM employees WHERE id = ?)");
    params.push(ctx.user!.employeeId ?? -1);
  }
  if (ctx.query.get("mine") === "1") { conds.push("r.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1); }
  const rows = all<any>(
    `SELECT r.*, e.name AS employee_name, e.nip, l.name AS location_name,
            u.email AS decided_by_email
     FROM field_assignment_requests r JOIN employees e ON e.id = r.employee_id
     LEFT JOIN locations l ON l.id = r.location_id
     LEFT JOIN users u ON u.id = r.decided_by
     WHERE ${conds.join(" AND ")} ORDER BY r.created_at DESC LIMIT 200`, ...params);
  return ctx.json({ items: rows });
}, { auth: "user" });

locationRoutes.post("/api/field-assignment-requests", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["start_at", "end_at", "reason"]);
  const employeeId = body.employee_id ? Number(body.employee_id) : ctx.user!.employeeId;
  if (!employeeId) throw new HttpError(403, "Akun tidak terhubung ke karyawan.", "no_employee");
  if (ctx.user!.role === "employee" && ctx.user!.employeeId !== employeeId) {
    throw new HttpError(403, "Hanya dapat mengajukan untuk diri sendiri.", "forbidden");
  }
  assertTeamScope(ctx.user!, employeeId);
  if (String(body.reason).trim().length < 5) throw new HttpError(422, "Alasan minimal 5 karakter.", "validation_error");
  const norm = normalizeFieldWindow(body);
  const id = insert("field_assignment_requests", {
    employee_id: employeeId,
    location_id: body.location_id ? Number(body.location_id) : null,
    label: body.label ? String(body.label).slice(0, 100) : "Tugas Luar",
    lat: norm.lat, lng: norm.lng, radius_m: norm.radius,
    start_at: norm.startAt, end_at: norm.endAt,
    reason: String(body.reason).trim().slice(0, 500), status: "pending",
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "field_request.submitted", objectType: "field_assignment_request", objectId: id, detail: { employeeId, ...norm }, ip: ctx.ip });
  notifyManagement(employeeId, "Pengajuan tugas luar baru", `${ctx.user!.name} mengajukan tugas luar mulai ${norm.startAt.slice(0, 16).replace("T", " ")}. Menunggu persetujuan.`, "info", "#/locations");
  return ctx.json({ id, status: "pending", message: "Pengajuan tugas luar dikirim dan menunggu persetujuan." }, 201);
}, { auth: "user", rate: 20 });

locationRoutes.post("/api/field-assignment-requests/:id/decide", async (ctx) => {
  const id = Number(ctx.params.id);
  const body = await ctx.body();
  requireFields(body, ["decision"]);
  const decision = body.decision === "approve" ? "approved" : body.decision === "reject" ? "rejected" : null;
  if (!decision) throw new HttpError(422, "Keputusan harus approve atau reject.", "validation_error");
  const req = get<any>(
    `SELECT r.*, e.name AS employee_name, e.manager_id FROM field_assignment_requests r JOIN employees e ON e.id = r.employee_id WHERE r.id = ?`, id,
  );
  if (!req) throw new HttpError(404, "Pengajuan tidak ditemukan", "not_found");
  if (req.status !== "pending") throw new HttpError(409, "Pengajuan sudah diproses.", "already_decided");
  const isHrd = ["hrd", "superadmin"].includes(ctx.user!.role);
  const isManager = ctx.user!.employeeId != null && ctx.user!.employeeId === req.manager_id;
  if (!isHrd && !isManager) throw new HttpError(403, "Anda bukan atasan langsung karyawan ini.", "forbidden");
  if (isManager && !isHrd) assertTeamScope(ctx.user!, req.employee_id);

  const note = body.note ? String(body.note).slice(0, 300) : null;
  if (decision === "approved") {
    assertNoFieldOverlap(req.employee_id, req.start_at, req.end_at);
    insert("field_assignments", {
      employee_id: req.employee_id, location_id: req.location_id, label: req.label,
      lat: req.lat, lng: req.lng, radius_m: req.radius_m,
      start_at: req.start_at, end_at: req.end_at, created_by: ctx.user!.id,
    });
  }
  update("field_assignment_requests", id, {
    status: decision, decided_by: ctx.user!.id, decided_at: new Date().toISOString(), decision_note: note,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: `field_request.${decision}`, objectType: "field_assignment_request", objectId: id, detail: { note }, ip: ctx.ip });
  notifyEmployee(req.employee_id,
    decision === "approved" ? "Tugas luar disetujui" : "Tugas luar ditolak",
    `Pengajuan tugas luar ${req.label ?? ""} ${decision === "approved" ? "disetujui" : "ditolak"}${note ? `: ${note}` : ""}.`,
    decision === "approved" ? "success" : "warning", "#/my-leave");
  return ctx.json({ ok: true, status: decision });
}, { auth: "user", rate: 30 });

locationRoutes.post("/api/field-assignment-requests/:id/cancel", async (ctx) => {
  const id = Number(ctx.params.id);
  const req = get<any>("SELECT * FROM field_assignment_requests WHERE id = ?", id);
  if (!req) throw new HttpError(404, "Pengajuan tidak ditemukan", "not_found");
  const isOwner = req.employee_id === ctx.user!.employeeId;
  if (!isOwner && !["hrd", "superadmin"].includes(ctx.user!.role)) throw new HttpError(403, "Akses ditolak", "forbidden");
  if (req.status !== "pending") throw new HttpError(409, "Pengajuan tidak dapat dibatalkan.", "invalid_state");
  update("field_assignment_requests", id, { status: "cancelled", decided_at: new Date().toISOString() });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "field_request.cancelled", objectType: "field_assignment_request", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });
