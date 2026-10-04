/** Dashboard real-time & panel anomali (FR-DSH-01/09) + SSE (FR-DSH-01). */
import { Router, HttpError } from "../lib/http.ts";
import { all, get, setting } from "../db/index.ts";
import { employeeScope, requireRole } from "../lib/rbac.ts";
import { dailyRecap, scopedEmployees } from "../lib/recap.ts";
import { localDate, addDays } from "../lib/time.ts";
import { subscribe, clientCount } from "../lib/events.ts";

export const dashboardRoutes = new Router();

function scopeFilters(ctx: any) {
  const q = ctx.query;
  return {
    department_id: q.get("department_id") ? Number(q.get("department_id")) : null,
    location_id: q.get("location_id") ? Number(q.get("location_id")) : null,
  };
}

dashboardRoutes.get("/api/dashboard/summary", async (ctx) => {
  const tz = setting("company_timezone") || "Asia/Jakarta";
  const date = ctx.query.get("date") || localDate(new Date(), tz);
  const filters = scopeFilters(ctx);
  const scope = employeeScope(ctx.user!, "e");
  const employees = all<{ id: number; nip: string; name: string; position: string; department_name: string }>(
    `SELECT e.id, e.nip, e.name, e.position, d.name AS department_name
     FROM employees e LEFT JOIN departments d ON d.id = e.department_id
     WHERE e.status = 'active' AND ${scope.sql}
     ${filters.department_id ? `AND e.department_id = ${Number(filters.department_id)}` : ""}
     ORDER BY e.name`, ...scope.params);
  let list = employees;
  if (filters.location_id) {
    list = employees.filter((e) => {
      const has = get<{ n: number }>("SELECT COUNT(*) n FROM employee_locations WHERE employee_id = ?", e.id)?.n ?? 0;
      if (!has) return true;
      return !!get("SELECT 1 x FROM employee_locations WHERE employee_id = ? AND location_id = ?", e.id, filters.location_id);
    });
  }
  const rows = dailyRecap(list, date);
  const count = (s: string[]) => rows.filter((r) => s.includes(r.status)).length;
  const byDepartment = all<{ department_name: string | null; total: number }>(
    `SELECT d.name AS department_name, COUNT(*) AS total FROM employees e LEFT JOIN departments d ON d.id = e.department_id
     WHERE e.status='active' ${filters.department_id ? `AND e.department_id = ${Number(filters.department_id)}` : ""} GROUP BY d.id ORDER BY d.name`);
  const deptBreakdown = byDepartment.map((d) => {
    const deptRows = rows.filter((r) => r.department === d.department_name);
    return {
      department: d.department_name ?? "-",
      total: deptRows.length,
      present: deptRows.filter((r) => r.in_time).length,
      late: deptRows.filter((r) => r.late_minutes > 0).length,
      absent: deptRows.filter((r) => r.status === "absent").length,
      leave: deptRows.filter((r) => r.status === "leave").length,
    };
  });
  const enrollStats = get<any>(
    `SELECT COUNT(*) total, SUM(CASE WHEN enrollment_status='enrolled' THEN 1 ELSE 0 END) enrolled,
            SUM(CASE WHEN enrollment_status='pending_review' THEN 1 ELSE 0 END) pending
     FROM employees WHERE status='active'`) ?? { total: 0, enrolled: 0, pending: 0 };
  const pendingApprovals = get<{ n: number }>(
    `SELECT COUNT(*) n FROM leave_requests lr JOIN employees e ON e.id=lr.employee_id
     WHERE lr.status IN ('pending_l1','pending_hrd') AND ${employeeScope(ctx.user!, "e").sql}`,
    ...employeeScope(ctx.user!, "e").params)?.n ?? 0;
  const devices = get<any>(
    `SELECT COUNT(*) total, SUM(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) online,
            SUM(pending_queue) pending_queue FROM devices WHERE status='active'`,
    new Date(Date.now() - 90_000).toISOString()) ?? { total: 0, online: 0, pending_queue: 0 };
  const anomalies = get<any>(
    `SELECT
       (SELECT COUNT(*) FROM attendance_logs al JOIN employees e ON e.id=al.employee_id WHERE al.status='pending_review' AND al.work_date=? AND ${employeeScope(ctx.user!, "e").sql}) pending_review,
       (SELECT COUNT(*) FROM scan_attempts sa WHERE sa.result='rejected' AND sa.event_time >= ?) rejected_scans,
       (SELECT COUNT(*) FROM attendance_logs al JOIN employees e ON e.id=al.employee_id WHERE al.source='override' AND al.work_date=? AND ${employeeScope(ctx.user!, "e").sql}) overrides`,
    date, new Date(date + "T00:00:00").toISOString(), date, ...employeeScope(ctx.user!, "e").params) ?? {};
  const recent = all<any>(
    `SELECT al.id, al.type, al.status, al.source, al.event_time, e.name AS employee_name, e.photo_ref
     FROM attendance_logs al JOIN employees e ON e.id=al.employee_id
     WHERE ${employeeScope(ctx.user!, "e").sql} ORDER BY al.event_time DESC LIMIT 10`, ...employeeScope(ctx.user!, "e").params);

  return ctx.json({
    date,
    total_employees: rows.length,
    present: count(["on_time", "late", "overtime", "pending_review"]),
    on_time: count(["on_time"]),
    late: rows.filter((r) => r.late_minutes > 0).length,
    early_leave: count(["early_leave"]),
    overtime: count(["overtime"]),
    absent: count(["absent"]),
    leave: count(["leave"]),
    holiday: count(["holiday", "off"]),
    pending_review: count(["pending_review"]),
    by_department: deptBreakdown,
    enrollment: {
      total: enrollStats.total ?? 0,
      enrolled: enrollStats.enrolled ?? 0,
      pending_review: enrollStats.pending ?? 0,
      percent: enrollStats.total ? Math.round(((enrollStats.enrolled ?? 0) / enrollStats.total) * 100) : 0,
    },
    pending_approvals: pendingApprovals,
    devices: { total: devices.total ?? 0, online: devices.online ?? 0, pending_queue: devices.pending_queue ?? 0 },
    anomalies: {
      pending_review: anomalies.pending_review ?? 0,
      rejected_scans_today: anomalies.rejected_scans ?? 0,
      overrides: anomalies.overrides ?? 0,
    },
    recent: recent.map((r) => ({ ...r, photo_url: r.photo_ref ? `/uploads/${r.photo_ref}` : null })),
  });
}, { auth: "user" });

dashboardRoutes.get("/api/dashboard/trend", async (ctx) => {
  const tz = setting("company_timezone") || "Asia/Jakarta";
  const days = Math.min(31, Math.max(3, Number(ctx.query.get("days") || 14)));
  const filters = scopeFilters(ctx);
  const scope = employeeScope(ctx.user!, "e");
  const employees = scopedEmployees({ department_id: filters.department_id, location_id: filters.location_id, employeeIds: null });
  const visibleIds = new Set(all<{ id: number }>(
    `SELECT e.id FROM employees e WHERE e.status='active' AND ${scope.sql}`, ...scope.params).map((r) => r.id));
  const list = employees.filter((e) => visibleIds.has(e.id));
  const out: any[] = [];
  const today = localDate(new Date(), tz);
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const rows = dailyRecap(list, date);
    out.push({
      date,
      present: rows.filter((r) => r.in_time).length,
      late: rows.filter((r) => r.late_minutes > 0).length,
      absent: rows.filter((r) => r.status === "absent").length,
      leave: rows.filter((r) => r.status === "leave").length,
      overtime: rows.filter((r) => r.status === "overtime").length,
    });
  }
  return ctx.json({ items: out });
}, { auth: "user" });

dashboardRoutes.get("/api/dashboard/anomalies", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin", "manager"]);
  const scope = employeeScope(ctx.user!, "e");
  const from = ctx.query.get("from") || localDate(new Date(Date.now() - 7 * 86400000), "Asia/Jakarta");
  const to = ctx.query.get("to") || localDate(new Date(), "Asia/Jakarta");
  const fromIso = new Date(from + "T00:00:00").toISOString();
  const toIso = new Date(to + "T23:59:59").toISOString();

  const pendingReview = all<any>(
    `SELECT al.id, al.employee_id, e.name AS employee_name, al.type, al.event_time, al.notes, al.source, al.status,
            al.lat, al.lng, al.match_score, al.liveness_score
     FROM attendance_logs al JOIN employees e ON e.id = al.employee_id
     WHERE al.event_time BETWEEN ? AND ? AND ${scope.sql}
       AND (al.status = 'pending_review' OR al.notes LIKE '%mock%' OR al.notes LIKE '%location_jump%' OR al.notes LIKE '%clock%')
     ORDER BY al.event_time DESC LIMIT 100`, fromIso, toIso, ...scope.params);
  const failedScans = all<any>(
    `SELECT sa.fail_reason, COUNT(*) count, MAX(sa.event_time) last_at
     FROM scan_attempts sa LEFT JOIN employees e ON e.id = sa.employee_id
     WHERE sa.result='rejected' AND sa.event_time BETWEEN ? AND ?
     GROUP BY sa.fail_reason ORDER BY count DESC`, fromIso, toIso);
  const overrides = all<any>(
    `SELECT al.id, e.name AS employee_name, al.type, al.event_time, al.override_reason, u.email AS actor
     FROM attendance_logs al JOIN employees e ON e.id = al.employee_id LEFT JOIN users u ON u.id = al.override_by
     WHERE al.source='override' AND al.event_time BETWEEN ? AND ? AND ${scope.sql}
     ORDER BY al.event_time DESC LIMIT 50`, fromIso, toIso, ...scope.params);
  const repeatOffenders = all<any>(
    `SELECT sa.employee_id, e.name AS employee_name, COUNT(*) failed
     FROM scan_attempts sa JOIN employees e ON e.id = sa.employee_id
     WHERE sa.result='rejected' AND sa.event_time BETWEEN ? AND ?
     GROUP BY sa.employee_id HAVING COUNT(*) >= 3 ORDER BY failed DESC LIMIT 20`, fromIso, toIso);

  return ctx.json({
    range: { from, to },
    pending_review: pendingReview,
    failed_scans: failedScans,
    overrides,
    repeat_offenders: repeatOffenders,
  });
}, { auth: "user" });

/* ---------------------------------- SSE ---------------------------------- */

dashboardRoutes.get("/api/events", async (ctx) => {
  const role = ctx.user?.role ?? null;
  const device = !!ctx.device;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const channels = device ? ["kiosk"] : role && ["hrd", "superadmin", "manager"].includes(role) ? ["admin", "all"] : ["user"];
      controller.enqueue(new TextEncoder().encode(`event: connected\ndata: ${JSON.stringify({ server_time: new Date().toISOString(), clients: clientCount() })}\n\n`));
      const unsubscribe = subscribe(controller, channels);
      const ping = setInterval(() => {
        try { controller.enqueue(new TextEncoder().encode(": ping\n\n")); } catch { clearInterval(ping); unsubscribe(); }
      }, 25_000);
      ctx.req.signal.addEventListener("abort", () => { clearInterval(ping); unsubscribe(); });
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}, { auth: "user-or-device" });
