/** Seed data demo FaceAttend (idempotent; gunakan --force untuk reset). */
import { get, insert, migrate, run, setSetting, tx } from "./index.ts";
import { syncMasterData } from "./master-data.ts";
import { computeStatus, resolveShift } from "../lib/attendance.ts";
import { encryptEmbedding, l2normalize, sha256 } from "../lib/crypto.ts";
import { addDays, localDate, zonedTimeToUtc, isWeekend } from "../lib/time.ts";

function mulberry32(seed: number) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261004);
const randInt = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min;
const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];

const TZ = "Asia/Jakarta";
const DEMO_PASSWORD = "demo1234";

export async function seed(force = false) {
  migrate();
  const existing = get<{ n: number }>("SELECT COUNT(*) n FROM users")?.n ?? 0;
  if (existing && !force) {
    console.log("[seed] database sudah berisi data - dilewati (gunakan --force untuk reset).");
    return;
  }
  if (force) {
    console.log("[seed] menghapus data lama...");
    run("PRAGMA defer_foreign_keys = ON");
    for (const table of [
      "audit_logs", "notifications", "refresh_tokens", "used_nonces", "export_jobs", "data_requests",
      "leave_approvals", "permits", "leave_requests", "scan_attempts", "attendance_logs", "device_codes", "devices",
      "field_assignment_requests", "field_assignments", "employee_locations", "shift_assignments", "face_templates", "consents",
      "users", "employees", "shifts", "locations", "departments", "holidays",
    ]) {
      run(`DELETE FROM ${table}`);
    }
  }

  const passwordHash = await Bun.password.hash(DEMO_PASSWORD, { algorithm: "argon2id" });
  const today = localDate(new Date(), TZ);

  tx(() => {
    /* ------------------------------ Departemen ----------------------------- */
    const deptIds: Record<string, number> = {};
    for (const d of [
      { code: "MKT", name: "Marketing" }, { code: "PRD", name: "Produksi" },
      { code: "HRD", name: "HRD" }, { code: "IT", name: "IT" }, { code: "SEC", name: "Security" },
    ]) deptIds[d.code] = insert("departments", d);

    // Jabatan & jenis cuti normatif (sumber: jabatan akg.xls & Cuti Normatif.xls)
    syncMasterData();

    /* ------------------------------- Lokasi -------------------------------- */
    const locIds: Record<string, number> = {};
    locIds.HQ = insert("locations", {
      code: "HQ", name: "Kantor Pusat Jakarta", address: "Jl. Jend. Sudirman Kav. 1, Jakarta",
      lat: -6.175392, lng: 106.827153, radius_m: 150, policy: "strict", timezone: TZ,
    });
    locIds.CIKARANG = insert("locations", {
      code: "CIKARANG", name: "Pabrik Cikarang", address: "Kawasan Industri Jababeka, Cikarang",
      lat: -6.284317, lng: 107.152732, radius_m: 250, policy: "strict", timezone: TZ,
    });
    locIds.LAPANGAN = insert("locations", {
      code: "FIELD", name: "Area Tugas Luar (Fleksibel)", address: "-", lat: -6.2, lng: 106.8167,
      radius_m: 5000, policy: "flexible", timezone: TZ,
    });
    locIds.TLG = insert("locations", {
      code: "TLG", name: "PT Amarilys Karisma Gemilang Tegal", address: "Tegal, Jawa Tengah",
      lat: -7.050465, lng: 109.109177, radius_m: 300, policy: "strict", timezone: TZ,
    });
    // Lokasi kerja default tiap divisi: karyawan baru otomatis bisa absen.
    run("UPDATE departments SET default_location_id = ? WHERE default_location_id IS NULL", locIds.TLG);

    /* -------------------------------- Shift -------------------------------- */
    const shiftIds: Record<string, number> = {};
    shiftIds.REGULER = insert("shifts", { name: "Reguler", start_time: "09:00", end_time: "17:00", tolerance_min: 15, break_min: 60, crosses_midnight: 0, timezone: TZ });
    shiftIds.PAGI = insert("shifts", { name: "Pagi", start_time: "07:00", end_time: "15:00", tolerance_min: 10, break_min: 60, crosses_midnight: 0, timezone: TZ });
    shiftIds.SIANG = insert("shifts", { name: "Siang", start_time: "15:00", end_time: "23:00", tolerance_min: 10, break_min: 60, crosses_midnight: 0, timezone: TZ });
    shiftIds.MALAM = insert("shifts", { name: "Malam", start_time: "23:00", end_time: "07:00", tolerance_min: 10, break_min: 60, crosses_midnight: 1, timezone: TZ });

    /* ------------------------------ Karyawan ------------------------------- */
    type EmpSeed = {
      nip: string; name: string; email: string; position: string; dept: string;
      role: "employee" | "manager" | "hrd" | "superadmin" | "security"; manager?: string;
      shift: string; locations: string[]; enrolled?: boolean; join_date: string; phone: string;
    };
    const EMPLOYEES: EmpSeed[] = [
      { nip: "2020001", name: "Andi Prasetyo", email: "andi@demo.local", position: "Kepala Departemen Produksi", dept: "PRD", role: "manager", shift: "PAGI", locations: ["HQ", "CIKARANG"], join_date: "2020-02-01", phone: "0811-1000-001" },
      { nip: "2020002", name: "Maya Lestari", email: "maya@demo.local", position: "Kepala Departemen Marketing", dept: "MKT", role: "manager", shift: "REGULER", locations: ["HQ"], join_date: "2020-03-15", phone: "0811-1000-002" },
      { nip: "2018001", name: "Sari Puspita", email: "sari@demo.local", position: "HRD Specialist", dept: "HRD", role: "hrd", shift: "REGULER", locations: ["HQ"], join_date: "2018-01-08", phone: "0811-1000-003" },
      { nip: "2019001", name: "Dimas Aditya", email: "superadmin@demo.local", position: "IT Administrator", dept: "IT", role: "superadmin", shift: "REGULER", locations: ["HQ"], join_date: "2019-06-01", phone: "0811-1000-004" },
      { nip: "2021001", name: "Rina Anggraini", email: "rina@demo.local", position: "Marketing Staff", dept: "MKT", role: "employee", manager: "2020002", shift: "REGULER", locations: ["HQ", "LAPANGAN"], enrolled: true, join_date: "2021-01-11", phone: "0812-2000-001" },
      { nip: "2021002", name: "Fajar Nugroho", email: "fajar@demo.local", position: "Content Creator", dept: "MKT", role: "employee", manager: "2020002", shift: "REGULER", locations: ["HQ"], enrolled: true, join_date: "2021-04-05", phone: "0812-2000-002" },
      { nip: "2021003", name: "Lita Permata", email: "lita@demo.local", position: "Marketing Staff", dept: "MKT", role: "employee", manager: "2020002", shift: "REGULER", locations: ["HQ"], join_date: "2021-08-16", phone: "0812-2000-003" },
      { nip: "2019002", name: "Budi Hartono", email: "budi@demo.local", position: "Operator Produksi", dept: "PRD", role: "employee", manager: "2020001", shift: "PAGI", locations: ["CIKARANG"], enrolled: true, join_date: "2019-09-02", phone: "0813-3000-001" },
      { nip: "2019003", name: "Agus Salim", email: "agus@demo.local", position: "Operator Produksi", dept: "PRD", role: "employee", manager: "2020001", shift: "SIANG", locations: ["CIKARANG"], enrolled: true, join_date: "2019-10-14", phone: "0813-3000-002" },
      { nip: "2019004", name: "Slamet Riyadi", email: "slamet@demo.local", position: "Operator Produksi", dept: "PRD", role: "employee", manager: "2020001", shift: "MALAM", locations: ["CIKARANG"], join_date: "2019-11-25", phone: "0813-3000-003" },
      { nip: "2022001", name: "Dedi Kurniawan", email: "dedi@demo.local", position: "Teknisi", dept: "PRD", role: "employee", manager: "2020001", shift: "PAGI", locations: ["CIKARANG"], join_date: "2022-02-07", phone: "0813-3000-004" },
      { nip: "2022002", name: "Rizky Pratama", email: "rizky@demo.local", position: "QC Inspector", dept: "PRD", role: "employee", manager: "2020001", shift: "SIANG", locations: ["CIKARANG"], enrolled: true, join_date: "2022-06-20", phone: "0813-3000-005" },
      { nip: "2023001", name: "Wahyu Hidayat", email: "wahyu@demo.local", position: "Operator Produksi", dept: "PRD", role: "employee", manager: "2020001", shift: "MALAM", locations: ["CIKARANG"], join_date: "2023-01-09", phone: "0813-3000-006" },
      { nip: "2023002", name: "Nadia Safitri", email: "nadia@demo.local", position: "HRD Staff", dept: "HRD", role: "employee", manager: "2018001", shift: "REGULER", locations: ["HQ"], join_date: "2023-03-13", phone: "0814-4000-001" },
      { nip: "2023003", name: "Yoga Pratama", email: "yoga@demo.local", position: "IT Support", dept: "IT", role: "employee", manager: "2019001", shift: "REGULER", locations: ["HQ"], join_date: "2023-07-03", phone: "0814-4000-002" },
      { nip: "2023004", name: "Citra Amelia", email: "citra@demo.local", position: "Marketing Staff", dept: "MKT", role: "employee", manager: "2020002", shift: "REGULER", locations: ["HQ", "LAPANGAN"], join_date: "2023-09-18", phone: "0814-4000-003" },
      { nip: "2021004", name: "Joko Susilo", email: "security@demo.local", position: "Petugas Security", dept: "SEC", role: "security", manager: "2020001", shift: "REGULER", locations: ["TLG"], join_date: "2021-05-03", phone: "0812-2000-004" },
    ];

    const empIds: Record<string, number> = {};
    const empRoles: Record<string, EmpSeed> = {};
    for (const e of EMPLOYEES) {
      empIds[e.nip] = insert("employees", {
        nip: e.nip, name: e.name, email: e.email, phone: e.phone, position: e.position,
        department_id: deptIds[e.dept], status: "active", enrollment_status: "not_enrolled",
        join_date: e.join_date, timezone: TZ,
      });
      empRoles[e.nip] = e;
    }
    for (const e of EMPLOYEES) {
      if (e.manager) run("UPDATE employees SET manager_id = ? WHERE id = ?", empIds[e.manager], empIds[e.nip]);
    }
    for (const e of EMPLOYEES) {
      for (const loc of e.locations) insert("employee_locations", { employee_id: empIds[e.nip], location_id: locIds[loc] });
      // Semua karyawan juga boleh absen di kantor Tegal (lokasi perusahaan saat ini).
      if (!e.locations.includes("TLG")) insert("employee_locations", { employee_id: empIds[e.nip], location_id: locIds.TLG });
      insert("shift_assignments", { employee_id: empIds[e.nip], shift_id: shiftIds[e.shift], effective_from: e.join_date, effective_to: null });
    }

    /* -------------------------------- Akun --------------------------------- */
    for (const e of EMPLOYEES) {
      insert("users", {
        email: e.email, password_hash: passwordHash, role: e.role, employee_id: empIds[e.nip],
        is_active: 1, last_login_at: null,
      });
    }
    // Akun Security lama (tanpa karyawan) tidak dibuat lagi: petugas security kini
    // terdaftar sebagai karyawan biasa + peran security agar tetap bisa absen.

    /* --------------------------- Consent & template ------------------------ */
    const enrolledNips = EMPLOYEES.filter((e) => e.enrolled).map((e) => e.nip);
    for (const nip of enrolledNips) {
      const employeeId = empIds[nip];
      const consentId = insert("consents", {
        employee_id: employeeId, document_version: "v1.0-2026-10",
        approved_at: new Date(Date.now() - randInt(20, 180) * 86400000).toISOString(),
        device_info: "Seed Demo", ip: "127.0.0.1",
      });
      for (let t = 0; t < 5; t++) {
        const vec = l2normalize(Array.from({ length: 128 }, () => rnd() * 2 - 1));
        insert("face_templates", {
          employee_id: employeeId, embedding_encrypted: encryptEmbedding(vec),
          model_version: "faceapi-128d-v1", quality_score: randInt(68, 94), consent_id: consentId, is_active: 1,
        });
      }
      run("UPDATE employees SET enrollment_status='enrolled' WHERE id = ?", employeeId);
    }

    /* ------------------------------- Libur --------------------------------- */
    const holidays = [
      { date: `${today.slice(0, 4)}-08-17`, name: "Hari Kemerdekaan RI" },
      { date: `${today.slice(0, 4)}-12-25`, name: "Hari Raya Natal" },
      { date: `${today.slice(0, 4)}-05-01`, name: "Hari Buruh Internasional" },
      { date: addDays(today, 10), name: "Cuti Bersama Perusahaan" },
    ];
    for (const h of holidays) insert("holidays", { date: h.date, name: h.name, is_national: 1 });

    /* ---------------------------- Riwayat absen ---------------------------- */
    const shiftsByName: Record<string, any> = {
      REGULER: { start: 9 * 60, end: 17 * 60, tol: 15, break: 60, cross: 0 },
      PAGI: { start: 7 * 60, end: 15 * 60, tol: 10, break: 60, cross: 0 },
      SIANG: { start: 15 * 60, end: 23 * 60, tol: 10, break: 60, cross: 0 },
      MALAM: { start: 23 * 60, end: 7 * 60, tol: 10, break: 60, cross: 1 },
    };
    const holidaySet = new Set(holidays.map((h) => h.date));
    const deviceHq = insert("devices", {
      name: "Kiosk HQ Pintu Utama", type: "kiosk", location_id: locIds.HQ,
      token_hash: sha256("demo-kiosk-token"), signing_secret: "demo-kiosk-secret",
      status: "active", app_version: "1.0.0", last_seen_at: new Date().toISOString(),
      camera_health: "ok", template_version: Date.now(),
    });
    const deviceCkr = insert("devices", {
      name: "Kiosk Pabrik Cikarang", type: "kiosk", location_id: locIds.CIKARANG,
      status: "pending", camera_health: null,
    });

    const m = (min: number) => {
      const h = Math.floor(min / 60) % 24, mm = Math.round(min % 60);
      return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    };

    let attendanceCount = 0;
    for (let dayOffset = 21; dayOffset >= 0; dayOffset--) {
      const date = addDays(today, -dayOffset);
      if (isWeekend(date) || holidaySet.has(date)) continue;
      for (const e of EMPLOYEES) {
        if (rnd() > 0.88) continue; // tidak hadir (alpa)
        const shift = shiftsByName[e.shift];
        const isLate = rnd() < 0.22;
        const inMin = shift.start + (isLate ? shift.tol + randInt(3, 45) : randInt(-12, shift.tol));
        const outDelta = randInt(-25, 80);
        const tz = TZ;
        const inTime = zonedTimeToUtc(date, m(inMin), tz);

        let outDate = date;
        let outMin = shift.end + outDelta;
        if (shift.cross && outMin >= 24 * 60) { outMin -= 24 * 60; outDate = addDays(date, 1); }
        const outTime = zonedTimeToUtc(outDate, m(outMin), tz);

        const stIn = computeStatus({ employeeId: empIds[e.nip], type: "in", eventTime: inTime, tz });
        insert("attendance_logs", {
          employee_id: empIds[e.nip], type: "in", event_time: inTime.toISOString(), server_time: inTime.toISOString(),
          work_date: date, device_id: deviceHq, location_id: shift.cross ? locIds.CIKARANG : locIds[e.locations[0]],
          lat: null, lng: null, match_score: 0.86 + rnd() * 0.12, liveness_score: 0.72 + rnd() * 0.25,
          liveness_mode: "passive", status: stIn.status, source: "online",
          idempotency_key: `seed-${e.nip}-${date}-in`, late_minutes: stIn.late_minutes,
          early_leave_minutes: 0, overtime_minutes: 0, notes: stIn.note ?? null,
        });
        attendanceCount++;
        const isEarly = rnd() < 0.08;
        if (!isEarly) {
          const stOut = computeStatus({ employeeId: empIds[e.nip], type: "out", eventTime: outTime, tz });
          insert("attendance_logs", {
            employee_id: empIds[e.nip], type: "out", event_time: outTime.toISOString(), server_time: outTime.toISOString(),
            work_date: date, device_id: deviceHq, location_id: locIds[e.locations[0]],
            match_score: 0.86 + rnd() * 0.12, liveness_score: 0.72 + rnd() * 0.25,
            liveness_mode: "passive", status: stOut.status, source: "online",
            idempotency_key: `seed-${e.nip}-${date}-out`, late_minutes: 0,
            early_leave_minutes: stOut.early_leave_minutes, overtime_minutes: stOut.overtime_minutes,
            work_minutes: stOut.work_minutes, notes: stOut.note ?? null,
          });
          attendanceCount++;
        }
      }
    }

    /* ------------------------- Log scan gagal & anomali -------------------- */
    const failReasons = ["unknown_face", "liveness_failed", "face_mismatch", "geofence", "no_face", "duplicate"];
    for (let i = 0; i < 60; i++) {
      const dayBack = randInt(0, 14);
      const date = addDays(today, -dayBack);
      const emp = pick(EMPLOYEES);
      const reason = pick(failReasons);
      insert("scan_attempts", {
        device_id: deviceHq, employee_id: reason === "unknown_face" || reason === "no_face" ? null : empIds[emp.nip],
        location_id: locIds.HQ, result: reason === "gray_zone" ? "gray_zone" : "rejected", fail_reason: reason,
        match_score: reason === "unknown_face" ? rnd() * 0.5 : 0.6 + rnd() * 0.2,
        liveness_score: reason === "liveness_failed" ? rnd() * 0.5 : 0.7 + rnd() * 0.2,
        liveness_mode: "passive", event_time: zonedTimeToUtc(date, `${String(randInt(6, 18)).padStart(2, "0")}:${String(randInt(0, 59)).padStart(2, "0")}`, TZ).toISOString(),
      });
    }
    // Log offline yang ditandai (jam perangkat menyimpang)
    const lastWorkday = (() => { let d = today; for (let i = 0; i < 6; i++) { if (!isWeekend(d)) return d; d = addDays(d, -1); } return d; })();
    insert("attendance_logs", {
      employee_id: empIds["2021001"], type: "in", event_time: zonedTimeToUtc(lastWorkday, "09:12", TZ).toISOString(),
      server_time: new Date().toISOString(), work_date: lastWorkday, device_id: deviceHq, location_id: locIds.HQ,
      match_score: 0.81, liveness_score: 0.69, liveness_mode: "passive+active", status: "pending_review",
      source: "offline", idempotency_key: `seed-offline-rina-${lastWorkday}`,
      notes: "flags:offline_sync,clock_ahead | Sinkron dari kiosk setelah koneksi pulih",
    });
    // Override manual HRD
    insert("attendance_logs", {
      employee_id: empIds["2021003"], type: "in", event_time: zonedTimeToUtc(lastWorkday, "09:05", TZ).toISOString(),
      server_time: new Date().toISOString(), work_date: lastWorkday, location_id: locIds.HQ,
      status: "on_time", source: "override", idempotency_key: `seed-override-lita-${lastWorkday}`,
      override_reason: "Kamera perangkat mengalami kerusakan saat jam masuk.", notes: "Override oleh Sari Puspita: Kamera perangkat rusak.",
      late_minutes: 0, early_leave_minutes: 0, overtime_minutes: 0,
    });

    /* ------------------------------ Izin & cuti ---------------------------- */
    const leaveSeeds = [
      { nip: "2021001", type: "cuti", start: addDays(today, 7), end: addDays(today, 9), reason: "Cuti tahunan keluarga", status: "pending_l1", level: 1 },
      { nip: "2019002", type: "sakit", start: addDays(today, -3), end: addDays(today, -3), reason: "Demam, surat dokter terlampir", status: "approved", level: 2 },
      { nip: "2021002", type: "koreksi", start: lastWorkday, end: lastWorkday, reason: "Lupa check-out saat pulang", status: "approved", level: 1, correction_type: "out", correction_time: `${lastWorkday}T17:05:00` },
      { nip: "2023001", type: "cuti", start: addDays(today, 14), end: addDays(today, 16), reason: "Acara keluarga di luar kota", status: "pending_hrd", level: 2 },
      { nip: "2022001", type: "izin", start: addDays(today, -1), end: addDays(today, -1), reason: "Mengurus dokumen kendaraan", status: "rejected", level: 1 },
    ];
    for (const l of leaveSeeds) {
      const employeeId = empIds[l.nip];
      const emp = empRoles[l.nip];
      const leaveId = insert("leave_requests", {
        employee_id: employeeId, type: l.type, start_date: l.start, end_date: l.end, reason: l.reason,
        correction_type: (l as any).correction_type ?? null, correction_time: (l as any).correction_time ?? null,
        status: l.status, current_level: l.level,
        decided_at: l.status === "approved" || l.status === "rejected" ? new Date().toISOString() : null,
      });
      if (l.status === "approved" && l.level === 2) {
        insert("leave_approvals", { leave_id: leaveId, level: 1, approver_id: userIdOf("2020001"), action: "forwarded", comment: "Disetujui, diteruskan ke HRD." });
        insert("leave_approvals", { leave_id: leaveId, level: 2, approver_id: userIdOf("2018001"), action: "approved", comment: "Disetujui. Semoga lekas sembuh." });
      } else if (l.status === "approved") {
        const managerNip = emp.manager ?? "2018001";
        insert("leave_approvals", { leave_id: leaveId, level: 1, approver_id: userIdOf(managerNip), action: "approved", comment: "Disetujui." });
      } else if (l.status === "pending_hrd") {
        insert("leave_approvals", { leave_id: leaveId, level: 1, approver_id: userIdOf(emp.manager ?? "2020001"), action: "forwarded", comment: "Disetujui atasan, menunggu HRD." });
      } else if (l.status === "rejected") {
        insert("leave_approvals", { leave_id: leaveId, level: 1, approver_id: userIdOf(emp.manager ?? "2020001"), action: "rejected", comment: "Tanggal berbenturan dengan jadwal produksi." });
      }
    }

    function userIdOf(nip: string): number {
      return get<{ id: number }>("SELECT id FROM users WHERE employee_id = ?", empIds[nip])?.id ?? 1;
    }

    /* --------------------------- Tugas luar (field) ------------------------ */
    insert("field_assignments", {
      employee_id: empIds["2021001"], location_id: locIds.LAPANGAN, label: "Kunjungan klien - Sudirman",
      lat: -6.2088, lng: 106.8456, radius_m: 400,
      start_at: new Date(Date.now() - 3600_000).toISOString(), end_at: new Date(Date.now() + 3 * 86400_000).toISOString(),
      created_by: userIdOf("2020002"),
    });

    /* ------------------------- Pengaturan & notifikasi --------------------- */
    setSetting("company_name", "PT Amarilys Karisma Gemilang");

    for (const u of [
      { nip: "2018001", title: "5 pengajuan menunggu persetujuan", body: "Terdapat pengajuan izin/cuti/koreksi yang menunggu tindakan Anda.", type: "info", link: "#/leaves" },
      { nip: "2018001", title: "Log offline perlu review", body: "1 log absensi offline ditandai jam perangkat menyimpang.", type: "warning", link: "#/anomalies" },
      { nip: "2020002", title: "Pengajuan cuti anggota tim", body: "Rina Anggraini mengajukan cuti. Menunggu persetujuan Anda.", type: "info", link: "#/leaves" },
      { nip: "2020001", title: "Pengajuan cuti anggota tim", body: "Wahyu Hidayat mengajukan cuti.", type: "info", link: "#/leaves" },
      { nip: "2021001", title: "Selamat datang di FaceAttend", body: "Wajah Anda sudah terdaftar. Absen kini cukup dengan scan wajah.", type: "success", link: "#/attend" },
    ]) {
      insert("notifications", {
        user_id: get<{ id: number }>("SELECT id FROM users WHERE email = ?", empRoles[u.nip].email)?.id ?? 1,
        title: u.title, body: u.body, type: u.type, link: u.link,
      });
    }

    /* --------------------------- Permintaan privasi ------------------------ */
    insert("data_requests", { employee_id: empIds["2021003"], type: "update", note: "Ingin memperbarui foto profil dan re-enrollment karena perubahan penampilan." });

    /* ------------------------------- Audit --------------------------------- */
    insert("audit_logs", { actor_name: "system", actor_type: "system", action: "system.seed_demo_data", detail: JSON.stringify({ employees: EMPLOYEES.length, attendance: attendanceCount }), ip: "127.0.0.1" });
    insert("audit_logs", { actor_name: "Sari Puspita", actor_type: "user", action: "enrollment.completed", object_type: "employee", object_id: String(empIds["2021001"]), detail: JSON.stringify({ templates: 5, demo: true }) });
    insert("audit_logs", { actor_name: "Dimas Aditya", actor_type: "user", action: "settings.updated", object_type: "settings", object_id: "global", detail: JSON.stringify({ match_threshold_cosine: "0.82" }) });
  });

  console.log(`[seed] selesai. Password semua akun demo: ${DEMO_PASSWORD}`);
  console.log("[seed] Akun: superadmin@demo.local (superadmin), sari@demo.local (HRD), andi@demo.local / maya@demo.local (manager), rina@demo.local (karyawan)");
}

if (import.meta.main) {
  const force = process.argv.includes("--force");
  await seed(force);
}
