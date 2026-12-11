/** Gate / Security: daftar izin, cuti, dan tugas luar yang disetujui pada tanggal tertentu. */
import { Router } from "../lib/http.ts";
import { all, setting } from "../db/index.ts";
import { requireRole } from "../lib/rbac.ts";
import { localDate } from "../lib/time.ts";
import { fileUrl } from "../lib/files.ts";

export const gateRoutes = new Router();

gateRoutes.get("/api/gate/today", async (ctx) => {
  requireRole(ctx.user, ["security", "hrd", "superadmin"]);
  const tz = setting("company_timezone") || "Asia/Jakarta";
  const date = ctx.query.get("date") || localDate(new Date(), tz);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return ctx.error(422, "Format tanggal harus YYYY-MM-DD.", "validation_error");
  }
  const leaves = all<any>(
    `SELECT lr.id, lr.type, lt.name AS leave_type_name, lr.start_date, lr.end_date, lr.reason,
            e.id AS employee_id, e.name, e.nip, e.photo_ref, d.name AS department_name
     FROM leave_requests lr
     JOIN employees e ON e.id = lr.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN leave_types lt ON lt.code = lr.leave_type_code
     WHERE lr.status = 'approved' AND lr.type IN ('izin','tidak_berangkat','cuti','sakit')
       AND lr.start_date <= ? AND lr.end_date >= ?
     ORDER BY e.name`,
    date, date,
  );
  const fields = all<any>(
    `SELECT fa.id, fa.label, fa.start_at, fa.end_at, e.name, e.nip, e.photo_ref, l.name AS location_name
     FROM field_assignments fa
     JOIN employees e ON e.id = fa.employee_id
     LEFT JOIN locations l ON l.id = fa.location_id
     WHERE substr(fa.start_at, 1, 10) <= ? AND substr(fa.end_at, 1, 10) >= ?
     ORDER BY e.name`,
    date, date,
  );
  const pending = all<any>(
    `SELECT lr.id, lr.type, lr.status, lt.name AS leave_type_name, lr.start_date, lr.end_date, lr.reason,
            lr.half_day, lr.half_day_period, e.id AS employee_id, e.name, e.nip, e.photo_ref, d.name AS department_name
     FROM leave_requests lr
     JOIN employees e ON e.id = lr.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN leave_types lt ON lt.code = lr.leave_type_code
     WHERE lr.status IN ('pending_security','pending_hrd') AND lr.type IN ('izin','tidak_berangkat','cuti','sakit')
       AND lr.end_date >= ?
     ORDER BY lr.created_at`,
    date,
  );
  return ctx.json({
    date,
    leaves: leaves.map((r) => ({
      id: r.id,
      employee_id: r.employee_id,
      name: r.name,
      nip: r.nip,
      department: r.department_name ?? null,
      photo_url: fileUrl(r.photo_ref),
      type: r.type,
      type_label: r.leave_type_name ?? (r.type === "izin" ? "Izin" : r.type === "tidak_berangkat" ? "Tidak Berangkat" : r.type === "sakit" ? "Sakit" : "Cuti"),
      start_date: r.start_date,
      end_date: r.end_date,
      reason: r.reason,
    })),
    pending: pending.map((r) => ({
      id: r.id,
      employee_id: r.employee_id,
      name: r.name,
      nip: r.nip,
      department: r.department_name ?? null,
      photo_url: fileUrl(r.photo_ref),
      type_label: r.leave_type_name ?? (r.type === "izin" ? "Izin" : r.type === "tidak_berangkat" ? "Tidak Berangkat" : r.type === "sakit" ? "Sakit" : "Cuti"),
      status: r.status,
      half_day: Number(r.half_day) === 1,
      half_day_period: r.half_day_period ?? null,
      start_date: r.start_date,
      end_date: r.end_date,
      reason: r.reason,
    })),
    field_assignments: fields.map((r) => ({
      id: r.id,
      name: r.name,
      nip: r.nip,
      photo_url: fileUrl(r.photo_ref),
      label: r.label ?? "Tugas Luar",
      location_name: r.location_name ?? null,
      start_at: r.start_at,
      end_at: r.end_at,
    })),
  });
}, { auth: "user" });
