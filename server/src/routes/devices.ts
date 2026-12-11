/** Manajemen perangkat kiosk (US-S01, FR-DSH-10): registrasi kode, monitoring, remote wipe. */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run, update } from "../db/index.ts";
import { sha256 } from "../lib/crypto.ts";
import { audit } from "../lib/audit.ts";
import { requireRole, requireSuperadmin } from "../lib/rbac.ts";
import { randomBytes } from "node:crypto";

export const deviceRoutes = new Router();

function generateCode(): string {
  const raw = randomBytes(5).toString("hex").toUpperCase().slice(0, 8);
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function deviceDto(d: any) {
  return {
    id: d.id, name: d.name, type: d.type, location_id: d.location_id, location_name: d.location_name ?? null,
    status: d.status, app_version: d.app_version, last_seen_at: d.last_seen_at, last_sync_at: d.last_sync_at,
    pending_queue: d.pending_queue, camera_health: d.camera_health, wipe_requested: !!d.wipe_requested,
    template_version: d.template_version, created_at: d.created_at,
    online: d.last_seen_at ? Date.now() - Date.parse(d.last_seen_at) < 90_000 : false,
  };
}

deviceRoutes.get("/api/devices", async (ctx) => {
  requireSuperadmin(ctx.user);
  const rows = all<any>(
    `SELECT d.*, l.name AS location_name FROM devices d LEFT JOIN locations l ON l.id = d.location_id ORDER BY d.name`);
  return ctx.json({ items: rows.map(deviceDto) });
}, { auth: "user" });

deviceRoutes.post("/api/devices", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["name"]);
  const id = insert("devices", {
    name: String(body.name).slice(0, 100),
    type: body.type === "mobile" ? "mobile" : "kiosk",
    location_id: body.location_id ? Number(body.location_id) : null,
    status: "pending",
  });
  const code = generateCode();
  insert("device_codes", { code_hash: sha256(code), device_id: id, expires_at: new Date(Date.now() + 15 * 60000).toISOString() });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "device.created", objectType: "device", objectId: id, detail: { name: body.name, location_id: body.location_id ?? null }, ip: ctx.ip });
  return ctx.json({ id, code, expires_in_min: 15, message: "Masukkan kode ini di aplikasi kiosk dalam 15 menit." }, 201);
}, { auth: "user" });

deviceRoutes.post("/api/devices/:id/code", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const id = Number(ctx.params.id);
  const device = get<any>("SELECT * FROM devices WHERE id = ?", id);
  if (!device) throw new HttpError(404, "Perangkat tidak ditemukan", "not_found");
  const code = generateCode();
  insert("device_codes", { code_hash: sha256(code), device_id: id, expires_at: new Date(Date.now() + 15 * 60000).toISOString() });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "device.code_regenerated", objectType: "device", objectId: id, ip: ctx.ip });
  return ctx.json({ code, expires_in_min: 15 });
}, { auth: "user" });

deviceRoutes.patch("/api/devices/:id", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const id = Number(ctx.params.id);
  const device = get<any>("SELECT * FROM devices WHERE id = ?", id);
  if (!device) throw new HttpError(404, "Perangkat tidak ditemukan", "not_found");
  const body = await ctx.body();
  const data: any = {};
  if (body.name) data.name = String(body.name).slice(0, 100);
  if (body.location_id !== undefined) data.location_id = body.location_id == null ? null : Number(body.location_id);
  if (body.status && ["active", "pending", "revoked"].includes(body.status)) {
    data.status = body.status;
    if (body.status === "revoked") data.token_hash = null; // device wajib registrasi ulang
  }
  update("devices", id, data);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "device.updated", objectType: "device", objectId: id, detail: data, ip: ctx.ip });
  return ctx.json({ ok: true, device: deviceDto(get("SELECT d.*, l.name location_name FROM devices d LEFT JOIN locations l ON l.id=d.location_id WHERE d.id=?", id)) });
}, { auth: "user" });

deviceRoutes.post("/api/devices/:id/wipe", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const id = Number(ctx.params.id);
  const device = get<any>("SELECT * FROM devices WHERE id = ?", id);
  if (!device) throw new HttpError(404, "Perangkat tidak ditemukan", "not_found");
  update("devices", id, { wipe_requested: 1 });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "device.remote_wipe_requested", objectType: "device", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true, message: "Permintaan wipe dikirim. Kiosk akan menghapus cache template & antrean lokal saat heartbeat berikutnya." });
}, { auth: "user" });
