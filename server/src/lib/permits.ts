/** Surat izin digital: nomor unik, token verifikasi, dan status masa berlaku. */
import { get, insert, setting } from "../db/index.ts";
import { randomToken } from "./crypto.ts";
import { localDate } from "./time.ts";

export const PERMIT_TYPE_LABEL: Record<string, string> = {
  izin: "Izin",
  tidak_berangkat: "Tidak Berangkat",
  cuti: "Cuti",
  sakit: "Sakit",
  tugas_luar: "Tugas Luar",
  spl: "Surat Perintah Lembur",
};

const TYPE_CODE: Record<string, string> = {
  izin: "IZN",
  tidak_berangkat: "TBK",
  cuti: "CTI",
  sakit: "SKT",
  tugas_luar: "TGL",
  spl: "SPL",
};

export function permitTypeLabel(type: string): string {
  return PERMIT_TYPE_LABEL[type] ?? type;
}

/** Sembunyikan sebagian nama untuk halaman verifikasi publik. */
export function maskName(name: string): string {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "-";
  return parts.map((p) => (p.length <= 2 ? p : p.slice(0, 2) + "***")).join(" ");
}

/** Terbitkan surat digital setelah pengajuan disetujui final (idempoten). */
export function issuePermitForLeave(leave: any, issuedBy: number | null) {
  const existing = get<any>(
    "SELECT * FROM permits WHERE request_type = ? AND request_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1",
    leave.type, leave.id,
  );
  if (existing) return existing;

  const year = String(leave.start_date).slice(0, 4);
  const company = (setting("company_code") || "AKG").toUpperCase();
  const prefix = `${TYPE_CODE[leave.type] ?? "PRM"}/${company}/${year}/`;
  const last = get<{ code: string }>(
    "SELECT code FROM permits WHERE code LIKE ? ORDER BY id DESC LIMIT 1", `${prefix}%`,
  );
  const lastSeq = last ? Number(String(last.code).split("/").pop()) : 0;
  const seq = Number.isFinite(lastSeq) ? lastSeq + 1 : 1;
  const code = `${prefix}${String(seq).padStart(6, "0")}`;

  const id = insert("permits", {
    code,
    request_type: leave.type,
    request_id: leave.id,
    employee_id: leave.employee_id,
    valid_from: leave.start_date,
    valid_to: leave.end_date,
    status: "active",
    qr_token: randomToken(24),
    issued_by: issuedBy,
    issued_at: new Date().toISOString(),
  });
  return get<any>("SELECT * FROM permits WHERE id = ?", id);
}

/** Apakah surat masih aktif pada tanggal lokal tertentu. */
export function permitValidity(permit: any, tz: string): { valid: boolean; reason: string } {
  if (!permit) return { valid: false, reason: "Surat tidak ditemukan." };
  if (permit.status === "revoked") return { valid: false, reason: "Surat sudah dicabut." };
  if (permit.status === "expired") return { valid: false, reason: "Surat sudah kedaluwarsa." };
  const today = localDate(new Date(), tz);
  if (today < permit.valid_from) return { valid: false, reason: "Surat belum berlaku." };
  if (today > permit.valid_to) return { valid: false, reason: "Surat sudah kedaluwarsa." };
  return { valid: true, reason: "Surat berlaku." };
}
