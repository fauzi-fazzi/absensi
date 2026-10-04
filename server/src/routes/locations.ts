/** Lokasi kerja & geofence + penugasan luar (FR-GEO-01/05). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { requireRole } from "../lib/rbac.ts";

export const locationRoutes = new Router();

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
  if (body.lat == null && !body.location_id) throw new HttpError(422, "Isi lokasi (location_id) atau koordinat (lat/lng).", "validation_error");
  const id = insert("field_assignments", {
    employee_id: Number(body.employee_id), location_id: body.location_id ? Number(body.location_id) : null,
    label: body.label ?? "Tugas Luar", lat: body.lat != null ? Number(body.lat) : null,
    lng: body.lng != null ? Number(body.lng) : null, radius_m: Number(body.radius_m ?? 200),
    start_at: new Date(body.start_at).toISOString(), end_at: new Date(body.end_at).toISOString(),
    created_by: ctx.user!.id,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "field_assignment.created", objectType: "employee", objectId: body.employee_id, detail: body, ip: ctx.ip });
  return ctx.json({ id, ok: true }, 201);
}, { auth: "user" });

locationRoutes.delete("/api/field-assignments/:id", async (ctx) => {
  requireRole(ctx.user, ["manager", "hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  run("DELETE FROM field_assignments WHERE id = ?", id);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "field_assignment.deleted", objectType: "field_assignment", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });
