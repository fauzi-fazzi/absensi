/**
 * Impor data pegawai & absensi finger dari ekspor mesin lama (dt_pgw.xml, dt_absen.xml).
 * - Menghapus data demo/percobaan (audit_logs tetap append-only).
 * - Login pegawai memakai NIP sebagai username, password awal 12345678.
 * - Absensi mode 1 = masuk, 2 = pulang; mode lain disimpan di legacy_scans.
 * Jalankan: bun scripts/import-legacy.ts [--dry-run]
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { all, get, insert, migrate, run, tx } from "../server/src/db/index.ts";
import { zonedTimeToUtc } from "../server/src/lib/time.ts";

const ROOT = join(import.meta.dir, "..");
const PGW_FILE = join(ROOT, "data/legacy/dt_pgw.xml");
const ABS_FILE = join(ROOT, "data/legacy/dt_absen.xml");
const DEFAULT_PASSWORD = "12345678";
const TZ = "Asia/Jakarta";
const DRY = process.argv.includes("--dry-run");

migrate();

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");

function parseGrid(path: string): Record<string, string>[] {
  const xml = readFileSync(path, "utf8");
  return [...xml.matchAll(/<ROW ([^>]*?)><\/ROW>/g)].map((m) => {
    const a: Record<string, string> = {};
    for (const x of m[1].matchAll(/([A-Za-z0-9_]+)="([^"]*)"/g)) a[x[1]] = decode(x[2]).trim();
    return a;
  });
}

function slugCode(name: string, used: Set<string>): string {
  let base = name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 18) || "DEPT";
  let code = base;
  let i = 2;
  while (used.has(code)) code = `${base.slice(0, 15)}-${i++}`;
  used.add(code);
  return code;
}

const isoDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !v.startsWith("0000") ? v : null);

const pgw = parseGrid(PGW_FILE);
const abs = parseGrid(ABS_FILE);

console.log(`Sumber: ${pgw.length} pegawai, ${abs.length} scan.`);
for (const r of pgw) {
  r.dbg_pegawaipegawai_nip = r.dbg_pegawaipegawai_nip.replace(/^'+/g, "").trim();
  if (!r.dbg_pegawaipegawai_nip && r.dbg_pegawaipegawai_pin) {
    r.dbg_pegawaipegawai_nip = r.dbg_pegawaipegawai_pin;
    r._nip_fallback = "1";
  }
}
const bad = pgw.filter((r) => !r.dbg_pegawaipegawai_nip || !r.dbg_pegawaipegawai_nama);
if (bad.length) throw new Error(`Ada ${bad.length} pegawai tanpa NIP/nama.`);

// Gabungkan baris ganda dengan NIP sama (mis. artefak apostrof Excel).
const mergedNips: string[] = [];
const byNip = new Map<string, Record<string, string>>();
for (const r of pgw) {
  const nip = r.dbg_pegawaipegawai_nip;
  const cur = byNip.get(nip);
  if (!cur) { byNip.set(nip, { ...r }); continue; }
  mergedNips.push(nip);
  if (r.dbg_pegawaipegawai_nama.length > cur.dbg_pegawaipegawai_nama.length) cur.dbg_pegawaipegawai_nama = r.dbg_pegawaipegawai_nama;
  for (const key of ["dbg_pegawaipembagian1_nama", "dbg_pegawaipembagian2_nama", "dbg_pegawaipembagian3_nama", "dbg_pegawaipegawai_telp", "dbg_pegawaijdw_kerja_m_name"] as const) {
    if (!cur[key] && r[key]) cur[key] = r[key];
  }
  const curJoin = cur.dbg_pegawaitgl_masuk_pertama;
  const newJoin = r.dbg_pegawaitgl_masuk_pertama;
  if (newJoin && (!curJoin || newJoin < curJoin)) cur.dbg_pegawaitgl_masuk_pertama = newJoin;
  if (newJoin && curJoin && newJoin >= curJoin) cur.dbg_pegawaipegawai_pin = r.dbg_pegawaipegawai_pin;
  if (r._nip_fallback) cur._nip_fallback = "1";
}
const pgwDedup = [...byNip.values()];
console.log(`Pegawai unik: ${pgwDedup.length}${mergedNips.length ? `, duplikat digabung: ${mergedNips.length}` : ""}.`);

const modeCount = new Map<string, number>();
for (const r of abs) modeCount.set(r.dbg_scanloginoutmode, (modeCount.get(r.dbg_scanloginoutmode) ?? 0) + 1);
const regular = abs.filter((r) => r.dbg_scanloginoutmode === "1" || r.dbg_scanloginoutmode === "2");
const special = abs.length - regular.length;

console.log("Mode I/O:", Object.fromEntries(modeCount));
console.log(`Akan diimpor ke absensi: ${regular.length} scan (mode 1/2), arsip lengkap: ${abs.length}, khusus: ${special}.`);

if (DRY) {
  console.log("Dry-run: tidak ada perubahan.");
  process.exit(0);
}

// Pengaman: jangan menimpa database yang sudah berisi data real tanpa --force.
if (!process.argv.includes("--force") && (get<{ n: number }>("SELECT COUNT(*) n FROM employees")?.n ?? 0) > 100) {
  console.error("Database sudah berisi data real. Impor ulang akan MENGHAPUS data. Jalankan dengan --force bila benar-benar yakin.");
  process.exit(1);
}

// Hash password awal (satu per pegawai agar salt unik).
console.log("Menyiapkan hash password...");
const hashes = await Promise.all(pgwDedup.map(() => Bun.password.hash(DEFAULT_PASSWORD)));

const usedDeptCodes = new Set<string>();
const report: any = {
  imported_at: new Date().toISOString(),
  source: { employees: PGW_FILE, attendance: ABS_FILE },
  counts: { employees: pgwDedup.length, scans: abs.length, attendance_logs: regular.length, archived_only: special },
  duplicate_nips_merged: mergedNips,
  io_modes: Object.fromEntries(modeCount),
  departments: [] as string[],
  skipped_departments: 0,
  nip_fallback: pgwDedup.filter((r) => r._nip_fallback).map((r) => ({ pin: r.dbg_pegawaipegawai_pin, name: r.dbg_pegawaipegawai_nama })),
  credentials: { username: "NIP", password: DEFAULT_PASSWORD },
};

tx(() => {
  // 1) Bersihkan data percobaan (audit_logs tidak dihapus: append-only).
  for (const table of [
    "notifications", "refresh_tokens", "liveness_challenges", "used_nonces", "export_jobs", "data_requests",
    "permits", "leave_approvals", "leave_requests", "attendance_logs", "scan_attempts",
    "face_templates", "consents", "field_assignment_requests", "field_assignments",
    "rotation_assignments", "shift_assignments", "shift_rotations", "employee_locations",
    "device_codes", "devices", "payroll_locks", "holidays", "legacy_scans",
  ]) {
    try { run(`DELETE FROM ${table}`); }
    catch (e) { throw new Error(`Gagal menghapus ${table}: ${(e as Error).message}`); }
  }

  run("UPDATE users SET employee_id = NULL, username = COALESCE(username, 'superadmin') WHERE role = 'superadmin'");
  run("DELETE FROM users WHERE role != 'superadmin'");
  run("DELETE FROM employees");
  run("DELETE FROM departments");
  run("DELETE FROM positions");
  run("DELETE FROM locations");
  run("DELETE FROM sqlite_sequence WHERE name IN ('employees','departments','attendance_logs','legacy_scans')").changes;

  // 2) Departemen dari data real.
  const deptNames = [...new Set(pgwDedup.map((r) => r.dbg_pegawaipembagian2_nama).filter(Boolean))];
  const deptIds = new Map<string, number>();
  for (const name of deptNames) {
    const id = insert("departments", { code: slugCode(name, usedDeptCodes), name });
    deptIds.set(name, id);
    report.departments.push(name);
  }

  // 3) Pegawai + akun login.
  const empIds = new Map<string, number>();
  const empIdsByPin = new Map<string, number>();
  pgwDedup.forEach((r, idx) => {
    const nip = r.dbg_pegawaipegawai_nip;
    const email = `${nip}@amarilys.local`;
    const empId = insert("employees", {
      nip,
      name: r.dbg_pegawaipegawai_nama,
      email: null,
      phone: r.dbg_pegawaipegawai_telp || null,
      position: r.dbg_pegawaipembagian1_nama || null,
      department_id: deptIds.get(r.dbg_pegawaipembagian2_nama) ?? null,
      status: "active",
      enrollment_status: "not_enrolled",
      join_date: isoDate(r.dbg_pegawaitgl_masuk_pertama),
      timezone: TZ,
      legacy_pin: r.dbg_pegawaipegawai_pin || null,
      legacy_schedule: r.dbg_pegawaijdw_kerja_m_name || null,
      legacy_office: r.dbg_pegawaipembagian3_nama || null,
    });
    empIds.set(nip, empId);
    if (r.dbg_pegawaipegawai_pin) empIdsByPin.set(r.dbg_pegawaipegawai_pin, empId);
    insert("users", {
      email, username: nip, password_hash: hashes[idx], role: "employee",
      employee_id: empId, is_active: 1,
    });
  });

  // 3b) Master jabatan dari data real (untuk datalist form karyawan).
  const posNames = [...new Set(pgwDedup.map((r) => r.dbg_pegawaipembagian1_nama).filter(Boolean))];
  for (const name of posNames) insert("positions", { name });

  // 3c) Peran awal dari jabatan real (dapat diubah Super Admin di menu Pengguna).
  const roleRules: { role: string; like: string[] }[] = [
    { role: "security", like: ["%SECURITY%"] },
    { role: "manager", like: ["%SUPERVISOR%", "%COORDINATOR%", "%CHIEF%", "%HEAD%"] },
    { role: "hrd", like: ["PERSONALIA STAFF"] },
  ];
  for (const rule of roleRules) {
    const cond = rule.like.map(() => "UPPER(COALESCE(e.position,'')) LIKE ?").join(" OR ");
    run(`UPDATE users SET role = ? WHERE role = 'employee' AND employee_id IN (
      SELECT e.id FROM employees e WHERE ${cond})`, rule.role, ...rule.like);
  }

  // 4) Arsip lengkap semua scan finger (termasuk mode khusus).
  for (const r of abs) {
    insert("legacy_scans", {
      nip: r.dbg_scanlogpegawai_nip.replace(/^'+/g, "").trim(),
      employee_name: r.dbg_scanlogpegawai_nama || null,
      pin: r.dbg_scanlogpin || null,
      department: r.dbg_scanlogpembagian2_nama || null,
      position: r.dbg_scanlogpembagian1_nama || null,
      office: r.dbg_scanlogpembagian3_nama || null,
      scan_time: r.dbg_scanlogscan_date,
      io_mode: r.dbg_scanloginoutmode || null,
      verify_mode: r.dbg_scanlogverifymode || null,
      work_code: r.dbg_scanlogwork_code || null,
      device_sn: r.dbg_scanlogsn || null,
      device_name: r.dbg_scanlogdevice_name || null,
      source_file: "dt_absen.xml",
    });
  }

  // 5) Absensi operasional (mode 1/2). Status netral; shift real menyusul.
  for (const r of regular) {
    const scanNip = r.dbg_scanlogpegawai_nip.replace(/^'+/g, "").trim();
    const empId = empIds.get(scanNip) ?? empIdsByPin.get(r.dbg_scanlogpin);
    if (!empId) continue;
    const type = r.dbg_scanloginoutmode === "1" ? "in" : "out";
    const event = zonedTimeToUtc(r.dbg_scanlogtgl, r.dbg_scanlogjam, TZ);
    insert("attendance_logs", {
      employee_id: empId,
      type,
      event_time: event.toISOString(),
      server_time: new Date().toISOString(),
      work_date: r.dbg_scanlogtgl,
      status: "on_time",
      source: "offline",
      notes: `Impor finger ${r.dbg_scanlogdevice_name || "Mesin"} (PIN ${r.dbg_scanlogpin || "-"}, mode ${r.dbg_scanloginoutmode})`,
      idempotency_key: `legacy:${scanNip}:${r.dbg_scanlogscan_date}:${r.dbg_scanloginoutmode}`,
    });
  }
});

report.final = {
  employees: get<{ n: number }>("SELECT COUNT(*) n FROM employees")!.n,
  users: get<{ n: number }>("SELECT COUNT(*) n FROM users")!.n,
  departments: get<{ n: number }>("SELECT COUNT(*) n FROM departments")!.n,
  attendance_logs: get<{ n: number }>("SELECT COUNT(*) n FROM attendance_logs")!.n,
  legacy_scans: get<{ n: number }>("SELECT COUNT(*) n FROM legacy_scans")!.n,
  superadmin: all<any>("SELECT id, email, username, role, employee_id FROM users WHERE role = 'superadmin'"),
};

mkdirSync(join(ROOT, "reports"), { recursive: true });
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
writeFileSync(join(ROOT, `reports/import-legacy-${stamp}.json`), JSON.stringify(report, null, 2));

const csv = ["NIP,Nama,Username,Password,Departemen,Jabatan,PIN"];
for (const e of all<any>(
  `SELECT e.nip, e.name, u.username, e.legacy_pin, e.position, d.name AS dept
   FROM employees e JOIN users u ON u.employee_id = e.id LEFT JOIN departments d ON d.id = e.department_id
   ORDER BY e.name`,
)) {
  const q = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  csv.push([e.nip, e.name, e.username, DEFAULT_PASSWORD, e.dept, e.position, e.legacy_pin].map(q).join(","));
}
writeFileSync(join(ROOT, `reports/kredensial-pegawai-${stamp}.csv`), csv.join("\r\n"));

console.log(JSON.stringify(report.final, null, 2));
console.log(`Laporan: reports/import-legacy-${stamp}.json`);
console.log(`Kredensial: reports/kredensial-pegawai-${stamp}.csv`);
