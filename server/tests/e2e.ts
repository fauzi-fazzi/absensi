/**
 * E2E komprehensif: menjalankan server terisolasi (database sementara) lalu
 * menguji alur keamanan, absensi, persetujuan, surat, payroll, laporan, dan akun.
 *
 * Jalankan: bun run e2e
 * Output JSON (opsional): set E2E_RESULT=/path/result.json
 */
import { rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../..");
const DIR = join(tmpdir(), `faceattend-e2e-${Date.now()}`);
const PORT = Number(process.env.E2E_PORT || 8798);
const API = `http://localhost:${PORT}`;
const RESULT_FILE = process.env.E2E_RESULT || "";
mkdirSync(DIR, { recursive: true });

type CaseResult = { name: string; status: "PASS" | "FAIL" | "SKIP"; detail?: string; durationMs: number };
const results: CaseResult[] = [];
let failed = 0;

function assert(condition: any, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(name: string, fn: () => Promise<void>) {
  const start = Date.now();
  try {
    await fn();
    results.push({ name, status: "PASS", durationMs: Date.now() - start });
    console.log(`PASS  ${name}`);
  } catch (e: any) {
    failed++;
    const detail = String(e?.message ?? e);
    results.push({ name, status: "FAIL", detail, durationMs: Date.now() - start });
    console.log(`FAIL  ${name} — ${detail}`);
  }
}
function skip(name: string, reason: string) {
  results.push({ name, status: "SKIP", detail: reason, durationMs: 0 });
  console.log(`SKIP  ${name} — ${reason}`);
}

async function login(email: string, password = "demo1234") {
  const r = await fetch(`${API}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
}
async function req(token: string | null, path: string, method = "GET", body?: any) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => ({})) as any };
}
async function waitHealth() {
  for (let i = 0; i < 160; i++) {
    try {
      const r = await fetch(`${API}/api/health`);
      if (r.ok) return true;
    } catch { /* belum siap */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const child = Bun.spawn([process.execPath, "server/src/index.ts"], {
  cwd: ROOT,
  env: {
    ...process.env,
    DATA_DIR: DIR,
    DB_PATH: join(DIR, "e2e.db"),
    PORT: String(PORT),
    NODE_ENV: "development",
    DISABLE_RATE_LIMIT: "1",
  },
  stdout: "ignore",
  stderr: "inherit",
});

try {
  await test("Server siap & health 200", async () => {
    assert(await waitHealth(), "server tidak siap dalam 40 detik");
    const h = await req(null, "/api/health");
    assert(h.status === 200 && h.body.database === "ok", `health ${h.status} ${JSON.stringify(h.body)}`);
  });

  // Modul DB & kripto dengan DATA_DIR yang sama.
  process.env.DATA_DIR = DIR;
  process.env.DB_PATH = join(DIR, "e2e.db");
  const db = await import("../src/db/index.ts");
  const { decryptEmbedding } = await import("../src/lib/crypto.ts");
  const { fileUrl } = await import("../src/lib/files.ts");

  await test("Header keamanan aktif & CORS tidak wildcard", async () => {
    const r = await fetch(`${API}/api/health`, { headers: { origin: "https://evil.example" } });
    assert(r.headers.get("x-content-type-options") === "nosniff", "nosniff hilang");
    assert(r.headers.get("x-frame-options") === "DENY", "frame-options hilang");
    assert(!!r.headers.get("content-security-policy"), "CSP hilang");
    assert(!r.headers.get("access-control-allow-origin"), "CORS wildcard masih aktif");
  });

  await test("Upload tanpa tanda tangan ditolak", async () => {
    const r = await fetch(`${API}/uploads/profiles/tidak-ada.jpg`);
    assert(r.status === 403, `status ${r.status}`);
  });

  await test("Upload bertanda tangan valid & kedaluwarsa ditolak", async () => {
    const signed = fileUrl("profiles/tidak-ada.jpg", 60)!;
    assert((await fetch(`${API}${signed}`)).status === 404, "signature valid harus sampai 404 (file tidak ada)");
    const u = new URL(signed, API);
    u.searchParams.set("e", "1000");
    assert((await fetch(u.toString())).status === 403, "URL kedaluwarsa harus 403");
  });

  const superadmin = await login("superadmin@demo.local");
  const hrd = await login("sari@demo.local");
  const manager = await login("maya@demo.local");
  const security = await login("security@demo.local");
  const rina = await login("rina@demo.local");
  const fajar = await login("fajar@demo.local");

  await test("Login semua peran utama", async () => {
    for (const [name, r] of Object.entries({ superadmin, hrd, manager, security, rina, fajar })) {
      assert(r.status === 200 && r.body.access_token, `${name}: ${r.status}`);
    }
  });

  await test("Refresh token berputar & token lama ditolak", async () => {
    const refreshed = await fetch(`${API}/api/auth/refresh`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: hrd.body.refresh_token }),
    });
    assert(refreshed.status === 200, `refresh pertama ${refreshed.status}`);
    const again = await fetch(`${API}/api/auth/refresh`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: hrd.body.refresh_token }),
    });
    assert(again.status === 401, `refresh ulang harus 401, dapat ${again.status}`);
  });

  await test("RBAC: karyawan tidak bisa audit & matriks izin", async () => {
    assert((await req(rina.body.access_token, "/api/audit?limit=1")).status === 403, "audit");
    assert((await req(rina.body.access_token, "/api/admin/permissions")).status === 403, "permissions");
    assert((await req(hrd.body.access_token, "/api/admin/permissions")).status === 403, "HRD permissions");
    const matrix = await req(superadmin.body.access_token, "/api/admin/permissions");
    assert(matrix.status === 200, `superadmin permissions ${matrix.status}`);
  });

  await test("Reset presensi mengikuti mode uji", async () => {
    const enabled = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'allow_attendance_reset'")?.value === "1";
    const r = await req(rina.body.access_token, "/api/attendance/reset-own", "POST", {});
    if (enabled) {
      assert(r.status === 200, `${r.status} ${r.body.code}`);
    } else {
      assert(r.status === 403 && r.body.code === "reset_disabled", `${r.status} ${r.body.code}`);
    }
  });

  const rinaId = db.get<{ id: number }>("SELECT id FROM employees WHERE nip = '2021001'")!.id;
  const fajarId = db.get<{ id: number }>("SELECT id FROM employees WHERE nip = '2021002'")!.id;
  const ownEmbedding = decryptEmbedding(db.get<any>("SELECT embedding_encrypted e FROM face_templates WHERE employee_id = ? AND is_active = 1 LIMIT 1", rinaId).e);
  const other = db.get<any>("SELECT embedding_encrypted FROM face_templates WHERE is_active = 1 AND employee_id != ? LIMIT 1", rinaId);
  const otherEmbedding = decryptEmbedding(other.embedding_encrypted);
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";
  const baseScan = {
    mode: "mobile", type: "in", liveness_score: 0.92, liveness_mode: "passive+active",
    liveness_duration_ms: 1400, liveness_frames: 8, lat: -7.050465, lng: 109.109177,
    gps_accuracy: 10, event_time: new Date().toISOString(), evidence: png,
  };

  await test("Geofence menolak lokasi tidak valid", async () => {
    const r = await req(rina.body.access_token, "/api/attendance/scan", "POST", {
      ...baseScan, embedding: ownEmbedding, lat: 0, lng: 0,
      idempotency_key: crypto.randomUUID(), nonce: crypto.randomUUID(),
    });
    assert(r.status === 422 && r.body.code === "outside_geofence", `${r.status} ${r.body.code}`);
  });

  await test("Scan wajib tantangan liveness dari server", async () => {
    const r = await req(rina.body.access_token, "/api/attendance/scan", "POST", {
      ...baseScan, embedding: ownEmbedding, liveness_challenges: ["smile"],
      idempotency_key: crypto.randomUUID(), nonce: crypto.randomUUID(),
    });
    assert(r.status === 422 && r.body.code === "liveness_challenge_required", `${r.status} ${r.body.code}`);
  });

  await test("Scan wajib bukti frame wajah", async () => {
    db.run("DELETE FROM attendance_logs WHERE employee_id = ? AND work_date = ?", rinaId, new Date().toISOString().slice(0, 10));
    const ch = await req(rina.body.access_token, "/api/liveness/start", "POST", {});
    const r = await req(rina.body.access_token, "/api/attendance/scan", "POST", {
      ...baseScan, evidence: undefined, embedding: ownEmbedding,
      liveness_challenges: [ch.body.action], liveness_token: ch.body.token,
      idempotency_key: crypto.randomUUID(), nonce: crypto.randomUUID(),
    });
    assert(r.status === 422 && r.body.code === "liveness_evidence_required", `${r.status} ${r.body.code}`);
  });

  await test("Wajah karyawan lain ditolak (1:N silang)", async () => {
    const ch = await req(rina.body.access_token, "/api/liveness/start", "POST", {});
    const r = await req(rina.body.access_token, "/api/attendance/scan", "POST", {
      ...baseScan, embedding: otherEmbedding, liveness_challenges: [ch.body.action], liveness_token: ch.body.token,
      idempotency_key: crypto.randomUUID(), nonce: crypto.randomUUID(),
    });
    assert(r.status === 422 && r.body.code === "face_mismatch_other", `${r.status} ${r.body.code}`);
  });

  let ownChallenge: any = null;
  await test("Scan wajah sendiri diterima + bukti tersimpan", async () => {
    db.run("DELETE FROM attendance_logs WHERE employee_id = ? AND work_date = ?", rinaId, new Date().toISOString().slice(0, 10));
    const ch = await req(rina.body.access_token, "/api/liveness/start", "POST", {});
    ownChallenge = ch.body;
    const r = await req(rina.body.access_token, "/api/attendance/scan", "POST", {
      ...baseScan, embedding: ownEmbedding, liveness_challenges: [ch.body.action], liveness_token: ch.body.token,
      idempotency_key: crypto.randomUUID(), nonce: crypto.randomUUID(),
    });
    assert(r.status === 200, `${r.status} ${r.body.code}`);
    assert(!!r.body.evidence_url, "evidence_url tidak ada");
    const ev = await fetch(`${API}${r.body.evidence_url}`);
    assert(ev.status === 200, `bukti ${ev.status}`);
  });

  await test("Token liveness sekali pakai (replay ditolak)", async () => {
    const r = await req(rina.body.access_token, "/api/attendance/scan", "POST", {
      ...baseScan, type: "out", embedding: ownEmbedding,
      liveness_challenges: [ownChallenge.action], liveness_token: ownChallenge.token,
      idempotency_key: crypto.randomUUID(), nonce: crypto.randomUUID(),
    });
    assert(r.status === 422 && r.body.code === "liveness_challenge_used", `${r.status} ${r.body.code}`);
  });

  await test("Absen masuk ganda ditolak", async () => {
    const ch = await req(rina.body.access_token, "/api/liveness/start", "POST", {});
    const r = await req(rina.body.access_token, "/api/attendance/scan", "POST", {
      ...baseScan, embedding: ownEmbedding, liveness_challenges: [ch.body.action], liveness_token: ch.body.token,
      idempotency_key: crypto.randomUUID(), nonce: crypto.randomUUID(),
    });
    assert([409].includes(r.status), `${r.status} ${r.body.code}`);
  });

  let permit: any = null;
  await test("Alur izin 3 tahap & token surat", async () => {
    const created = await req(rina.body.access_token, "/api/leaves", "POST", {
      type: "izin", start_date: "2026-12-30", end_date: "2026-12-30", reason: "Uji E2E surat izin",
    });
    assert(created.status === 201, `create ${created.status}`);
    const id = created.body.id;
    assert((await req(manager.body.access_token, `/api/leaves/${id}/decide`, "POST", { action: "approve" })).status === 200, "approve manager");
    assert((await req(security.body.access_token, `/api/leaves/${id}/decide`, "POST", { action: "approve" })).status === 200, "approve security");
    assert((await req(hrd.body.access_token, `/api/leaves/${id}/decide`, "POST", { action: "approve" })).status === 200, "approve hrd");
    const detail = await req(rina.body.access_token, `/api/leaves/${id}`);
    permit = detail.body.item;
    assert(permit?.permit_code && permit?.permit_token, "surat tidak terbit");
    assert((await req(null, `/api/permits/verify/${encodeURIComponent(permit.permit_token)}`)).status === 200, "verifikasi token");
    assert((await req(null, `/api/permits/${encodeURIComponent(permit.permit_code)}`)).status === 401, "kode publik harus 401");
    assert((await req(rina.body.access_token, `/api/permits/${encodeURIComponent(permit.permit_code)}`)).status === 200, "kode login");
  });

  await test("Surat PDF ber-QR dapat diunduh & akses ditolak", async () => {
    const res = await fetch(`${API}/api/permits/${encodeURIComponent(permit.permit_code)}/letter.pdf`, {
      headers: { authorization: `Bearer ${rina.body.access_token}` },
    });
    const buf = new Uint8Array(await res.arrayBuffer());
    const text = new TextDecoder("latin1").decode(buf);
    assert(res.status === 200, `status ${res.status}`);
    assert(text.startsWith("%PDF-1.4"), "bukan PDF");
    assert(text.includes(permit.permit_code), "nomor surat tidak ada");
    assert(text.includes("/Subtype /Image"), "QR image tidak ada");
    const forbidden = await fetch(`${API}/api/permits/${encodeURIComponent(permit.permit_code)}/letter.pdf`, {
      headers: { authorization: `Bearer ${fajar.body.access_token}` },
    });
    assert(forbidden.status === 403, `akses karyawan lain ${forbidden.status}`);
  });

  await test("HRD tidak bisa menyetujui pengajuannya sendiri", async () => {
    const created = await req(hrd.body.access_token, "/api/leaves", "POST", {
      type: "izin", start_date: "2026-12-31", end_date: "2026-12-31", reason: "Uji self approval E2E",
    });
    assert(created.status === 201, `create ${created.status}`);
    const decide = await req(hrd.body.access_token, `/api/leaves/${created.body.id}/decide`, "POST", { action: "approve" });
    assert(decide.status === 403 && decide.body.code === "sod_self_action", `${decide.status} ${decide.body.code}`);
  });

  await test("Gate menampilkan Tidak Berangkat", async () => {
    const gid = db.insert("leave_requests", {
      employee_id: rinaId, type: "tidak_berangkat", start_date: "2026-12-10", end_date: "2026-12-10",
      reason: "Uji gate E2E", status: "approved", current_level: 3,
    });
    const gate = await req(security.body.access_token, "/api/gate/today?date=2026-12-10");
    const found = (gate.body.leaves ?? []).some((x: any) => x.type === "tidak_berangkat" && x.type_label === "Tidak Berangkat");
    db.run("DELETE FROM leave_requests WHERE id = ?", gid);
    assert(gate.status === 200 && found, "tidak berangkat tidak tampil di gate");
  });

  await test("Kunci payroll memblokir override & persetujuan", async () => {
    const lock = await req(hrd.body.access_token, "/api/payroll/locks", "POST", { month: "2026-12", reason: "Uji E2E kunci payroll" });
    assert(lock.status === 201, `lock ${lock.status}`);
    const override = await req(hrd.body.access_token, "/api/attendance/override", "POST", {
      employee_id: rinaId, type: "in", event_time: "2026-12-10T08:00:00+07:00", reason: "Uji blokir payroll E2E",
    });
    assert(override.status === 409 && override.body.code === "payroll_locked", `${override.status} ${override.body.code}`);
    const leaveId = db.insert("leave_requests", {
      employee_id: rinaId, type: "izin", start_date: "2026-12-29", end_date: "2026-12-29",
      reason: "Uji kunci payroll", status: "pending_hrd", current_level: 3,
    });
    const decide = await req(superadmin.body.access_token, `/api/leaves/${leaveId}/decide`, "POST", { action: "approve" });
    db.run("DELETE FROM leave_requests WHERE id = ?", leaveId);
    assert(decide.status === 409 && decide.body.code === "payroll_locked", `leave ${decide.status}`);
  });

  await test("Hanya Super Admin yang bisa membuka kunci payroll", async () => {
    assert((await req(hrd.body.access_token, "/api/payroll/locks/2026-12/unlock", "POST", { reason: "HRD coba" })).status === 403, "HRD unlock");
    const sa = await req(superadmin.body.access_token, "/api/payroll/locks/2026-12/unlock", "POST", { reason: "E2E selesai" });
    assert(sa.status === 200 && sa.body.locked === false, `SA unlock ${sa.status}`);
  });

  await test("Laporan payroll, CSV rentang, PDF, XLSX", async () => {
    const payroll = await req(superadmin.body.access_token, "/api/reports/payroll?from=2026-09-01&to=2026-12-10&limit=100");
    assert(payroll.status === 200 && payroll.body.total > 0, `payroll ${payroll.status}`);
    const csv = await fetch(`${API}/api/reports/daily/export?format=csv&from=2026-12-08&to=2026-12-10`, {
      headers: { authorization: `Bearer ${superadmin.body.access_token}` },
    });
    const csvText = await csv.text();
    assert(csv.status === 200 && csvText.includes("Tanggal"), "CSV tanpa kolom Tanggal");
    const pdf = await fetch(`${API}/api/reports/daily/export?format=pdf&from=2026-12-08&to=2026-12-08`, {
      headers: { authorization: `Bearer ${superadmin.body.access_token}` },
    });
    const pdfBytes = new Uint8Array(await pdf.arrayBuffer());
    assert(pdf.status === 200 && new TextDecoder("latin1").decode(pdfBytes).startsWith("%PDF-1.4"), "PDF laporan gagal");
    const xlsx = await fetch(`${API}/api/reports/payroll/export?format=xlsx&from=2026-12-01&to=2026-12-10`, {
      headers: { authorization: `Bearer ${superadmin.body.access_token}` },
    });
    const xlsxBytes = new Uint8Array(await xlsx.arrayBuffer());
    assert(xlsx.status === 200 && xlsxBytes[0] === 0x50 && xlsxBytes[1] === 0x4b, "XLSX gagal");
  });

  await test("Divisi baru otomatis memberi lokasi absensi", async () => {
    const loc = db.get<{ id: number }>("SELECT id FROM locations WHERE code = 'TLG'") ?? db.get<{ id: number }>("SELECT id FROM locations LIMIT 1");
    const dept = await req(hrd.body.access_token, "/api/departments", "POST", { code: "E2E", name: "Divisi E2E", default_location_id: loc!.id });
    assert(dept.status === 201, `departemen ${dept.status}`);
    const emp = await req(hrd.body.access_token, "/api/employees", "POST", { nip: "E2E-001", name: "Karyawan E2E", department_id: dept.body.id });
    assert(emp.status === 201, `karyawan ${emp.status}`);
    const locations = db.get<{ n: number }>("SELECT COUNT(*) n FROM employee_locations WHERE employee_id = ?", emp.body.id)!.n;
    assert(locations === 1, `lokasi otomatis ${locations}`);
  });

  await test("Ubah email akun tersinkron & duplikat ditolak", async () => {
    const user = db.get<{ id: number }>("SELECT id FROM users WHERE email = 'rina@demo.local'")!;
    const emp = db.get<{ id: number }>("SELECT id FROM employees WHERE nip = '2021001'")!;
    const temp = "rina.e2e@demo.local";
    assert((await req(superadmin.body.access_token, `/api/admin/users/${user.id}`, "PATCH", { email: "sari@demo.local" })).status === 409, "duplikat");
    assert((await req(superadmin.body.access_token, `/api/admin/users/${user.id}`, "PATCH", { email: temp })).status === 200, "ubah email");
    assert(db.get<{ email: string }>("SELECT email FROM users WHERE id = ?", user.id)!.email === temp, "users email");
    assert(db.get<{ email: string }>("SELECT email FROM employees WHERE id = ?", emp.id)!.email === temp, "employee email");
    assert((await login(temp)).status === 200, "login email baru");
    assert((await login("rina@demo.local")).status === 401, "email lama masih bisa login");
    assert((await req(superadmin.body.access_token, `/api/admin/users/${user.id}`, "PATCH", { email: "rina@demo.local" })).status === 200, "restore");
    assert((await login("rina@demo.local")).status === 200, "login email asli");
  });

  await test("Super Admin tidak bisa mengubah peran sendiri", async () => {
    const me = db.get<{ id: number }>("SELECT id FROM users WHERE email = 'superadmin@demo.local'")!;
    const r = await req(superadmin.body.access_token, `/api/admin/users/${me.id}`, "PATCH", { role: "employee" });
    assert(r.status === 422 && r.body.code === "self_change", `${r.status} ${r.body.code}`);
  });

  await test("Lockout akun setelah gagal login berulang", async () => {
    const email = "lock.e2e@demo.local";
    db.insert("users", { email, password_hash: await Bun.password.hash("LockE2E123!"), role: "employee", is_active: 1 });
    let last: any = null;
    for (let i = 0; i < 5; i++) last = await login(email, "salah");
    assert(last.status === 429 && last.body.code === "account_locked", `percobaan ke-5 ${last.status}`);
    const correct = await login(email, "LockE2E123!");
    assert(correct.status === 429 && correct.body.code === "account_locked", `password benar saat lock ${correct.status}`);
  });

  skip("Kiosk offline & HMAC", "alur registrasi perangkat + signing secret diuji manual / unit");
  skip("Backup job & restore", "job 24 jam tidak dijalankan dalam E2E singkat");
} catch (e: any) {
  console.error("E2E fatal:", e);
  failed++;
  results.push({ name: "E2E fatal", status: "FAIL", detail: String(e?.message ?? e), durationMs: 0 });
} finally {
  child.kill();
  await new Promise((r) => setTimeout(r, 600));
  try { rmSync(DIR, { recursive: true, force: true }); } catch { /* file masih terkunci */ }
}

const summary = {
  suite: "FaceAttend E2E",
  generated_at: new Date().toISOString(),
  total: results.length,
  pass: results.filter((r) => r.status === "PASS").length,
  fail: results.filter((r) => r.status === "FAIL").length,
  skip: results.filter((r) => r.status === "SKIP").length,
  results,
};
if (RESULT_FILE) {
  try {
    mkdirSync(join(RESULT_FILE, ".."), { recursive: true });
    await Bun.write(RESULT_FILE, JSON.stringify(summary, null, 2));
  } catch (e) { console.error("Gagal menulis hasil E2E:", e); }
}

console.log(`\nE2E: ${summary.pass} PASS, ${summary.fail} FAIL, ${summary.skip} SKIP`);
if (failed) process.exit(1);
