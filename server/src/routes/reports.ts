/** Laporan & export: harian, bulanan, terlambat, lembur, alpa, siap-payroll (FR-DSH-06/07). */
import { Router, HttpError, paginate } from "../lib/http.ts";
import { all, get, insert, setting, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { employeeScope, requireRole } from "../lib/rbac.ts";
import { monthlySummary, scopedEmployees, dailyRecap, employeeRef } from "../lib/recap.ts";
import { createXlsx } from "../lib/xlsx.ts";
import { createPdf } from "../lib/pdf.ts";
import { createZip } from "../lib/zip.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { UPLOAD_DIR } from "../config.ts";
import { localDate, eachDate, formatDuration, monthRange } from "../lib/time.ts";
import { notifyUser } from "./helpers.ts";
import { fileUrl } from "../lib/files.ts";

export const reportRoutes = new Router();

type Column = { header: string; key: string; width: number; align?: "left" | "right" | "center" };
type Bundle = { key: string; title: string; subtitle: string; meta: string[]; columns: Column[]; rows: Record<string, any>[]; filename: string };

const fmtMin = (m: number | null | undefined) => (m ? formatDuration(m) : "-");
const STATUS_LABEL: Record<string, string> = {
  on_time: "Tepat Waktu", late: "Terlambat", early_leave: "Pulang Cepat", overtime: "Lembur",
  absent: "Alpa", leave: "Izin/Cuti", holiday: "Libur", off: "Libur", pending_review: "Perlu Review",
};

function resolveScope(ctx: any) {
  const q = ctx.query;
  return {
    department_id: q.get("department_id") ? Number(q.get("department_id")) : null,
    location_id: q.get("location_id") ? Number(q.get("location_id")) : null,
  };
}

function visibleEmployees(ctx: any, filters: { department_id: number | null; location_id: number | null }) {
  const scope = employeeScope(ctx.user!, "e");
  const ids = new Set(all<{ id: number }>(
    `SELECT e.id FROM employees e WHERE e.status='active' AND ${scope.sql}`, ...scope.params).map((r) => r.id));
  return scopedEmployees({ ...filters }).filter((e) => ids.has(e.id));
}

/* ------------------------------- Builders -------------------------------- */

function buildDaily(ctx: any): Bundle {
  const tz = setting("company_timezone") || "Asia/Jakarta";
  const from = ctx.query.get("from") || ctx.query.get("date") || localDate(new Date(), tz);
  const to = ctx.query.get("to") || from;
  if (to < from) throw new HttpError(422, "Tanggal akhir harus setelah tanggal mulai.", "validation_error");
  const employees = visibleEmployees(ctx, resolveScope(ctx));
  const dates = eachDate(from, to, 92);
  const decorate = (r: any) => ({
    ...r,
    status_label: STATUS_LABEL[r.status] ?? r.status,
    late_label: r.late_minutes ? `${r.late_minutes} mnt` : "-",
    overtime_label: r.overtime_minutes ? `${r.overtime_minutes} mnt` : "-",
    work_label: fmtMin(r.work_minutes),
  });

  // Rentang lebih dari satu hari: tampilkan per tanggal agar bisa diunduh kustom.
  if (dates.length > 1) {
    const rows: any[] = [];
    for (const d of dates) {
      for (const r of dailyRecap(employees, d)) rows.push(decorate({ date: d, ...r }));
    }
    return {
      key: "daily", title: "Rekap Kehadiran", subtitle: `Periode ${from} s/d ${to}`,
      meta: [`Total baris: ${rows.length}`, `Karyawan: ${employees.length}`, `Dibuat: ${new Date().toISOString()}`, `Perusahaan: ${setting("company_name")}`],
      columns: [
        { header: "NIP", key: "nip", width: 65 },
        { header: "Nama", key: "name", width: 130 },
        { header: "Departemen", key: "department", width: 95 },
        { header: "Tanggal", key: "date", width: 70, align: "center" },
        { header: "Shift", key: "shift_name", width: 65 },
        { header: "Masuk", key: "in_time", width: 50, align: "center" },
        { header: "Pulang", key: "out_time", width: 50, align: "center" },
        { header: "Terlambat", key: "late_label", width: 60, align: "right" },
        { header: "Lembur", key: "overtime_label", width: 55, align: "right" },
        { header: "Jam Kerja", key: "work_label", width: 55, align: "right" },
        { header: "Status", key: "status_label", width: 75 },
      ],
      rows, filename: `rekap-kehadiran-${from}-${to}`,
    };
  }

  const date = from;
  const rows = dailyRecap(employees, date).map(decorate);
  return {
    key: "daily", title: "Rekap Harian Kehadiran", subtitle: `Tanggal ${date}`,
    meta: [`Total karyawan: ${rows.length}`, `Dibuat: ${new Date().toISOString()}`, `Perusahaan: ${setting("company_name")}`],
    columns: [
      { header: "NIP", key: "nip", width: 70 },
      { header: "Nama", key: "name", width: 150 },
      { header: "Departemen", key: "department", width: 110 },
      { header: "Shift", key: "shift_name", width: 80 },
      { header: "Masuk", key: "in_time", width: 55, align: "center" },
      { header: "Pulang", key: "out_time", width: 55, align: "center" },
      { header: "Terlambat", key: "late_label", width: 65, align: "right" },
      { header: "Lembur", key: "overtime_label", width: 60, align: "right" },
      { header: "Jam Kerja", key: "work_label", width: 60, align: "right" },
      { header: "Status", key: "status_label", width: 85 },
    ],
    rows, filename: `rekap-harian-${date}`,
  };
}

function buildMonthly(ctx: any): Bundle {
  const month = ctx.query.get("month") || new Date().toISOString().slice(0, 7);
  const employees = visibleEmployees(ctx, resolveScope(ctx));
  const rows = employees.map((e) => {
    const s = monthlySummary(e, month);
    return {
      nip: e.nip, name: e.name, department: e.department_name ?? "-",
      work_days: s.work_days, present_days: s.present_days, late_days: s.late_days,
      absent_days: s.absent_days, leave_days: s.leave_days, holiday_days: s.holiday_days,
      late_total: s.late_minutes_total, overtime_label: fmtMin(s.overtime_minutes), work_label: fmtMin(s.work_minutes),
      avg_in_time: s.avg_in_time ?? "-",
    };
  });
  return {
    key: "monthly", title: "Rekap Bulanan per Karyawan", subtitle: `Periode ${month}`,
    meta: [`Total karyawan: ${rows.length}`, `Dibuat: ${new Date().toISOString()}`],
    columns: [
      { header: "NIP", key: "nip", width: 70 }, { header: "Nama", key: "name", width: 150 },
      { header: "Departemen", key: "department", width: 110 },
      { header: "Hari Kerja", key: "work_days", width: 60, align: "center" },
      { header: "Hadir", key: "present_days", width: 50, align: "center" },
      { header: "Terlambat", key: "late_days", width: 60, align: "center" },
      { header: "Alpa", key: "absent_days", width: 45, align: "center" },
      { header: "Izin/Cuti", key: "leave_days", width: 60, align: "center" },
      { header: "Total Terlambat", key: "late_total", width: 80, align: "right" },
      { header: "Lembur", key: "overtime_label", width: 65, align: "right" },
      { header: "Jam Kerja", key: "work_label", width: 65, align: "right" },
      { header: "Rata2 Masuk", key: "avg_in_time", width: 70, align: "center" },
    ],
    rows, filename: `rekap-bulanan-${month}`,
  };
}

function buildRangeRows(ctx: any, kind: "late" | "overtime"): Bundle {
  const from = ctx.query.get("from") || localDate(new Date(Date.now() - 30 * 86400000), "Asia/Jakarta");
  const to = ctx.query.get("to") || localDate(new Date(), "Asia/Jakarta");
  const employees = visibleEmployees(ctx, resolveScope(ctx));
  const rows: any[] = [];
  const maxDays = 92;
  const dates = eachDate(from, to, maxDays);
  for (const d of dates) {
    for (const rec of dailyRecap(employees, d)) {
      if (kind === "late" && rec.late_minutes > 0) {
        rows.push({ nip: rec.nip, name: rec.name, department: rec.department ?? "-", date: d, shift: rec.shift_name, in_time: rec.in_time ?? "-", late_minutes: rec.late_minutes, note: rec.note ?? "" });
      }
      if (kind === "overtime" && rec.overtime_minutes > 0) {
        rows.push({ nip: rec.nip, name: rec.name, department: rec.department ?? "-", date: d, in_time: rec.in_time ?? "-", out_time: rec.out_time ?? "-", overtime_label: fmtMin(rec.overtime_minutes), work_label: fmtMin(rec.work_minutes) });
      }
    }
  }
  const title = kind === "late" ? "Laporan Keterlambatan" : "Laporan Lembur";
  const columns: Column[] = kind === "late"
    ? [
        { header: "NIP", key: "nip", width: 70 }, { header: "Nama", key: "name", width: 140 },
        { header: "Departemen", key: "department", width: 110 }, { header: "Tanggal", key: "date", width: 80, align: "center" },
        { header: "Shift", key: "shift", width: 80 }, { header: "Masuk", key: "in_time", width: 55, align: "center" },
        { header: "Terlambat (mnt)", key: "late_minutes", width: 80, align: "right" }, { header: "Catatan", key: "note", width: 180 },
      ]
    : [
        { header: "NIP", key: "nip", width: 70 }, { header: "Nama", key: "name", width: 140 },
        { header: "Departemen", key: "department", width: 110 }, { header: "Tanggal", key: "date", width: 80, align: "center" },
        { header: "Masuk", key: "in_time", width: 55, align: "center" }, { header: "Pulang", key: "out_time", width: 55, align: "center" },
        { header: "Lembur", key: "overtime_label", width: 65, align: "right" }, { header: "Jam Kerja", key: "work_label", width: 65, align: "right" },
      ];
  return {
    key: kind, title, subtitle: `Periode ${from} s/d ${to}`,
    meta: [`Total baris: ${rows.length}`, `Dibuat: ${new Date().toISOString()}`],
    columns, rows, filename: `${kind === "late" ? "keterlambatan" : "lembur"}-${from}-${to}`,
  };
}

function buildAbsent(ctx: any): Bundle {
  const from = ctx.query.get("from") || localDate(new Date(Date.now() - 14 * 86400000), "Asia/Jakarta");
  const to = ctx.query.get("to") || localDate(new Date(), "Asia/Jakarta");
  const employees = visibleEmployees(ctx, resolveScope(ctx));
  const rows: any[] = [];
  for (const d of eachDate(from, to, 92)) {
    for (const rec of dailyRecap(employees, d)) {
      if (rec.status === "absent") rows.push({ nip: rec.nip, name: rec.name, department: rec.department ?? "-", date: d, shift: rec.shift_name, note: rec.note ?? "Tidak ada absensi" });
    }
  }
  return {
    key: "absent", title: "Laporan Ketidakhadiran (Alpa)", subtitle: `Periode ${from} s/d ${to}`,
    meta: [`Total alpa: ${rows.length}`, `Dibuat: ${new Date().toISOString()}`],
    columns: [
      { header: "NIP", key: "nip", width: 70 }, { header: "Nama", key: "name", width: 150 },
      { header: "Departemen", key: "department", width: 120 }, { header: "Tanggal", key: "date", width: 85, align: "center" },
      { header: "Shift", key: "shift", width: 90 }, { header: "Catatan", key: "note", width: 180 },
    ],
    rows, filename: `ketidakhadiran-${from}-${to}`,
  };
}

function buildPayroll(ctx: any): Bundle {
  const from = ctx.query.get("from") || monthRange(new Date().toISOString().slice(0, 7)).start;
  const to = ctx.query.get("to") || monthRange(new Date().toISOString().slice(0, 7)).end;
  const employees = visibleEmployees(ctx, resolveScope(ctx));
  const acc = new Map<number, { present: number; lateDays: number; absentDays: number; leaveDays: number; workMinutes: number; overtimeMinutes: number; lateMinutes: number }>();
  for (const e of employees) acc.set(e.id, { present: 0, lateDays: 0, absentDays: 0, leaveDays: 0, workMinutes: 0, overtimeMinutes: 0, lateMinutes: 0 });
  for (const d of eachDate(from, to, 92)) {
    for (const r of dailyRecap(employees, d)) {
      const a = acc.get(r.employee_id);
      if (!a) continue;
      if (r.in_time) a.present++;
      if (r.late_minutes > 0) { a.lateDays++; a.lateMinutes += r.late_minutes; }
      if (r.status === "absent") a.absentDays++;
      if (r.status === "leave") a.leaveDays++;
      a.workMinutes += r.work_minutes;
      a.overtimeMinutes += r.overtime_minutes;
    }
  }
  const rows = employees.map((e) => {
    const a = acc.get(e.id)!;
    return {
      nip: e.nip, name: e.name, department: e.department_name ?? "-",
      present_days: a.present, late_days: a.lateDays, late_minutes: a.lateMinutes,
      absent_days: a.absentDays, leave_days: a.leaveDays,
      work_label: fmtMin(a.workMinutes), work_hours: Math.round((a.workMinutes / 60) * 100) / 100,
      overtime_label: fmtMin(a.overtimeMinutes), overtime_hours: Math.round((a.overtimeMinutes / 60) * 100) / 100,
    };
  });
  return {
    key: "payroll", title: "Laporan Siap-Payroll", subtitle: `Periode ${from} s/d ${to}`,
    meta: ["Ringkasan hari kerja efektif, jam kerja, dan jam lembur", `Dibuat: ${new Date().toISOString()}`],
    columns: [
      { header: "NIP", key: "nip", width: 70 }, { header: "Nama", key: "name", width: 150 },
      { header: "Departemen", key: "department", width: 110 },
      { header: "Hari Hadir", key: "present_days", width: 65, align: "center" },
      { header: "Hari Terlambat", key: "late_days", width: 75, align: "center" },
      { header: "Menit Terlambat", key: "late_minutes", width: 80, align: "right" },
      { header: "Alpa", key: "absent_days", width: 45, align: "center" },
      { header: "Izin/Cuti", key: "leave_days", width: 60, align: "center" },
      { header: "Jam Kerja", key: "work_hours", width: 65, align: "right" },
      { header: "Jam Lembur", key: "overtime_hours", width: 70, align: "right" },
    ],
    rows, filename: `siap-payroll-${from}-${to}`,
  };
}

const BUILDERS: Record<string, (ctx: any) => Bundle> = {
  daily: buildDaily, monthly: buildMonthly,
  late: (ctx) => buildRangeRows(ctx, "late"), overtime: (ctx) => buildRangeRows(ctx, "overtime"),
  absent: buildAbsent, payroll: buildPayroll,
};

/* --------------------------------- Routes -------------------------------- */

reportRoutes.get("/api/reports/:type", async (ctx) => {
  const type = ctx.params.type;
  const builder = BUILDERS[type];
  if (!builder) throw new HttpError(404, "Jenis laporan tidak dikenal.", "not_found");
  const bundle = builder(ctx);
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 100, max: 1000 });
  return ctx.json({
    report: { key: bundle.key, title: bundle.title, subtitle: bundle.subtitle, meta: bundle.meta, columns: bundle.columns, filename: bundle.filename },
    items: bundle.rows.slice(offset, offset + limit),
    total: bundle.rows.length, page, limit,
  });
}, { auth: "user" });

function toCsv(bundle: Bundle): Uint8Array {
  const esc = (v: any) => {
    const s = String(v ?? "");
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [bundle.columns.map((c) => esc(c.header)).join(",")];
  for (const row of bundle.rows) lines.push(bundle.columns.map((c) => esc(row[c.key])).join(","));
  return new TextEncoder().encode("\uFEFF" + lines.join("\r\n"));
}

function buildFile(bundle: Bundle, format: string): { data: Uint8Array; mime: string; ext: string } {
  if (format === "xlsx") {
    return {
      data: createXlsx([{ name: bundle.title.slice(0, 30), columns: bundle.columns.map((c) => ({ header: c.header, key: c.key, width: Math.max(10, c.width / 6) })), rows: bundle.rows }]),
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx",
    };
  }
  if (format === "pdf") {
    return {
      data: createPdf({ title: bundle.title, subtitle: bundle.subtitle, meta: bundle.meta, columns: bundle.columns, rows: bundle.rows, emptyNote: "Tidak ada data pada periode ini." }),
      mime: "application/pdf", ext: "pdf",
    };
  }
  return { data: toCsv(bundle), mime: "text/csv; charset=utf-8", ext: "csv" };
}

reportRoutes.get("/api/reports/:type/export", async (ctx) => {
  const type = ctx.params.type;
  const builder = BUILDERS[type];
  if (!builder) throw new HttpError(404, "Jenis laporan tidak dikenal.", "not_found");
  const format = (ctx.query.get("format") || "csv").toLowerCase();
  if (!["csv", "xlsx", "pdf"].includes(format)) throw new HttpError(422, "Format harus csv, xlsx, atau pdf.", "validation_error");
  const bundle = builder(ctx);
  const threshold = Number(setting("export_async_row_threshold") || 2000);
  const asyncRequested = ctx.query.get("async") === "1";

  if (asyncRequested || bundle.rows.length > threshold) {
    const jobId = insert("export_jobs", {
      user_id: ctx.user!.id, report_type: type, format, params: JSON.stringify(Object.fromEntries(ctx.query)),
      status: "queued", row_count: bundle.rows.length,
    });
    setTimeout(() => {
      try {
        update("export_jobs", jobId, { status: "processing" });
        const file = buildFile(bundle, format);
        const filename = `${bundle.filename}.${file.ext}`;
        const path = join(UPLOAD_DIR, "exports", filename);
        writeFileSync(path, file.data);
        update("export_jobs", jobId, { status: "done", file_path: `exports/${filename}`, completed_at: new Date().toISOString() });
        notifyUser(ctx.user!.id, "Export laporan selesai", `${bundle.title} (${bundle.rows.length} baris) siap diunduh.`, "success", "#/exports");
        audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "report.export_completed", objectType: "export_job", objectId: jobId, detail: { type, format, rows: bundle.rows.length }, ip: ctx.ip });
      } catch (e: any) {
        update("export_jobs", jobId, { status: "failed", error: String(e?.message ?? e) });
      }
    }, 50);
    audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "report.export_queued", objectType: "export_job", objectId: jobId, detail: { type, format, rows: bundle.rows.length }, ip: ctx.ip });
    return ctx.json({ async: true, job_id: jobId, rows: bundle.rows.length, message: "Export besar diproses di latar belakang. Anda akan diberi notifikasi." }, 202);
  }

  const file = buildFile(bundle, format);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "report.export", objectType: "report", objectId: type, detail: { format, rows: bundle.rows.length, params: Object.fromEntries(ctx.query) }, ip: ctx.ip });
  const filename = `${bundle.filename}.${file.ext}`;
  return new Response(new Blob([file.data as unknown as BlobPart], { type: file.mime }), {
    headers: {
      "content-type": file.mime,
      "content-disposition": `attachment; filename="${filename}"`,
      "content-length": String(file.data.length),
    },
  });
}, { auth: "user", rate: 30 });

/** Export semua jenis sekaligus dalam satu ZIP (bonus). */
reportRoutes.get("/api/reports/all/export", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const entries: { name: string; data: Uint8Array }[] = [];
  for (const type of ["daily", "monthly", "late", "overtime", "absent", "payroll"]) {
    try {
      const bundle = BUILDERS[type](ctx);
      const file = buildFile(bundle, "csv");
      entries.push({ name: `${bundle.filename}.csv`, data: file.data });
    } catch { /* lewati builder yang gagal */ }
  }
  const zip = createZip(entries);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "report.export_all", objectType: "report", detail: { files: entries.length }, ip: ctx.ip });
  return new Response(new Blob([zip as unknown as BlobPart], { type: "application/zip" }), {
    headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="faceattend-reports-${Date.now()}.zip"` },
  });
}, { auth: "user", rate: 10 });

/* ------------------------------- Export jobs ----------------------------- */

reportRoutes.get("/api/exports", async (ctx) => {
  const rows = all<any>(
    `SELECT * FROM export_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`, ctx.user!.id);
  return ctx.json({ items: rows.map((r) => ({ ...r, download_url: r.status === "done" ? fileUrl(r.file_path) : null })) });
}, { auth: "user" });

reportRoutes.get("/api/exports/:id/download", async (ctx) => {
  const job = get<any>("SELECT * FROM export_jobs WHERE id = ?", Number(ctx.params.id));
  if (!job) throw new HttpError(404, "Export tidak ditemukan", "not_found");
  if (job.user_id !== ctx.user!.id && !["hrd", "superadmin"].includes(ctx.user!.role)) throw new HttpError(403, "Akses ditolak", "forbidden");
  if (job.status !== "done" || !job.file_path) throw new HttpError(409, "Export belum selesai.", "not_ready");
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "report.export_downloaded", objectType: "export_job", objectId: job.id, ip: ctx.ip });
  const file = Bun.file(join(UPLOAD_DIR, job.file_path));
  if (!(await file.exists())) throw new HttpError(404, "File export sudah dibersihkan.", "not_found");
  return new Response(file, { headers: { "content-disposition": `attachment; filename="${job.file_path.split("/").pop()}"` } });
}, { auth: "user" });
