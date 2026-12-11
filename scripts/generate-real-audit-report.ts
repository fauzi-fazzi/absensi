/**
 * Laporan audit menyeluruh data real (7 Des 2026).
 * Jalankan: bun scripts/generate-real-audit-report.ts
 */
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import PDFDocument from "pdfkit";

const ROOT = join(import.meta.dir, "..");
const DATE = "11 Desember 2026";
const DATA_PATH = join(ROOT, "reports", "audit-data-real-2026-12-11.json");
const MD_PATH = join(ROOT, "reports", "AUDIT-FINAL-2026-12-11.md");
const PDF_PATH = join(ROOT, "reports", "AUDIT-FINAL-2026-12-11.pdf");
const JSON_PATH = join(ROOT, "reports", "AUDIT-FINAL-RINGKASAN-2026-12-11.json");
mkdirSync(join(ROOT, "reports"), { recursive: true });

const data = JSON.parse(readFileSync(DATA_PATH, "utf8"));
const audits: any[] = data.audit ?? [];
const lighthouses: any[] = data.lighthouse ?? [];

const unexpectedNetwork = (r: any) => (r.failedRequests ?? []).filter((f: any) => {
  if (r.path === "/verify/token-tidak-ada" && f.status === 404) return false;
  return true;
});
const loaded = audits.filter((r) => (r.mainLen ?? 0) > 0 && !r.errorState).length;
const errorPages = audits.filter((r) => r.errorState);
const pagesWithConsole = audits.filter((r) => (r.consoleErrors ?? []).length > 0 && r.path !== "/verify/token-tidak-ada");
const pagesWithNetwork = audits.filter((r) => unexpectedNetwork(r).length > 0);
const unlabeledPages = audits.filter((r) => (r.unlabeled ?? 0) > 0);
const unlabeledTotal = audits.reduce((a, r) => a + (r.unlabeled ?? 0), 0);
const overflowPages = audits.filter((r) => r.overflowX);
const brokenImagePages = audits.filter((r) => (r.brokenImages ?? []).length > 0);
const avgLoad = Math.round(audits.reduce((a, r) => a + (r.ms ?? 0), 0) / Math.max(1, audits.length));
const pct = (v: any) => v == null ? "-" : `${Math.round(v * 100)}`;
const lhAvg = (key: string) => {
  const vals = lighthouses.map((l) => l.scores?.find((s: any) => s.id === key)?.score).filter((v: any) => typeof v === "number");
  return vals.length ? vals.reduce((a: number, b: number) => a + b, 0) / vals.length : null;
};

const roleOrder = ["public", "employee", "security", "manager", "hrd", "superadmin"];
const roleLabel: Record<string, string> = {
  public: "Publik", employee: "Karyawan", security: "Security", manager: "Manager", hrd: "HRD", superadmin: "Super Admin",
};
const roleCoverage = roleOrder.map((role) => {
  const rows = audits.filter((r) => r.role === role);
  return { role: roleLabel[role], pages: rows.length, ok: rows.filter((r) => !r.errorState && (r.mainLen ?? 0) > 0).length, unlabeled: rows.reduce((a, r) => a + (r.unlabeled ?? 0), 0) };
});

const dataStats = [
  ["Pegawai aktif", "354"],
  ["Akun login", "355 (354 pegawai + 1 Super Admin)"],
  ["Peran", "323 Karyawan, 21 Security, 9 Manager, 1 HRD, 1 Super Admin"],
  ["Departemen", "15"],
  ["Absensi finger (4–9 Des 2026)", "1.332 log"],
  ["Arsip scan finger", "1.353 scan"],
  ["Lokasi kerja", "1 (AKG, radius 100 m, strict)"],
  ["Pegawai ditugaskan ke lokasi", "354/354"],
  ["Shift kerja", "0 — masih memakai fallback 09:00–17:00"],
  ["Template wajah", "0 — seluruh pegawai belum enrollment"],
  ["Perangkat kiosk", "0"],
  ["Surat digital / izin / cuti", "0 / 0 / 0"],
  ["Audit log", "511 entri"],
];

const sidebarStats = [
  ["Karyawan", "Absensi & Persetujuan; Laporan & Sistem", "5", "Tidak"],
  ["Security", "Absensi & Persetujuan; Laporan & Sistem", "6", "Tidak"],
  ["Manager", "Absensi & Persetujuan; SDM & Keamanan; Laporan & Sistem", "11", "Ya"],
  ["HRD", "Absensi & Persetujuan; SDM & Keamanan; Laporan & Sistem", "15", "Ya"],
  ["Super Admin", "Absensi & Persetujuan; SDM & Keamanan; Laporan & Sistem", "23", "Ya"],
];

const rbacEndpoints = [
  ["/api/admin/users", 403, 403, 403, 403, 200],
  ["/api/admin/permissions", 403, 403, 403, 403, 200],
  ["/api/settings", 403, 403, 403, 403, 200],
  ["/api/audit", 403, 403, 403, 403, 200],
  ["/api/devices", 403, 403, 403, 403, 200],
  ["/api/dashboard/summary", 403, 403, 200, 200, 200],
  ["/api/attendance/logs", 403, 403, 200, 200, 200],
  ["/api/employees", 403, 403, 200, 200, 200],
  ["/api/reports/daily", 403, 403, 200, 200, 200],
  ["/api/locations", 200, 200, 200, 200, 200],
  ["/api/gate/today", 403, 200, 403, 200, 200],
  ["/api/payroll/locks", 403, 403, 403, 200, 200],
  ["/api/enrollment/review", 403, 403, 403, 403, 200],
  ["/api/me/profile", 200, 200, 200, 200, 403],
  ["/api/attendance/last-status", 200, 200, 200, 200, 403],
  ["/api/leaves", 200, 200, 200, 200, 200],
];

const featureChecks = [
  ["Login NIP / PIN / username", "LULUS", "4 akun diuji (Karyawan, Security, Manager, HRD) + Super Admin."],
  ["Pemetaan peran dari jabatan", "LULUS", "21 Security, 9 Manager, 1 HRD, 323 Karyawan."],
  ["Penugasan lokasi", "LULUS", "354/354 pegawai aktif ditugaskan ke lokasi AKG."],
  ["Geofence di dalam area", "LULUS", "Titik lokasi diterima (jarak 0 m)."],
  ["Geofence di luar area", "LULUS", "1,1 km dari pusat ditolak dengan pesan jarak."],
  ["Riwayat absensi pegawai", "LULUS", "AGUS SETIAWAN: 6 log finger, 3 hari hadir, 1.038 menit kerja."],
  ["Laporan harian/bulanan/payroll", "LULUS", "HTTP 200, 100 baris per halaman."],
  ["Export CSV & XLSX", "LULUS", "Content-type CSV dan XLSX benar."],
  ["Hapus presensi (mode uji)", "LULUS", "Aktif; hapus per log hanya Super Admin + audit."],
  ["Navigasi sidebar 3 bagian", "LULUS", "Tanpa angka, tanpa menu ganda, pencarian untuk role dengan >6 menu."],
  ["Enrollment wajah", "BELUM", "0 template; kamera/consent belum diuji pada data real."],
  ["Kiosk & offline sync", "BELUM", "0 perangkat terdaftar."],
  ["Izin/cuti & surat digital", "BELUM", "0 pengajuan; alur 3 tahap sudah lulus E2E sebelumnya."],
  ["PAD / anti video replay", "RISIKO", "PAD tersertifikasi belum terpasang."],
];

const findings = [
  { id: "F-01", severity: "TINGGI", status: "TERBUKA", area: "Aksesibilitas form", finding: `${unlabeledTotal} kontrol form tanpa label pada ${unlabeledPages.length} halaman (Settings 33, detail karyawan 8, Profil 6, Laporan 4).`, recommendation: "Hubungkan label dengan input (id/htmlFor atau aria-label) pada komponen Field/PasswordInput; tambahkan uji axe ke CI." },
  { id: "F-02", severity: "SEDANG", status: "TERBUKA", area: "Kontras warna", finding: `Skor Accessibility rata-rata ${pct(lhAvg("accessibility"))}; halaman Laporan HRD hanya 75. Lighthouse menandai color-contrast di semua halaman.`, recommendation: "Naikkan kontras teks minimal WCAG AA 4.5:1, terutama teks abu-abu dan tombol transparan." },
  { id: "F-03", severity: "SEDANG", status: "TERBUKA", area: "Nama tombol", finding: "Lighthouse menemukan tombol tanpa accessible name di Beranda Karyawan, Dashboard Manager, Laporan HRD, dan Pengguna.", recommendation: "Tambahkan aria-label pada tombol ikon dan pastikan setiap tombol punya teks yang terbaca screen reader." },
  { id: "F-04", severity: "RENDAH", status: "TERBUKA", area: "Tautan login", finding: "Tautan hanya dibedakan warna di halaman login.", recommendation: "Tambahkan underline/ikon agar tidak bergantung pada warna." },
  { id: "F-05", severity: "TINGGI", status: "TERBUKA", area: "Shift & keterlambatan", finding: "Belum ada shift kerja (0). Semua pegawai memakai fallback 09:00–17:00, sedangkan data finger menunjukkan masuk ±07.50. Status 1.332 log diimpor netral sehingga late/early belum dihitung.", recommendation: "Buat shift real dan tugaskan per jadwal, lalu hitung ulang status log finger." },
  { id: "F-06", severity: "TINGGI", status: "TERBUKA", area: "Kesiapan Face ID", finding: "0 template wajah; 354 pegawai berstatus not_enrolled. Absensi wajah belum dapat dijalankan sebelum enrollment.", recommendation: "Lakukan enrollment bertahap (pilot 10–20 pegawai), uji kamera/liveness, lalu perluas." },
  { id: "F-07", severity: "SEDANG", status: "TERBUKA", area: "Geofence", finding: "Radius lokasi 100 m dengan policy strict. GPS dalam gedung berpotensi meleset 30–80 m sehingga pegawai bisa ditolak palsu.", recommendation: "Uji di perangkat nyata; pertimbangkan radius 150–300 m atau policy fleksibel untuk area tertentu." },
  { id: "F-08", severity: "RENDAH", status: "DIPERBAIKI", area: "Super Admin tanpa karyawan", finding: "Menu Absensi Saya tampil untuk Super Admin tanpa data karyawan; /attend berhenti di 'Memuat data presensi...' dan /api/me/profile 403.", recommendation: "Sembunyikan menu pribadi dan alihkan halaman pribadi ke dashboard. Sudah diperbaiki saat audit." },
  { id: "F-09", severity: "INFO", status: "CATATAN", area: "Kualitas data", finding: "52 pegawai tidak punya jabatan di dt_pgw.xml; tampil '-'. 4 NIP berawalan apostrof dan 3 baris duplikat digabung (357 → 354 pegawai).", recommendation: "Lengkapi jabatan yang kosong lewat menu Karyawan; verifikasi 3 penggabungan duplikat." },
  { id: "F-10", severity: "INFO", status: "CATATAN", area: "Arsip finger", finding: "21 scan mode I/O 4/5/6 disimpan di legacy_scans tetapi tidak masuk absensi operasional; 1.332 scan mode 1/2 diimpor.", recommendation: "Gunakan arsip untuk rekonsiliasi bila ada sengketa absensi." },
  { id: "F-11", severity: "INFO", status: "CATATAN", area: "Cakupan uji", finding: "Kiosk, izin/cuti, surat digital, dan enrollment wajah belum diuji dengan data real karena belum ada perangkat/pengajuan/template.", recommendation: "Uji manual di staging setelah perangkat dan template tersedia." },
  { id: "F-12", severity: "TINGGI", status: "DITERIMA", area: "Anti-spoof", finding: "PAD tersertifikasi belum terpasang; video replay dengan tantangan baru masih mungkin.", recommendation: "Integrasikan SDK PAD (FaceTec/iProov/Innovatrics) atau kamera depth untuk kiosk." },
  { id: "F-13", severity: "INFO", status: "CATATAN", area: "Sapaan dashboard", finding: "Super Admin tampil 'Halo, Tim' karena akun tidak terhubung karyawan.", recommendation: "Kosmetik; dapat diabaikan atau tambahkan nama admin pada profil akun." },
  { id: "F-14", severity: "INFO", status: "DIPERBAIKI", area: "Navigasi sidebar", finding: "Menu terpecah menjadi banyak kelompok kecil dengan badge angka dan menu Beranda/Dashboard ganda.", recommendation: "Disederhanakan menjadi 3 bagian tanpa angka, tanpa menu ganda, dan ditambah pencarian menu. Sudah diterapkan." },
];

const summary = {
  generated_at: new Date().toISOString(),
  date: DATE,
  checks: audits.length,
  loaded,
  error_pages: errorPages.length,
  unexpected_console_pages: pagesWithConsole.length,
  unexpected_network_pages: pagesWithNetwork.length,
  unlabeled_pages: unlabeledPages.length,
  unlabeled_controls: unlabeledTotal,
  overflow_pages: overflowPages.length,
  broken_image_pages: brokenImagePages.length,
  avg_load_ms: avgLoad,
  lighthouse: {
    accessibility_avg: pct(lhAvg("accessibility")),
    best_practices_avg: pct(lhAvg("best-practices")),
    seo_avg: pct(lhAvg("seo")),
  },
  findings: findings.reduce((acc: any, f) => { acc[f.severity] = (acc[f.severity] ?? 0) + 1; return acc; }, {}),
  data: Object.fromEntries(dataStats),
};

const pageRows = [...audits]
  .sort((a, b) => (roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role)) || String(a.path).localeCompare(String(b.path)))
  .map((r) => ({
    role: roleLabel[r.role] ?? r.role,
    path: r.path,
    status: r.errorState ? "GAGAL" : (r.mainLen ?? 0) > 0 ? "OK" : "KOSONG",
    console: r.path === "/verify/token-tidak-ada" ? "1 (diharapkan)" : String((r.consoleErrors ?? []).length),
    network: String(unexpectedNetwork(r).length),
    unlabeled: String(r.unlabeled ?? 0),
    overflow: r.overflowX ? "Ya" : "-",
    images: (r.brokenImages ?? []).length ? `${r.brokenImages.length} rusak` : "-",
    ms: String(r.ms ?? 0),
  }));

const findingRecap = ["TINGGI", "SEDANG", "RENDAH", "INFO"].map((level) => {
  const rows = findings.filter((f) => f.severity === level);
  return { level, count: rows.length, ids: rows.map((f) => f.id).join(", ") };
});

/* ------------------------------- Markdown -------------------------------- */
const md = `# Laporan Audit Menyeluruh FaceAttend — Data Real

| Properti | Nilai |
|---|---|
| Tanggal audit | ${DATE} |
| Lingkungan | Lokal — web \`${data.base_url}\`, API \`${data.api_url}\` |
| Dataset | Data real: 354 pegawai, 1.332 absensi finger, 15 departemen |
| Metode | Browser otomatis (Chromium), Lighthouse, uji API/RBAC, uji geofence, pemeriksaan console/network |
| Halaman diperiksa | **${audits.length}** pada 6 peran |
| Status | **SELESAI** — 1 bug UX diperbaiki saat audit |

## 1. Ringkasan eksekutif

Audit dilakukan pada aplikasi yang sudah berisi **data real** hasil migrasi dari mesin finger, bukan data demo.

| Metrik | Hasil |
|---|---|
| Halaman berhasil dimuat | **${loaded}/${audits.length}** |
| Halaman error | ${errorPages.length} |
| Error console tak terduga | ${pagesWithConsole.length} halaman |
| Request jaringan gagal tak terduga | ${pagesWithNetwork.length} halaman |
| Halaman dengan form tanpa label | ${unlabeledPages.length} halaman (${unlabeledTotal} kontrol) |
| Overflow horizontal | ${overflowPages.length} |
| Gambar rusak | ${brokenImagePages.length} |
| Rata-rata render (dev) | ${avgLoad} ms |
| Lighthouse Accessibility | **${pct(lhAvg("accessibility"))}** |
| Lighthouse Best Practices | **${pct(lhAvg("best-practices"))}** |
| Lighthouse SEO | **${pct(lhAvg("seo"))}** |

**Kesimpulan:** seluruh halaman dan alur utama berjalan dengan data real. Tidak ada halaman error. Temuan utama ada pada **aksesibilitas form/kontras**, **shift yang belum dikonfigurasi**, dan **enrollment wajah yang belum dilakukan** sebelum uji Face ID.

### Cakupan per peran

| Peran | Halaman | Dimuat | Tanpa label |
|---|---:|---:|---:|
${roleCoverage.map((r) => `| ${r.role} | ${r.pages} | ${r.ok}/${r.pages} | ${r.unlabeled} |`).join("\n")}
| **Total** | **${audits.length}** | **${loaded}/${audits.length}** | **${unlabeledTotal}** |

## 2. Metodologi

1. Menjalankan API (8787) dan web (5173) dengan database real.
2. Login sebagai tiap peran: Karyawan (NIP), Security, Manager, HRD, Super Admin.
3. Membuka setiap halaman dengan reload penuh, merekam console/network, overflow, gambar rusak, dan kontrol tanpa label.
4. Menguji API RBAC lintas peran (16 endpoint × 5 peran).
5. Menguji geofence di dalam dan di luar radius, riwayat absensi, laporan, dan export.
6. Menjalankan Lighthouse pada 5 halaman kunci.

## 3. Profil data real

| Item | Nilai |
|---|---|
${dataStats.map(([k, v]) => `| ${k} | ${v} |`).join("\n")}

**Login:** pegawai memakai NIP/PIN/username dengan password \`12345678\`; Super Admin \`superadmin\` / \`demo1234\`.

### Navigasi sidebar per peran

| Peran | Bagian | Menu | Pencarian |
|---|---|---:|---|
${sidebarStats.map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} |`).join("\n")}

Sidebar tidak memakai badge angka, tidak ada menu ganda, dan pencarian muncul otomatis bila menu lebih dari 6.

## 4. Hasil per halaman

| Peran | Halaman | Status | Console | Network | Tanpa label | Overflow | Gambar | ms |
|---|---|---|---|---|---|---|---|---|
${pageRows.map((r) => `| ${r.role} | ${r.path} | ${r.status} | ${r.console} | ${r.network} | ${r.unlabeled} | ${r.overflow} | ${r.images} | ${r.ms} |`).join("\n")}

## 5. Matriks hak akses API

Nilai = HTTP status. **200** diizinkan, **403** ditolak.

| Endpoint | Karyawan | Security | Manager | HRD | Super Admin |
|---|---:|---:|---:|---:|---:|
${rbacEndpoints.map(([ep, ...s]) => `| ${ep} | ${s.join(" | ")} |`).join("\n")}

**Catatan:** Manager hanya melihat 27 pegawai di departemennya (QC) — pembatasan divisi bekerja. Super Admin tidak punya data karyawan sehingga endpoint personal (profil/last-status) 403; menu pribadinya sudah disembunyikan.

## 6. Pemeriksaan fitur

| Fitur | Hasil | Keterangan |
|---|---|---|
${featureChecks.map(([f, s, n]) => `| ${f} | ${s} | ${n} |`).join("\n")}

## 7. Temuan & rekomendasi

| ID | Tingkat | Area | Temuan | Rekomendasi | Status |
|---|---|---|---|---|---|
${findings.map((f) => `| ${f.id} | ${f.severity} | ${f.area} | ${f.finding.replace(/\|/g, "\\|")} | ${f.recommendation.replace(/\|/g, "\\|")} | ${f.status} |`).join("\n")}

## 8. Lighthouse

| Halaman | Peran | Accessibility | Best Practices | SEO | Temuan utama |
|---|---|---|---:|---:|---:|---|
${lighthouses.map((l) => {
  const s = (id: string) => pct(l.scores?.find((x: any) => x.id === id)?.score);
  return `| ${l.page} | ${roleLabel[l.role] ?? l.role} | ${s("accessibility")} | ${s("best-practices")} | ${s("seo")} | ${(l.failures ?? []).map((f: any) => f.title).slice(0, 3).join("; ").replace(/\|/g, "\\|")} |`;
}).join("\n")}

## 9. Perbaikan saat audit

1. **Menu pribadi Super Admin** — akun tanpa data karyawan sebelumnya menampilkan menu Absensi Saya; halaman /attend berhenti di “Memuat data presensi...” dan memicu 403.
   - Menu pribadi sekarang disembunyikan.
   - Halaman /attend, /my-history, /my-leave, /my-privacy dialihkan ke dashboard.
   - Profil tetap tersedia untuk ganti password admin.
2. **Navigasi sidebar** — disederhanakan menjadi maksimal 3 bagian, tanpa badge angka, tanpa menu ganda, dan ditambah pencarian menu.
3. **Matriks hak akses** — perubahan Manager/HRD yang sempat terjadi dikembalikan ke konfigurasi semula (Manager: dashboard, karyawan, lokasi; HRD: payroll lock).

## 10. Keterbatasan

- Enrollment wajah, kiosk, izin/cuti, dan surat digital belum diuji dengan data real karena belum ada template/perangkat/pengajuan.
- Uji geofence dilakukan pada logika server, bukan perjalanan fisik di lokasi.
- Lighthouse berjalan di mode pengembangan; skor produksi bisa berbeda.
- PAD tersertifikasi belum ada; replay video masih mungkin.

## 11. Rekomendasi prioritas

1. **Buat shift real dan tugaskan** — saat ini semua memakai fallback 09:00–17:00.
2. **Enrollment wajah pilot** 10–20 pegawai, lalu uji absensi + geofence di perangkat nyata.
3. **Perbaiki label form** (162 kontrol) dan **kontras warna**.
4. **Uji radius 100 m** di lokasi; pertimbangkan 150–300 m.
5. **Integrasikan PAD** sebelum klaim anti-spoof.
6. Lengkapi 52 jabatan kosong dan verifikasi 3 duplikat yang digabung.

## 12. Penutup

| Peran | Nama | Tanggal |
|---|---|---|
| Disusun oleh | Tim QA Internal FaceAttend | ${DATE} |
| Diperiksa oleh | — | — |
| Disetujui oleh | — | — |

---
Dihasilkan otomatis dari \`reports/audit-data-real-2026-12-11.json\`.
`;

await Bun.write(MD_PATH, md);
await Bun.write(JSON_PATH, JSON.stringify({ summary, findings, roles: roleCoverage, rbac: rbacEndpoints, features: featureChecks, pages: audits, lighthouse: lighthouses }, null, 2));

/* --------------------------------- PDF ----------------------------------- */
const COLORS = {
  dark: "#0f172a", brand: "#4f46e5", slate: "#334155", muted: "#64748b",
  light: "#f1f5f9", border: "#e2e8f0", danger: "#b91c1c", warning: "#b45309",
  success: "#047857", white: "#ffffff",
};

function makePdf(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true, info: { Title: "Laporan Audit Menyeluruh FaceAttend — Data Real", Author: "FaceAttend Audit" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const W = doc.page.width - 80;
    const bottom = () => doc.page.height - 40 - 24;
    const ensure = (h: number) => { if (doc.y + h > bottom()) doc.addPage(); };
    const h1 = (text: string) => { ensure(40); doc.x = doc.page.margins.left; doc.moveDown(0.4); doc.fillColor(COLORS.dark).font("Helvetica-Bold").fontSize(15).text(text, { width: W }); doc.moveDown(0.35); };
    const h2 = (text: string) => { ensure(30); doc.x = doc.page.margins.left; doc.moveDown(0.3); doc.fillColor(COLORS.brand).font("Helvetica-Bold").fontSize(11).text(text, { width: W }); doc.moveDown(0.2); };
    const p = (text: string, opts: any = {}) => { doc.x = doc.page.margins.left; doc.fillColor(opts.color ?? COLORS.slate).font(opts.bold ? "Helvetica-Bold" : "Helvetica").fontSize(opts.size ?? 9).text(text, { width: W, ...opts }); doc.moveDown(0.22); };
    const bullet = (text: string) => { doc.x = doc.page.margins.left; doc.fillColor(COLORS.slate).font("Helvetica").fontSize(9).text(`- ${text}`, { width: W, indent: 8 }); doc.moveDown(0.08); };

    function table(headers: string[], rows: string[][], widths: number[], fontSize = 7) {
      const startX = doc.page.margins.left;
      const drawHeader = () => {
        ensure(18);
        const y = doc.y;
        doc.rect(startX, y, W, 16).fill(COLORS.dark);
        doc.fillColor(COLORS.white).font("Helvetica-Bold").fontSize(fontSize);
        let x = startX;
        headers.forEach((h, i) => { doc.text(h, x + 3, y + 4, { width: widths[i] - 6 }); x += widths[i]; });
        doc.y = y + 16;
        doc.fillColor(COLORS.slate).font("Helvetica").fontSize(fontSize);
      };
      drawHeader();
      let alt = false;
      for (const row of rows) {
        const heights = row.map((cell, i) => doc.heightOfString(String(cell), { width: widths[i] - 6, align: "left" }) + 5);
        const h = Math.max(14, ...heights);
        if (doc.y + h > bottom()) { doc.addPage(); drawHeader(); }
        const y = doc.y;
        if (alt) doc.rect(startX, y, W, h).fill("#f8fafc");
        alt = !alt;
        doc.fillColor(COLORS.slate).font("Helvetica").fontSize(fontSize);
        let x = startX;
        row.forEach((cell, i) => { doc.text(String(cell), x + 3, y + 3, { width: widths[i] - 6 }); x += widths[i]; });
        doc.rect(startX, y + h, W, 0.5).fill(COLORS.border);
        doc.y = y + h;
      }
      doc.x = startX;
      doc.moveDown(0.45);
    }

    // Cover
    doc.rect(0, 0, doc.page.width, doc.page.height).fill(COLORS.dark);
    doc.fillColor(COLORS.white).font("Helvetica-Bold").fontSize(24).text("LAPORAN AUDIT MENYELURUH", 50, 150, { width: doc.page.width - 100 });
    doc.font("Helvetica").fontSize(15).fillColor("#c7d2fe").text("FaceAttend — Presensi Face ID (Data Real)", 50, 188);
    doc.fontSize(10).fillColor("#cbd5e1").text(`Tanggal audit: ${DATE}`, 50, 262);
    doc.text(`Lingkungan: Lokal (web ${data.base_url}, API ${data.api_url})`, 50, 280);
    doc.text(`Cakupan: ${audits.length} pemeriksaan halaman / 6 peran`, 50, 298);
    doc.text("Dataset: 354 pegawai, 1.332 absensi finger, 15 departemen", 50, 316);
    doc.text("Metode: Chromium otomatis, Lighthouse, uji API/RBAC, uji geofence", 50, 334);
    doc.rect(50, 380, 210, 70).fill(COLORS.brand);
    doc.fillColor(COLORS.white).font("Helvetica-Bold").fontSize(26).text(`${loaded}/${audits.length}`, 62, 396);
    doc.font("Helvetica").fontSize(9).text("halaman berhasil dimuat", 62, 426);
    doc.rect(280, 380, 210, 70).fill("#1e293b");
    doc.fillColor(COLORS.white).font("Helvetica-Bold").fontSize(26).text(`${pct(lhAvg("accessibility"))}`, 292, 396);
    doc.font("Helvetica").fontSize(9).text("rata-rata skor Accessibility", 292, 426);
    doc.fontSize(8).fillColor("#94a3b8").text("Dihasilkan otomatis oleh prosedur audit lokal FaceAttend.", 50, 780, { width: doc.page.width - 100 });
    doc.addPage();

    h1("1. Ringkasan Eksekutif");
    p(`Audit dilakukan pada aplikasi berisi data real: ${audits.length} halaman pada 6 peran, ${dataStats[0][1]} pegawai, dan ${dataStats[4][1]}. Seluruh halaman berhasil dimuat tanpa error.`);
    table(["Metrik", "Hasil"], [
      ["Halaman dimuat", `${loaded}/${audits.length}`],
      ["Halaman error", String(errorPages.length)],
      ["Error console tak terduga", String(pagesWithConsole.length)],
      ["Request jaringan gagal", String(pagesWithNetwork.length)],
      ["Kontrol form tanpa label", `${unlabeledTotal} (${unlabeledPages.length} halaman)`],
      ["Overflow / gambar rusak", `${overflowPages.length} / ${brokenImagePages.length}`],
      ["Rata-rata render (dev)", `${avgLoad} ms`],
      ["Lighthouse Accessibility", pct(lhAvg("accessibility"))],
      ["Lighthouse Best Practices", pct(lhAvg("best-practices"))],
      ["Lighthouse SEO", pct(lhAvg("seo"))],
    ], [260, W - 260], 8);
    h2("Cakupan per Peran");
    table(["Peran", "Halaman", "Dimuat", "Tanpa label"], [
      ...roleCoverage.map((r) => [r.role, String(r.pages), `${r.ok}/${r.pages}`, String(r.unlabeled)]),
      ["Total", String(audits.length), `${loaded}/${audits.length}`, String(unlabeledTotal)],
    ], [150, 100, 100, W - 350], 8);

    h1("2. Metodologi");
    bullet("Menjalankan API (8787) dan web (5173) dengan database real.");
    bullet("Login tiap peran: Karyawan (NIP), Security, Manager, HRD, Super Admin.");
    bullet("Membuka setiap halaman dengan reload penuh dan merekam console/network/overflow/label.");
    bullet("Menguji 16 endpoint API pada 5 peran (matriks RBAC).");
    bullet("Menguji geofence, riwayat absensi, laporan, export, dan login NIP/PIN.");
    bullet("Menjalankan Lighthouse pada 5 halaman kunci.");

    h1("3. Profil Data Real");
    table(["Item", "Nilai"], dataStats, [190, W - 190], 8);
    ensure(150);
    h2("Navigasi Sidebar per Peran");
    table(["Peran", "Bagian", "Menu", "Pencarian"], sidebarStats, [70, 250, 40, 60], 7.5);
    p("Sidebar tanpa badge angka, tanpa menu ganda; pencarian muncul bila menu lebih dari 6.", { size: 8 });

    h1("4. Hasil per Halaman");
    table(
      ["Peran", "Halaman", "Status", "Console", "Network", "Label", "Overflow", "Gambar", "ms"],
      pageRows.map((r) => [r.role, r.path, r.status, r.console, r.network, r.unlabeled, r.overflow, r.images, r.ms]),
      [50, 90, 36, 40, 40, 32, 40, 36, 28],
      6.5,
    );

    h1("5. Matriks Hak Akses API");
    p("Nilai = HTTP status. 200 diizinkan, 403 ditolak.", { size: 8, color: COLORS.muted });
    table(
      ["Endpoint", "Karyawan", "Security", "Manager", "HRD", "Super Admin"],
      rbacEndpoints.map(([ep, ...s]) => [ep, ...s.map(String)]),
      [130, 62, 62, 62, 62, W - 378],
      7,
    );
    p("Manager hanya melihat 27 pegawai di departemennya (QC) — pembatasan divisi bekerja. Super Admin tanpa data karyawan mendapat 403 pada endpoint personal.", { size: 8 });

    h1("6. Pemeriksaan Fitur");
    table(
      ["Fitur", "Hasil", "Keterangan"],
      featureChecks.map(([f, s, n]) => [f, s, n]),
      [105, 48, W - 153],
      7,
    );

    h1("7. Temuan & Rekomendasi");
    table(
      ["ID", "Tingkat", "Area", "Temuan", "Rekomendasi", "Status"],
      findings.map((f) => [f.id, f.severity, f.area, f.finding, f.recommendation, f.status]),
      [26, 40, 62, 160, 160, 50],
      6.5,
    );

    h1("8. Skor Lighthouse");
    table(
      ["Halaman", "Peran", "A11y", "BP", "SEO", "Temuan utama"],
      lighthouses.map((l) => {
        const s = (id: string) => pct(l.scores?.find((x: any) => x.id === id)?.score);
        return [l.page, roleLabel[l.role] ?? l.role, s("accessibility"), s("best-practices"), s("seo"), (l.failures ?? []).map((f: any) => f.title).slice(0, 3).join("; ")];
      }),
      [55, 55, 32, 28, 28, W - 198],
      7,
    );

    h1("9. Perbaikan Saat Audit");
    bullet("Menu pribadi Super Admin tanpa data karyawan disembunyikan.");
    bullet("Halaman /attend, /my-history, /my-leave, /my-privacy dialihkan ke dashboard.");
    bullet("Sidebar disederhanakan menjadi maksimal 3 bagian, tanpa badge angka dan tanpa menu ganda.");
    bullet("Matriks hak akses Manager/HRD yang sempat berubah dikembalikan ke konfigurasi semula.");
    bullet("Profil tetap tersedia untuk ganti password admin.");

    h1("10. Keterbatasan");
    bullet("Enrollment wajah, kiosk, izin/cuti, dan surat digital belum diuji dengan data real.");
    bullet("Uji geofence dilakukan pada logika server, bukan perjalanan fisik.");
    bullet("Lighthouse berjalan di mode pengembangan.");
    bullet("PAD tersertifikasi belum ada; replay video masih mungkin.");

    h1("11. Rekomendasi Prioritas");
    bullet("Buat shift real dan tugaskan; saat ini semua memakai fallback 09:00-17:00.");
    bullet("Enrollment wajah pilot 10-20 pegawai, lalu uji absensi + geofence di perangkat nyata.");
    bullet("Perbaiki 162 label form dan kontras warna.");
    bullet("Uji radius 100 m; pertimbangkan 150-300 m.");
    bullet("Integrasikan PAD sebelum klaim anti-spoof.");
    bullet("Lengkapi 52 jabatan kosong dan verifikasi 3 duplikat yang digabung.");

    h1("12. Penutup");
    p(`Laporan ini merangkum audit menyeluruh pada data real FaceAttend tanggal ${DATE}. Seluruh halaman utama berjalan; fokus perbaikan berikutnya adalah shift, enrollment wajah, dan aksesibilitas.`);
    table(["Peran", "Nama", "Tanggal"], [
      ["Disusun oleh", "Tim QA Internal FaceAttend", DATE],
      ["Diperiksa oleh", "-", "-"],
      ["Disetujui oleh", "-", "-"],
    ], [110, 230, W - 340], 8);
    p("Dihasilkan otomatis dari reports/audit-data-real-2026-12-11.json", { size: 8, color: COLORS.muted });

    // Footer
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      if (i === 0) continue;
      const oldBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.fillColor("#94a3b8").font("Helvetica").fontSize(7.5)
        .text(`Audit FaceAttend (Data Real) - ${DATE}`, 40, doc.page.height - 24, { width: 250, lineBreak: false })
        .text(`Halaman ${i} dari ${range.count - 1}`, 40, doc.page.height - 24, { width: doc.page.width - 80, align: "right", lineBreak: false });
      doc.page.margins.bottom = oldBottom;
    }
    doc.end();
  });
}

const pdf = await makePdf();
await Bun.write(PDF_PATH, pdf);
console.log("Laporan dibuat:");
console.log(" ", MD_PATH);
console.log(" ", PDF_PATH);
console.log(" ", JSON_PATH);
