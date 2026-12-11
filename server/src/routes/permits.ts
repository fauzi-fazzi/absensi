/** Surat digital: verifikasi publik (QR/kode) dan verifikasi gate oleh Security. */
import { Router, HttpError } from "../lib/http.ts";
import { all, get, run } from "../db/index.ts";
import { requireRole } from "../lib/rbac.ts";
import { guardSelfAction } from "../lib/sod.ts";
import { audit } from "../lib/audit.ts";
import { maskName, permitTypeLabel, permitValidity } from "../lib/permits.ts";
import { setting } from "../db/index.ts";
import { fileUrl } from "../lib/files.ts";
import { createLetterPdf } from "../lib/pdf-letter.ts";

export const permitRoutes = new Router();

const PERMIT_SELECT = `
  SELECT p.*, e.name AS employee_name, e.nip, e.photo_ref, d.name AS department_name,
         lr.reason AS request_reason, lt.name AS leave_type_name
  FROM permits p
  JOIN employees e ON e.id = p.employee_id
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN leave_requests lr ON lr.id = p.request_id AND p.request_type = lr.type
  LEFT JOIN leave_types lt ON lt.code = lr.leave_type_code`;
function tz() {
  return setting("company_timezone") || "Asia/Jakarta";
}

/** Daftar surat digital untuk HRD/Superadmin. */
permitRoutes.get("/api/permits", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const q = ctx.query;
  if (q.get("status")) { conds.push("p.status = ?"); params.push(q.get("status")); }
  if (q.get("type")) { conds.push("p.request_type = ?"); params.push(q.get("type")); }
  if (q.get("search")) {
    const s = `%${q.get("search")}%`;
    conds.push("(e.name LIKE ? OR e.nip LIKE ? OR p.code LIKE ?)");
    params.push(s, s, s);
  }
  const rows = all<any>(
    `${PERMIT_SELECT} WHERE ${conds.join(" AND ")} ORDER BY p.issued_at DESC LIMIT 300`, ...params,
  );
  const items = rows.map((p) => {
    const v = permitValidity(p, tz());
    return {
      code: p.code,
      verify_token: p.qr_token,
      request_type: p.request_type,
      type_label: p.leave_type_name ?? permitTypeLabel(p.request_type),
      employee_name: p.employee_name,
      nip: p.nip,
      department_name: p.department_name ?? null,
      photo_url: fileUrl(p.photo_ref),
      valid_from: p.valid_from,
      valid_to: p.valid_to,
      status: p.status,
      valid: v.valid,
      validity_reason: v.reason,
      issued_at: p.issued_at,
      request_reason: p.request_reason ?? null,
    };
  });
  return ctx.json({ items });
}, { auth: "user" });

function publicPermitDto(permit: any) {
  const validity = permitValidity(permit, tz());
  return {
    code: permit.code,
    type: permit.request_type,
    type_label: permit.leave_type_name ?? permitTypeLabel(permit.request_type),
    name: maskName(permit.employee_name),
    status: permit.status,
    valid: validity.valid,
    reason: validity.reason,
    valid_from: permit.valid_from,
    valid_to: permit.valid_to,
    issued_at: permit.issued_at,
    company: setting("company_name"),
  };
}

/** Verifikasi publik lewat token QR (tidak bisa ditebak). */
permitRoutes.get("/api/permits/verify/:token", async (ctx) => {
  const token = String(ctx.params.token ?? "");
  const permit = token ? get<any>(`${PERMIT_SELECT} WHERE p.qr_token = ?`, token) : null;
  if (!permit) throw new HttpError(404, "Surat tidak ditemukan.", "not_found");
  audit({ actorType: "system", actorName: "public-verify", action: "permit.public_verified", objectType: "permit", objectId: permit.code, detail: { valid: permitValidity(permit, tz()).valid }, ip: ctx.ip });
  return ctx.json({ permit: publicPermitDto(permit) });
}, { auth: "none", rate: 120 });

/** Verifikasi berdasarkan kode surat (internal/Gate, wajib login). */
permitRoutes.get("/api/permits/:code", async (ctx) => {
  const permit = get<any>(`${PERMIT_SELECT} WHERE p.code = ?`, String(ctx.params.code));
  if (!permit) throw new HttpError(404, "Surat tidak ditemukan.", "not_found");
  return ctx.json({ permit: publicPermitDto(permit) });
}, { auth: "user", rate: 120 });

const PERMIT_TITLES: Record<string, string> = {
  izin: "SURAT IZIN",
  tidak_berangkat: "SURAT KETERANGAN TIDAK BERANGKAT",
  cuti: "SURAT CUTI",
  sakit: "SURAT KETERANGAN SAKIT",
  tugas_luar: "SURAT TUGAS LUAR",
  spl: "SURAT PERINTAH LEMBUR",
};

function publicBase(ctx: any): string {
  return String(process.env.APP_PUBLIC_URL || setting("public_url") || ctx.headers.get("origin") || `${ctx.url.protocol}//${ctx.headers.get("host")}`).replace(/\/$/, "");
}

/** Unduh surat resmi PDF (dengan QR verifikasi). */
permitRoutes.get("/api/permits/:code/letter.pdf", async (ctx) => {
  const code = String(ctx.params.code);
  const permit = get<any>(`${PERMIT_SELECT} WHERE p.code = ?`, code);
  if (!permit) throw new HttpError(404, "Surat tidak ditemukan.", "not_found");
  const isOwner = permit.employee_id === ctx.user!.employeeId;
  if (!isOwner && !["hrd", "superadmin", "security"].includes(ctx.user!.role)) {
    throw new HttpError(403, "Akses ditolak", "forbidden");
  }
  const validity = permitValidity(permit, tz());
  const approvals = all<any>(
    `SELECT la.level, la.action, la.acted_at, e.name AS approver_name
     FROM leave_approvals la
     LEFT JOIN users u ON u.id = la.approver_id
     LEFT JOIN employees e ON e.id = u.employee_id
     WHERE la.leave_id = ? AND la.action IN ('approved','forwarded')
     ORDER BY la.level, la.acted_at`, permit.request_id,
  );
  const roleLabel = (level: number) => level === 1 ? "Atasan Divisi" : level === 2 ? "Security" : "HRD";
  const hrdApprover = [...approvals].reverse().find((a) => a.level === 3)?.approver_name ?? setting("company_name");
  const qrText = `${publicBase(ctx)}/#/verify/${permit.qr_token}`;
  const pdf = createLetterPdf({
    company: setting("company_name"),
    companySub: setting("company_address") || "Dokumen resmi kepegawaian",
    title: PERMIT_TITLES[permit.request_type] ?? "SURAT KETERANGAN",
    number: permit.code,
    dateLine: `Tanggal: ${permit.issued_at.slice(0, 10)}`,
    intro: "Yang bertanda tangan di bawah ini menerangkan bahwa permohonan berikut telah disetujui:",
    fields: [
      { label: "Nama", value: permit.employee_name },
      { label: "NIP", value: permit.nip },
      { label: "Departemen", value: permit.department_name ?? "-" },
      { label: "Jenis", value: permit.leave_type_name ?? permitTypeLabel(permit.request_type) },
      { label: "Periode", value: `${permit.valid_from} s/d ${permit.valid_to}` },
      { label: "Status Surat", value: validity.valid ? "BERLAKU" : `TIDAK BERLAKU (${validity.reason})` },
    ],
    reason: permit.request_reason ?? undefined,
    approvals: approvals.map((a) => ({ role: roleLabel(Number(a.level)), name: a.approver_name ?? "-", at: String(a.acted_at).slice(0, 10) })),
    signatureName: hrdApprover,
    signatureRole: "HRD / Admin",
    qrText,
    qrCaption: "Pindai untuk verifikasi surat",
    notes: ["Surat ini sah selama periode berlaku dan dapat dicabut oleh HRD."],
  });
  audit({
    actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "permit.letter_downloaded",
    objectType: "permit", objectId: code, ip: ctx.ip,
  });
  const filename = `surat-${code.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`;
  return new Response(new Blob([pdf as unknown as BlobPart], { type: "application/pdf" }), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${filename}"`,
      "content-length": String(pdf.length),
    },
  });
}, { auth: "user", rate: 30 });

/** Verifikasi oleh Security/HRD di gate: data lengkap + audit. */
permitRoutes.get("/api/gate/verify", async (ctx) => {
  requireRole(ctx.user, ["security", "hrd", "superadmin"]);
  const code = String(ctx.query.get("code") ?? "").trim();
  if (!code) throw new HttpError(422, "Kode surat wajib diisi.", "validation_error");
  const permit = get<any>(`${PERMIT_SELECT} WHERE p.code = ?`, code);
  const validity = permitValidity(permit, tz());
  if (permit) {
    const approvals = all<any>(
      `SELECT la.level, la.action, la.comment, la.acted_at, e.name AS approver_name
       FROM leave_approvals la LEFT JOIN users u ON u.id = la.approver_id LEFT JOIN employees e ON e.id = u.employee_id
       WHERE la.leave_id = ? ORDER BY la.level, la.acted_at`, permit.request_id,
    );
    audit({
      actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "permit.verified",
      objectType: "permit", objectId: permit.code,
      detail: { valid: validity.valid, reason: validity.reason, employee_id: permit.employee_id }, ip: ctx.ip,
    });
    return ctx.json({
      permit: {
        code: permit.code,
        type: permit.request_type,
        type_label: permit.leave_type_name ?? permitTypeLabel(permit.request_type),
        name: permit.employee_name,
        nip: permit.nip,
        photo_url: fileUrl(permit.photo_ref),
        department: permit.department_name ?? null,
        status: permit.status,
        valid: validity.valid,
        reason: validity.reason,
        valid_from: permit.valid_from,
        valid_to: permit.valid_to,
        issued_at: permit.issued_at,
        request_reason: permit.request_reason ?? null,
        approvals,
      },
    });
  }
  audit({
    actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "permit.verify_failed",
    objectType: "permit", objectId: code, detail: { reason: "not_found" }, ip: ctx.ip,
  });
  throw new HttpError(404, "Surat tidak ditemukan atau tidak valid.", "not_found");
}, { auth: "user", rate: 120 });

/** Cabut surat (HRD/Superadmin) — mis. pembatalan izin. */
permitRoutes.post("/api/permits/:code/revoke", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const code = String(ctx.params.code);
  const permit = get<any>("SELECT * FROM permits WHERE code = ?", code);
  if (!permit) throw new HttpError(404, "Surat tidak ditemukan.", "not_found");
  guardSelfAction(ctx.user!, permit.employee_id, "mencabut surat digital sendiri", ctx.ip);
  if (permit.status === "revoked") return ctx.json({ ok: true, status: "revoked" });
  const body = await ctx.body().catch(() => ({} as any));
  run(
    "UPDATE permits SET status = 'revoked', revoked_at = ?, revoked_by = ?, revoke_reason = ? WHERE id = ?",
    new Date().toISOString(), ctx.user!.id, body?.reason ? String(body.reason).slice(0, 300) : null, permit.id,
  );
  audit({
    actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "permit.revoked",
    objectType: "permit", objectId: code, detail: { reason: body?.reason ?? null }, ip: ctx.ip,
  });
  return ctx.json({ ok: true, status: "revoked" });
}, { auth: "user" });
