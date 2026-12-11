/**
 * Test logika bisnis backend (NFR-CMP-04).
 * Menggunakan database sementara terpisah dari data demo.
 */
import { describe, expect, test, beforeAll } from "bun:test";
import { rmSync, mkdirSync } from "node:fs";

const TEST_DIR = "/tmp/opencode/faceattend-test";
process.env.DB_PATH = `${TEST_DIR}/test.db`;
process.env.DATA_DIR = TEST_DIR;
process.env.DISABLE_RATE_LIMIT = "1";
rmSync(TEST_DIR, { recursive: true, force: true });
mkdirSync(TEST_DIR, { recursive: true });

const dbMod = await import("../src/db/index.ts");
const { migrate, insert, run, get, db, setting, setSetting } = dbMod;
const attendance = await import("../src/lib/attendance.ts");
const { computeStatus, assertNoDuplicate, determineType, resolveShift, leaveBalance, alreadyLoggedOnDay, classifyFaceMatch } = attendance;
const geo = await import("../src/lib/geo.ts");
const { haversineMeters, validateGeofence, speedAnomaly } = geo;
const crypto = await import("../src/lib/crypto.ts");
const { signJwt, verifyJwt, encryptEmbedding, decryptEmbedding, cosineSimilarity, l2normalize, totp, verifyTotp, signPayload, sha256 } = crypto;
const time = await import("../src/lib/time.ts");
const { zonedTimeToUtc, localDate, addDays, daysBetween, monthRange, minutesFromHHMM } = time;
const { createXlsx } = await import("../src/lib/xlsx.ts");
const { createPdf } = await import("../src/lib/pdf.ts");
const { createZip, crc32 } = await import("../src/lib/zip.ts");
const { employeeScope, canViewEmployee } = await import("../src/lib/rbac.ts");
const sod = await import("../src/lib/sod.ts");
const filesMod = await import("../src/lib/files.ts");
const loginGuard = await import("../src/lib/loginGuard.ts");
const livenessMod = await import("../src/lib/liveness.ts");
const permitsLib = await import("../src/lib/permits.ts");
const payrollLib = await import("../src/lib/payroll.ts");
const permsMod = await import("../src/lib/permissions.ts");
const { getPermissionMatrix, hasPermission, PERMISSIONS } = permsMod;

let deptId = 0, empId = 0, emp2Id = 0, managerEmpId = 0, shiftId = 0, locId = 0;
const TZ = "Asia/Jakarta";

beforeAll(() => {
  migrate();
  deptId = insert("departments", { code: "TST", name: "Test Dept" });
  managerEmpId = insert("employees", { nip: "T-MGR", name: "Manajer Test", department_id: deptId, status: "active" });
  empId = insert("employees", { nip: "T-001", name: "Karyawan Test", department_id: deptId, manager_id: managerEmpId, status: "active", timezone: TZ });
  emp2Id = insert("employees", { nip: "T-002", name: "Karyawan Dua", department_id: deptId, status: "active", timezone: TZ });
  run("UPDATE employees SET manager_id = ? WHERE id = ?", managerEmpId, empId);
  shiftId = insert("shifts", { name: "Test Pagi", start_time: "07:00", end_time: "15:00", tolerance_min: 10, break_min: 60, crosses_midnight: 0, timezone: TZ });
  insert("shift_assignments", { employee_id: empId, shift_id: shiftId, effective_from: "2026-01-01", effective_to: null });
  locId = insert("locations", { code: "T-LOC", name: "Lokasi Test", lat: -6.175392, lng: 106.827153, radius_m: 100, policy: "strict", timezone: TZ });
  insert("employee_locations", { employee_id: empId, location_id: locId });
});

describe("waktu & zona waktu (NFR-CMP-05)", () => {
  test("konversi waktu lokal ke UTC", () => {
    expect(zonedTimeToUtc("2026-10-05", "08:00", TZ).toISOString()).toBe("2026-10-05T01:00:00.000Z");
  });
  test("tanggal lokal dari timestamp UTC", () => {
    expect(localDate("2026-10-05T17:30:00Z", TZ)).toBe("2026-10-06");
    expect(localDate("2026-10-05T16:59:00Z", TZ)).toBe("2026-10-05");
  });
  test("aritmetika tanggal", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(daysBetween("2026-10-01", "2026-10-05")).toBe(5);
    expect(daysBetween("2026-10-05", "2026-10-05")).toBe(1);
    expect(monthRange("2026-02")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(minutesFromHHMM("07:30")).toBe(450);
  });
});

describe("kriptografi & privasi (NFR-SEC-01/04)", () => {
  test("embedding terenkripsi AES-256-GCM roundtrip", () => {
    const vec = l2normalize(Array.from({ length: 128 }, (_, i) => Math.sin(i)));
    const enc = encryptEmbedding(vec);
    expect(enc.length).toBeGreaterThan(128 * 4);
    const dec = decryptEmbedding(enc);
    expect(dec.length).toBe(128);
    expect(cosineSimilarity(vec, dec)).toBeCloseTo(1, 6);
  });
  test("ciphertext yang dimodifikasi ditolak (auth tag)", () => {
    const enc = encryptEmbedding([0.1, 0.2, 0.3, 0.4]);
    enc[enc.length - 1] ^= 0xff;
    expect(() => decryptEmbedding(enc)).toThrow();
  });
  test("cosine similarity", () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
  });
  test("JWT ditandatangani & deteksi manipulasi", () => {
    const token = signJwt({ sub: 1, role: "hrd" }, 60);
    const payload = verifyJwt(token);
    expect(payload?.sub).toBe(1);
    const [h, b, s] = token.split(".");
    const tampered = `${h}.${Buffer.from(JSON.stringify({ sub: 999, role: "superadmin", exp: 9999999999 })).toString("base64url")}.${s}`;
    expect(verifyJwt(tampered)).toBeNull();
  });
  test("TOTP verifikasi kode saat ini", () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const code = totp(secret);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotp(secret, code)).toBe(true);
    expect(verifyTotp(secret, "000000")).toBe(false);
  });
  test("HMAC signature perangkat stabil & peka perubahan", () => {
    const sig1 = signPayload("secret", '{"a":1}');
    const sig2 = signPayload("secret", '{"a":1}');
    const sig3 = signPayload("secret", '{"a":2}');
    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(sig3);
    expect(sha256("abc")).toHaveLength(64);
  });
});

describe("geofencing (FR-GEO)", () => {
  test("haversine Jakarta-Bandung ± 120 km", () => {
    const d = haversineMeters(-6.175392, 106.827153, -6.9175, 107.6191);
    expect(d).toBeGreaterThan(115_000);
    expect(d).toBeLessThan(125_000);
  });
  test("di dalam radius diterima", () => {
    const r = validateGeofence(empId, -6.1755, 106.8272, 10, new Date("2026-10-05T01:00:00Z"));
    expect(r.ok).toBe(true);
    expect(r.inside).toBe(true);
  });
  test("di luar radius strict ditolak dengan jarak", () => {
    const r = validateGeofence(empId, -6.2, 106.85, 10, new Date("2026-10-05T01:00:00Z"));
    expect(r.ok).toBe(false);
    expect(r.distance_m).toBeGreaterThan(100);
    expect(r.reason).toContain("luar area");
  });
  test("tanpa penugasan lokasi absensi ditolak (default deny)", () => {
    const r = validateGeofence(emp2Id, -6.1755, 106.8272, 10);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("Belum ada lokasi");
  });
  test("lokasi mana pun yang mencakup posisi diterima (bukan hanya yang terdekat)", () => {
    const near = insert("locations", { code: "T-NEAR", name: "Lokasi Dekat", lat: -6.1973, lng: 106.85, radius_m: 100, policy: "strict", timezone: TZ });
    const wide = insert("locations", { code: "T-WIDE", name: "Lokasi Luas", lat: -6.209, lng: 106.85, radius_m: 5000, policy: "strict", timezone: TZ });
    insert("employee_locations", { employee_id: emp2Id, location_id: near });
    insert("employee_locations", { employee_id: emp2Id, location_id: wide });
    // Posisi di luar radius lokasi TERDEKAT, tetapi masih di dalam lokasi lain yang diizinkan.
    const r = validateGeofence(emp2Id, -6.2, 106.85, 10);
    expect(r.ok).toBe(true);
    expect(r.inside).toBe(true);
    expect(r.location?.id).toBe(wide);
    run("DELETE FROM employee_locations WHERE employee_id = ?", emp2Id);
    run("DELETE FROM locations WHERE id IN (?, ?)", near, wide);
  });
  test("akurasi GPS buruk ditolak (FR-GEO-03)", () => {
    const r = validateGeofence(empId, -6.1755, 106.8272, 120);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("Akurasi");
  });
  test("deteksi lompatan lokasi tidak wajar", () => {
    insert("attendance_logs", {
      employee_id: emp2Id, type: "in", event_time: new Date(Date.now() - 60_000).toISOString(),
      server_time: new Date().toISOString(), work_date: "2026-10-05", status: "on_time",
      lat: -6.175392, lng: 106.827153, source: "online", idempotency_key: `speed-${Date.now()}`,
    });
    const sp = speedAnomaly(emp2Id, -6.9175, 107.6191, new Date());
    expect(sp.suspect).toBe(true);
  });
});

describe("status kehadiran & shift (FR-ATT-03/07/08)", () => {
  const date = "2026-10-05";
  test("shift efektif ditemukan", () => {
    const s = resolveShift(empId, date);
    expect(s.name).toBe("Test Pagi");
    expect(s.start_time).toBe("07:00");
  });
  test("check-in tepat waktu dalam toleransi", () => {
    const st = computeStatus({ employeeId: empId, type: "in", eventTime: zonedTimeToUtc(date, "07:08", TZ), tz: TZ });
    expect(st.status).toBe("on_time");
  });
  test("check-in terlambat menghitung menit", () => {
    const st = computeStatus({ employeeId: empId, type: "in", eventTime: zonedTimeToUtc(date, "07:25", TZ), tz: TZ });
    expect(st.status).toBe("late");
    expect(st.late_minutes).toBe(15);
  });
  test("check-out pulang cepat", () => {
    const st = computeStatus({ employeeId: empId, type: "out", eventTime: zonedTimeToUtc(date, "14:40", TZ), tz: TZ });
    expect(st.status).toBe("early_leave");
    expect(st.early_leave_minutes).toBe(20);
  });
  test("check-out lembur >= ambang 30 menit", () => {
    const st = computeStatus({ employeeId: empId, type: "out", eventTime: zonedTimeToUtc(date, "15:45", TZ), tz: TZ });
    expect(st.status).toBe("overtime");
    expect(st.overtime_minutes).toBe(45);
  });
  test("check-out normal (di bawah ambang lembur)", () => {
    const st = computeStatus({ employeeId: empId, type: "out", eventTime: zonedTimeToUtc(date, "15:15", TZ), tz: TZ });
    expect(st.status).toBe("on_time");
  });
  test("hari libur mengalahkan status (FR-DSH-13)", () => {
    insert("holidays", { date: "2026-10-06", name: "Libur Test" });
    const st = computeStatus({ employeeId: empId, type: "in", eventTime: zonedTimeToUtc("2026-10-06", "07:00", TZ), tz: TZ });
    expect(st.status).toBe("holiday");
  });
  test("izin disetujui memperbarui status (FR-LVE-03)", () => {
    const id = insert("leave_requests", {
      employee_id: emp2Id, type: "izin", start_date: "2026-10-07", end_date: "2026-10-07",
      reason: "keperluan keluarga", status: "approved", current_level: 2,
    });
    const st = computeStatus({ employeeId: emp2Id, type: "in", eventTime: zonedTimeToUtc("2026-10-07", "07:00", TZ), tz: TZ });
    expect(st.status).toBe("leave");
    run("DELETE FROM leave_requests WHERE id = ?", id);
  });
  test("deteksi jenis absen otomatis", () => {
    const at = new Date("2026-10-08T01:00:00Z");
    expect(determineType(emp2Id, at, TZ)).toBe("in");
    insert("attendance_logs", {
      employee_id: emp2Id, type: "in", event_time: "2026-10-08T00:05:00Z",
      server_time: "2026-10-08T00:05:00Z", work_date: "2026-10-08", status: "on_time", source: "online",
      idempotency_key: `det-${Date.now()}`,
    });
    expect(determineType(emp2Id, at, TZ)).toBe("out");
  });
  test("anti-duplikat absen ganda (FR-ATT-07)", () => {
    const base = new Date("2026-10-09T00:00:00Z");
    insert("attendance_logs", {
      employee_id: empId, type: "in", event_time: base.toISOString(), server_time: base.toISOString(),
      work_date: "2026-10-09", status: "on_time", source: "online", idempotency_key: `dup-${Date.now()}`,
    });
    expect(() => assertNoDuplicate(empId, "in", new Date(base.getTime() + 60_000))).toThrow();
    expect(() => assertNoDuplicate(empId, "in", new Date(base.getTime() + 5 * 60_000))).not.toThrow();
  });
  test("check-out tanpa check-in ditolak", () => {
    expect(() => assertNoDuplicate(emp2Id, "out", new Date("2026-10-10T09:00:00Z"))).toThrow();
  });
  test("satu absen masuk per hari kerja (cegah scan ganda)", () => {
    expect(alreadyLoggedOnDay(empId, "2026-10-09", "in")).toBe(true);
    expect(alreadyLoggedOnDay(empId, "2026-10-09", "out")).toBe(false);
    expect(alreadyLoggedOnDay(emp2Id, "2026-10-09", "in")).toBe(false);
  });
  test("wajah milik karyawan lain ditolak (verifikasi silang 1:N)", () => {
    // Wajah cocok ke karyawan lain, bukan ke akun yang login
    expect(classifyFaceMatch(0.42, 0.97, 0.85, 0.90)).toBe("other_employee");
    // Wajah sendiri lebih mirip daripada kandidat lain
    expect(classifyFaceMatch(0.96, 0.92, 0.85, 0.90)).toBe("verified");
    // Tanpa kandidat lain
    expect(classifyFaceMatch(0.96, null, 0.85, 0.90)).toBe("verified");
    // Zona abu-abu
    expect(classifyFaceMatch(0.87, 0.50, 0.85, 0.90)).toBe("gray_zone");
    // Tidak cocok sama sekali
    expect(classifyFaceMatch(0.30, 0.40, 0.85, 0.90)).toBe("mismatch");
  });
  test("saldo cuti tahunan (FR-LVE-04)", () => {
    const id = insert("leave_requests", {
      employee_id: emp2Id, type: "cuti", start_date: "2026-03-02", end_date: "2026-03-04",
      reason: "liburan", status: "approved", current_level: 2,
    });
    const bal = leaveBalance(emp2Id, 2026);
    expect(bal.used).toBe(3);
    expect(bal.remaining).toBe(Number(setting("leave_annual_quota")) - 3);
    run("DELETE FROM leave_requests WHERE id = ?", id);
  });
  test("rotasi shift bergantian: pola berulang & prioritas di atas penugasan biasa", () => {
    const shift2 = insert("shifts", { name: "Test Siang", start_time: "15:00", end_time: "23:00", tolerance_min: 10, break_min: 60, crosses_midnight: 0, timezone: TZ });
    // Penugasan shift biasa (harus kalah prioritas oleh rotasi)
    insert("shift_assignments", { employee_id: emp2Id, shift_id: shift2, effective_from: "2026-09-01", effective_to: null });
    const rotId = insert("shift_rotations", {
      name: "Rotasi Uji", pattern: JSON.stringify([{ shift_id: shiftId, days: 2 }, { shift_id: shift2, days: 2 }]),
    });
    insert("rotation_assignments", { employee_id: emp2Id, rotation_id: rotId, start_date: "2026-10-01", end_date: null });
    expect(resolveShift(emp2Id, "2026-10-01").id).toBe(shiftId);   // hari ke-1 -> shift 1
    expect(resolveShift(emp2Id, "2026-10-02").id).toBe(shiftId);   // hari ke-2 -> shift 1
    expect(resolveShift(emp2Id, "2026-10-03").id).toBe(shift2);    // hari ke-3 -> shift 2
    expect(resolveShift(emp2Id, "2026-10-05").id).toBe(shiftId);   // putaran berulang
    expect(resolveShift(emp2Id, "2026-09-30").id).toBe(shift2);    // sebelum rotasi -> penugasan biasa
    run("DELETE FROM rotation_assignments WHERE employee_id = ?", emp2Id);
    run("DELETE FROM shift_rotations WHERE id = ?", rotId);
    run("DELETE FROM shift_assignments WHERE employee_id = ?", emp2Id);
  });
});

describe("RBAC (FR-DSH-08)", () => {
  const mkUser = (role: any, employeeId: number | null) => ({ id: 1, email: "x@y.z", role, employeeId, name: "Test" });
  test("HRD melihat semua karyawan", () => {
    const scope = employeeScope(mkUser("hrd", null));
    expect(scope.sql).toBe("1=1");
  });
  test("karyawan hanya melihat dirinya", () => {
    const scope = employeeScope(mkUser("employee", empId));
    expect(scope.sql).toContain("= ?");
    expect(scope.params).toEqual([empId]);
  });
  test("manager melihat departemennya", () => {
    const scope = employeeScope(mkUser("manager", managerEmpId));
    expect(scope.sql).toContain("department_id IN");
  });
  test("canViewEmployee sesuai scope", () => {
    expect(canViewEmployee(mkUser("hrd", null), emp2Id)).toBe(true);
    expect(canViewEmployee(mkUser("employee", empId), emp2Id)).toBe(false);
    expect(canViewEmployee(mkUser("manager", managerEmpId), empId)).toBe(true);
    expect(canViewEmployee(mkUser("employee", empId), empId)).toBe(true);
  });
});

describe("export laporan (FR-DSH-07)", () => {
  test("ZIP valid dengan CRC32 & entri tersimpan", () => {
    const zip = createZip([{ name: "hello.txt", data: new TextEncoder().encode("Halo FaceAttend") }]);
    expect(zip[0]).toBe(0x50);
    expect(zip[1]).toBe(0x4b);
    const text = new TextDecoder().decode(zip);
    expect(text).toContain("hello.txt");
    expect(text).toContain("Halo FaceAttend");
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  test("XLSX terbentuk (ZIP + worksheet XML)", () => {
    const xlsx = createXlsx([{
      name: "Rekap", columns: [{ header: "Nama", key: "name" }, { header: "Hadir", key: "present" }],
      rows: [{ name: "Rina", present: 20 }],
    }]);
    const text = new TextDecoder().decode(xlsx);
    expect(text).toContain("xl/worksheets/sheet1.xml");
    expect(text).toContain("Rina");
    expect(text).toContain("inlineStr");
  });
  test("PDF valid dengan judul & tabel", () => {
    const pdf = createPdf({
      title: "Rekap Harian", subtitle: "2026-10-05",
      columns: [{ header: "Nama", key: "name", width: 100 }],
      rows: [{ name: "Rina Anggraini" }],
    });
    const text = new TextDecoder("latin1").decode(pdf);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("%%EOF");
    expect(text).toContain("Rekap Harian");
    expect(text).toContain("Rina Anggraini");
    expect(text).toContain("startxref");
  });
});

describe("lockout login & tantangan liveness", () => {
  test("akun terkunci setelah batas gagal, lalu pulih setelah dibersihkan", () => {
    const userId = insert("users", { email: "lock@test.local", password_hash: "x", role: "employee", is_active: 1 });
    expect(loginGuard.checkLoginLock({ id: userId }).locked).toBe(false);
    for (let i = 0; i < 4; i++) {
      expect(loginGuard.registerLoginFailure(userId).locked).toBe(false);
    }
    const fifth = loginGuard.registerLoginFailure(userId);
    expect(fifth.locked).toBe(true);
    expect(fifth.retryAfterSec).toBeGreaterThan(0);
    const locked = loginGuard.checkLoginLock(get<any>("SELECT * FROM users WHERE id = ?", userId));
    expect(locked.locked).toBe(true);
    loginGuard.clearLoginFailures(userId);
    expect(loginGuard.checkLoginLock(get<any>("SELECT * FROM users WHERE id = ?", userId)).locked).toBe(false);
  });

  test("tantangan liveness sekali pakai, milik akun, dan kedaluwarsa", () => {
    const userId = insert("users", { email: "live@test.local", password_hash: "x", role: "employee", is_active: 1 });
    const c = livenessMod.createLivenessChallenge({ userId });
    const first = livenessMod.consumeLivenessChallenge(c.token, { userId });
    expect(first.ok).toBe(true);
    if (first.ok) expect(["smile", "blink", "mouth_open"]).toContain(first.action);
    expect(livenessMod.consumeLivenessChallenge(c.token, { userId }).ok).toBe(false);

    const other = livenessMod.createLivenessChallenge({ userId });
    expect(livenessMod.consumeLivenessChallenge(other.token, { userId: userId + 999 }).ok).toBe(false);

    const expired = livenessMod.createLivenessChallenge({ userId });
    run("UPDATE liveness_challenges SET expires_at = ? WHERE id = ?", new Date(Date.now() - 1000).toISOString(), expired.id);
    expect(livenessMod.consumeLivenessChallenge(expired.token, { userId }).ok).toBe(false);
  });
});

describe("surat digital bertoken", () => {
  test("permit memiliki token verifikasi acak dan dapat dicari", () => {
    const leaveId = insert("leave_requests", {
      employee_id: empId, type: "izin", start_date: "2026-11-02", end_date: "2026-11-02",
      reason: "Uji token surat", status: "approved",
    });
    const permit = permitsLib.issuePermitForLeave(get<any>("SELECT * FROM leave_requests WHERE id = ?", leaveId), null);
    expect(permit.qr_token).toBeTruthy();
    expect(String(permit.qr_token).length).toBeGreaterThan(10);
    const found = get<any>("SELECT * FROM permits WHERE qr_token = ?", permit.qr_token);
    expect(found?.code).toBe(permit.code);
    expect(get("SELECT id FROM permits WHERE qr_token = ?", "token-palsu")).toBeFalsy();
  });
});

describe("keamanan berkas upload", () => {  test("URL bertanda tangan valid, kedaluwarsa, dan tidak bisa dipindah berkas", () => {
    const url = filesMod.fileUrl("profiles/5.jpg", 3600);
    expect(url).toBeTruthy();
    const parsed = new URL(url!, "http://localhost");
    expect(parsed.pathname).toBe("/uploads/profiles/5.jpg");
    const exp = parsed.searchParams.get("e");
    const sig = parsed.searchParams.get("s");
    expect(filesMod.verifyFileUrl(parsed.pathname, exp, sig)).toBe(true);
    expect(filesMod.verifyFileUrl(parsed.pathname, "1000", sig)).toBe(false);
    expect(filesMod.verifyFileUrl("/uploads/profiles/other.jpg", exp, sig)).toBe(false);
    expect(filesMod.verifyFileUrl(parsed.pathname, exp, "palsu")).toBe(false);
  });
  test("ref kosong tidak menghasilkan URL", () => {
    expect(filesMod.fileUrl(null)).toBeNull();
    expect(filesMod.fileUrl("")).toBeNull();
  });
});

describe("kunci periode payroll", () => {
  test("bulan terkunci memblokir tanggal di dalamnya dan bisa dibuka", () => {
    const userId = insert("users", { email: "payroll@test.local", password_hash: "x", role: "hrd", is_active: 1 });
    expect(payrollLib.isPayrollLocked("2026-11-15")).toBe(false);
    payrollLib.lockPayroll("2026-11", userId, "Tutup buku November");
    expect(payrollLib.isPayrollLocked("2026-11-01")).toBe(true);
    expect(payrollLib.isPayrollLocked("2026-11-30")).toBe(true);
    expect(payrollLib.isPayrollLocked("2026-12-01")).toBe(false);
    expect(payrollLib.payrollLockState("2026-11").locked).toBe(true);
    payrollLib.unlockPayroll("2026-11", userId, "Revisi gaji");
    expect(payrollLib.isPayrollLocked("2026-11-15")).toBe(false);
    expect(payrollLib.payrollLockState("2026-11").locked).toBe(false);
  });
});

describe("pemisahan tugas HRD (anti-kecurangan)", () => {
  const mkUser = (role: any, employeeId: number | null) => ({ id: 1, email: `${role}@test`, role, employeeId, name: role });
  const auditCount = () => get<{ n: number }>("SELECT COUNT(*) n FROM audit_logs WHERE action = 'sod.self_action_denied'")?.n ?? 0;

  test("deteksi aksi atas diri sendiri", () => {
    expect(sod.isSelfAction(mkUser("hrd", empId), empId)).toBe(true);
    expect(sod.isSelfAction(mkUser("hrd", empId), emp2Id)).toBe(false);
    expect(sod.isSelfAction(mkUser("hrd", null), empId)).toBe(false);
  });

  test("HRD ditolak saat menyetujui pengajuan sendiri", () => {
    const before = auditCount();
    expect(() => sod.guardSelfAction(mkUser("hrd", empId), empId, "menyetujui pengajuan")).toThrow(/Pemisahan tugas/);
    expect(auditCount()).toBe(before + 1);
  });

  test("HRD tetap boleh bertindak untuk karyawan lain", () => {
    expect(() => sod.guardSelfAction(mkUser("hrd", empId), emp2Id, "override absensi")).not.toThrow();
  });

  test("Super Admin dikecualikan agar sistem tidak terkunci", () => {
    expect(() => sod.guardSelfAction(mkUser("superadmin", empId), empId, "override absensi")).not.toThrow();
  });

  test("atasan/manager tidak boleh mengajukan atas nama orang lain", () => {
    const user = mkUser("manager", managerEmpId);
    expect(sod.canActForEmployee(user, empId)).toBe(false);
    expect(sod.canActForEmployee(mkUser("hrd", empId), emp2Id)).toBe(true);
    expect(sod.canActForEmployee(mkUser("hrd", empId), empId)).toBe(true);
  });
});

describe("fitur khusus Super Admin", () => {
  const superOnly = ["anomalies", "audit", "devices", "enrollment", "enrollment_review"];
  const mk = (role: any) => ({ id: 1, email: `${role}@test`, role, employeeId: null, name: role });

  test("HRD & atasan tidak memiliki fitur investigasi", () => {
    const matrix = getPermissionMatrix();
    for (const key of superOnly) {
      expect(matrix.hrd).not.toContain(key);
      expect(matrix.manager).not.toContain(key);
      expect(matrix.superadmin).toContain(key);
      expect(hasPermission(mk("hrd"), key)).toBe(false);
      expect(hasPermission(mk("manager"), key)).toBe(false);
      expect(hasPermission(mk("superadmin"), key)).toBe(true);
    }
  });

  test("matriks izin tidak dapat memberikan fitur investigasi ke HRD", () => {
    const prev = setting("role_permissions");
    try {
      const allKeys = PERMISSIONS.map((p) => p.key);
      setSetting("role_permissions", JSON.stringify({ hrd: allKeys, manager: allKeys }));
      const matrix = getPermissionMatrix();
      for (const key of superOnly) {
        expect(matrix.hrd).not.toContain(key);
        expect(matrix.manager).not.toContain(key);
      }
    } finally {
      setSetting("role_permissions", prev);
    }
  });

  test("self-enrollment tetap tersedia untuk semua peran", () => {
    const matrix = getPermissionMatrix();
    for (const role of ["employee", "manager", "hrd", "superadmin"] as const) {
      expect(matrix[role]).toContain("enrollment_self");
    }
    expect(matrix.hrd).not.toContain("enrollment");
    expect(matrix.superadmin).toContain("enrollment");
  });

  test("security dapat absen & mengajukan izin seperti karyawan", () => {
    const matrix = getPermissionMatrix();
    for (const key of ["attend", "my_history", "my_leave", "gate", "leaves_approval"]) {
      expect(matrix.security).toContain(key);
    }
    expect(hasPermission({ id: 9, email: "sec@test", role: "security", employeeId: emp2Id, name: "Security" }, "attend")).toBe(true);
  });
});
