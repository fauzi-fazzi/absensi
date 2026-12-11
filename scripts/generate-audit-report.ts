/**
 * Membuat laporan audit (Markdown + PDF) dari reports/audit-data-*.json.
 * Jalankan: bun scripts/generate-audit-report.ts
 */
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import PDFDocument from "pdfkit";

const ROOT = join(import.meta.dir, "..");
const DATA_PATH = process.argv[2] || join(ROOT, "reports", "audit-data-2026-12-11.json");
const DATE = "11 Desember 2026";
const MD_PATH = join(ROOT, "reports", "AUDIT-LAPORAN-2026-12-11.md");
const PDF_PATH = join(ROOT, "reports", "AUDIT-LAPORAN-2026-12-11.pdf");
const JSON_PATH = join(ROOT, "reports", "AUDIT-RINGKASAN-2026-12-11.json");
mkdirSync(join(ROOT, "reports"), { recursive: true });

const data = JSON.parse(readFileSync(DATA_PATH, "utf8"));
const audits: any[] = data.audit ?? [];
const lighthouses: any[] = data.lighthouse ?? [];

const unexpectedNetwork = (r: any) => (r.failedRequests ?? []).filter((f: any) => {
  // 404 pada token verifikasi palsu adalah hasil yang diharapkan.
  if (r.path === "/verify/token-tidak-ada" && f.status === 404) return false;
  return true;
});
const loaded = audits.filter((r) => (r.mainLen ?? 0) > 0 && !r.errorState).length;
const errorPages = audits.filter((r) => r.errorState);
const pagesWithNetwork = audits.filter((r) => unexpectedNetwork(r).length > 0);
const pagesWithConsole = audits.filter((r) => (r.consoleErrors ?? []).length > 0 && r.path !== "/verify/token-tidak-ada");
const unlabeledPages = audits.filter((r) => (r.unlabeled ?? 0) > 0);
const unlabeledTotal = audits.reduce((a, r) => a + (r.unlabeled ?? 0), 0);
const overflowPages = audits.filter((r) => r.overflowX);
const brokenImagePages = audits.filter((r) => (r.brokenImages ?? []).length > 0);
const avgLoad = Math.round(audits.reduce((a, r) => a + (r.ms ?? 0), 0) / Math.max(1, audits.length));

const lhAvg = (key: string) => {
  const vals = lighthouses.map((l) => l.scores?.find((s: any) => s.id === key)?.score).filter((v: any) => typeof v === "number");
  return vals.length ? vals.reduce((a: number, b: number) => a + b, 0) / vals.length : null;
};
const pct = (v: number | null) => v == null ? "-" : `${Math.round(v * 100)}`;
const cleanText = (s: unknown) =>
  String(s ?? "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s*\[?Learn\b[\s\S]*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
const clipText = (s: unknown, max: number) => {
  const t = cleanText(s);
  return t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, "") + "…";
};
const pdfText = (s: unknown, max: number) =>
  clipText(s, max)
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

const findings = [
  {
    id: "F-01", severity: "TINGGI", status: "DIPERBAIKI", page: "/my-privacy",
    finding: "Halaman Privasi & Data gagal memuat: API /api/privacy/requests mengembalikan 404 karena router privacy belum didaftarkan. Promise.all membuat consent/dokumen ikut gagal sehingga halaman menampilkan 'Belum Ada Consent' padahal consent aktif.",
    recommendation: "Daftarkan privacyRoutes di server dan ubah pemuatan halaman menjadi allSettled agar satu endpoint gagal tidak mengosongkan seluruh data.",
  },
  {
    id: "F-12", severity: "TINGGI", status: "DIPERBAIKI", page: "/enrollment (Security)",
    finding: "Security tidak dapat melakukan self-enrollment: endpoint status enrollment membatasi peran ke hrd/superadmin/manager/employee sehingga Security mendapat 'Anda tidak memiliki akses untuk aksi ini', padahal izin enrollment_self dimiliki Security.",
    recommendation: "Tambahkan peran security pada endpoint status enrollment dan verifikasi ulang halaman self-enrollment.",
  },
  {
    id: "F-02", severity: "TINGGI", status: "TERBUKA", page: "Settings, Profil, Laporan, dll.",
    finding: "Banyak kontrol form tidak memiliki label terasosiasi (Settings 33, Profil 6, My History 2, Reports 4, dan lainnya). Lighthouse: 'Form elements do not have associated labels'.",
    recommendation: "Hubungkan label dengan input (id/htmlFor atau aria-label) pada komponen Field/PasswordInput; tambahkan uji axe/Lighthouse ke CI.",
  },
  {
    id: "F-03", severity: "SEDANG", status: "TERBUKA", page: "Semua halaman",
    finding: "Kontras teks rendah (slate-400/abu-abu di atas putih, teks putih transparan di header). Lighthouse menandai color-contrast di semua halaman yang diaudit.",
    recommendation: "Naikkan kontras minimal WCAG AA 4.5:1 untuk teks normal; uji ulang dengan Lighthouse.",
  },
  {
    id: "F-04", severity: "SEDANG", status: "TERBUKA", page: "/permissions",
    finding: "Tombol tanpa accessible name terdeteksi Lighthouse. Beberapa tombol ikon/placeholder tidak memiliki aria-label/title.",
    recommendation: "Tambahkan aria-label pada semua tombol ikon dan pastikan setiap tombol memiliki teks yang dapat dibaca screen reader.",
  },
  {
    id: "F-05", severity: "RENDAH", status: "TERBUKA", page: "/login",
    finding: "Tautan hanya dibedakan berdasarkan warna (mis. 'Buka mode kiosk'), menyulitkan pengguna low vision.",
    recommendation: "Tambahkan underline/ikon atau gaya yang membedakan tautan tanpa mengandalkan warna.",
  },
  {
    id: "F-06", severity: "RENDAH", status: "DIPERBAIKI", page: "/login",
    finding: "Lighthouse SEO menandai robots.txt tidak valid dan halaman login tidak memiliki landmark main.",
    recommendation: "Tambahkan robots.txt (Disallow) dan ubah kontainer login menjadi <main>. Skor login naik: SEO 80→100, Accessibility 88→90.",
  },
  {
    id: "F-07", severity: "INFO", status: "CATATAN", page: "Lingkungan lokal",
    finding: "Panel akun demo masih tampil di server pengembangan (5173). Build produksi tidak memuat panel ini.",
    recommendation: "Pastikan deploy memakai build produksi dan hapus/nonaktifkan akun @demo.local sebelum go-live.",
  },
  {
    id: "F-08", severity: "INFO", status: "CATATAN", page: "Dashboard",
    finding: "Dashboard menampilkan angka 0 pada 11 Des 2026 karena data demo tidak memiliki absensi hari ini; 10 Des 2026 adalah hari libur demo.",
    recommendation: "Isi data demo hari ini atau gunakan data pilot sebelum presentasi.",
  },
  {
    id: "F-09", severity: "INFO", status: "CATATAN", page: "Pengembangan",
    finding: "React StrictMode menyebabkan panggilan API ganda di mode pengembangan. Tidak terjadi di build produksi.",
    recommendation: "Tidak perlu tindakan; gunakan build produksi untuk uji performa.",
  },
  {
    id: "F-10", severity: "TINGGI", status: "DITERIMA", page: "Keamanan",
    finding: "PAD tersertifikasi belum terpasang; video replay dengan tantangan baru masih mungkin. Tantangan server + bukti frame sudah ada, tetapi bukan pengganti PAD.",
    recommendation: "Integrasikan SDK PAD tersertifikasi atau aplikasi native (Play Integrity/App Attest). Lihat docs/PAD-INTEGRATION.md.",
  },
  {
    id: "F-11", severity: "INFO", status: "CATATAN", page: "Cakupan",
    finding: "Kiosk offline/HMAC dan job backup tidak dijalankan dalam audit browser singkat; keduanya tercakup di E2E (SKIP) atau prosedur manual.",
    recommendation: "Lakukan uji kiosk offline dan restore backup di staging sebelum go-live.",
  },
];

const pageRows = audits.map((r) => ({
  role: r.role,
  path: r.path,
  status: r.errorState ? "GAGAL" : (r.mainLen ?? 0) > 0 ? "OK" : "KOSONG",
  console: r.path === "/verify/token-tidak-ada" ? "1 (diharapkan)" : String((r.consoleErrors ?? []).length),
  network: String(unexpectedNetwork(r).length),
  unlabeled: String(r.unlabeled ?? 0),
  overflow: r.overflowX ? "Ya" : "-",
  images: (r.brokenImages ?? []).length ? `${r.brokenImages.length} rusak` : "-",
  ms: String(r.ms ?? 0),
}));

const roleOrder = ["public", "employee", "security", "manager", "hrd", "superadmin"];
const roleLabel: Record<string, string> = {
  public: "Publik",
  employee: "Karyawan",
  security: "Security",
  manager: "Manager",
  hrd: "HRD",
  superadmin: "Super Admin",
};
const roleCoverage = roleOrder.map((role) => {
  const rows = audits.filter((r) => r.role === role);
  return {
    role: roleLabel[role] ?? role,
    pages: rows.length,
    ok: rows.filter((r) => !r.errorState && (r.mainLen ?? 0) > 0).length,
    unlabeled: rows.reduce((a, r) => a + (r.unlabeled ?? 0), 0),
  };
});

const severityOrder = ["TINGGI", "SEDANG", "RENDAH", "INFO"];
const findingRecap = severityOrder.map((level) => {
  const rows = findings.filter((f) => f.severity === level);
  return { level, count: rows.length, ids: rows.map((f) => f.id).join(", ") };
});
const summary = {
  generated_at: new Date().toISOString(),
  date: DATE,
  base_url: data.base_url,
  api_url: data.api_url,
  checks: audits.length,
  loaded,
  error_pages: errorPages.length,
  unexpected_console_pages: pagesWithConsole.length,
  unexpected_network_pages: pagesWithNetwork.length,
  pages_with_unlabeled_forms: unlabeledPages.length,
  unlabeled_controls_total: unlabeledTotal,
  overflow_pages: overflowPages.length,
  broken_image_pages: brokenImagePages.length,
  avg_load_ms: avgLoad,
  lighthouse: {
    accessibility_avg: pct(lhAvg("accessibility")),
    best_practices_avg: pct(lhAvg("best-practices")),
    seo_avg: pct(lhAvg("seo")),
  },
  findings: findings.reduce((acc: any, f) => { acc[f.severity] = (acc[f.severity] ?? 0) + 1; return acc; }, {}),
};

/* ------------------------------- Markdown -------------------------------- */
const md = `# Laporan Audit Laman FaceAttend

| Properti | Nilai |
|---|---|
| Tanggal audit | ${DATE} |
| Lingkungan | Lokal — web \`${data.base_url}\`, API \`${data.api_url}\` |
| Metode | Browser otomatis (Chromium), Lighthouse, pemeriksaan console/network, uji E2E |
| Jumlah halaman diperiksa | **${audits.length}** (publik + employee, security, manager, hrd, superadmin) |
| Status | **SELESAI** — 2 temuan tinggi diperbaiki saat audit |

## 1. Ringkasan eksekutif

Audit lokal mencakup **${audits.length} pemeriksaan halaman** pada **semua peran**: publik, employee, security, manager, HRD, dan Super Admin.

| Metrik | Hasil |
|---|---|
| Halaman berhasil dimuat | **${loaded}/${audits.length}** |
| Halaman error | ${errorPages.length} |
| Error console tak terduga | ${pagesWithConsole.length} halaman |
| Request jaringan gagal tak terduga | ${pagesWithNetwork.length} halaman |
| Halaman dengan form tanpa label | ${unlabeledPages.length} halaman (${unlabeledTotal} kontrol) |
| Overflow horizontal | ${overflowPages.length} |
| Gambar rusak | ${brokenImagePages.length} |
| Rata-rata waktu render (dev) | ${avgLoad} ms |
| Lighthouse Accessibility (rata-rata) | **${summary.lighthouse.accessibility_avg}** |
| Lighthouse Best Practices | **${summary.lighthouse.best_practices_avg}** |
| Lighthouse SEO | **${summary.lighthouse.seo_avg}** |

**Kesimpulan:** tidak ada halaman blank/error yang tersisa. Dua bug fungsional (Privasi & Data 404 dan self-enrollment Security) ditemukan dan **langsung diperbaiki** saat audit. Temuan utama yang tersisa adalah **aksesibilitas form** dan **kontras warna**.

### Cakupan per peran

| Peran | Halaman diperiksa | Berhasil dimuat | Kontrol tanpa label |
|---|---|---|---|
${roleCoverage.map((r) => `| ${r.role} | ${r.pages} | ${r.ok}/${r.pages} | ${r.unlabeled} |`).join("\n")}
| **Total** | **${audits.length}** | **${roleCoverage.reduce((a, r) => a + r.ok, 0)}/${audits.length}** | **${unlabeledTotal}** |

## 2. Metodologi

1. Menjalankan server API (8787) dan web (5173).
2. Login sebagai tiap peran melalui token, lalu membuka setiap halaman dengan reload penuh.
3. Merekam error console, request 4xx/5xx, gambar rusak, overflow, dan kontrol tanpa label.
4. Menjalankan Lighthouse pada halaman kunci: Login, Beranda Karyawan, Laporan HRD, Role & Hak Akses.
5. Menggabungkan dengan hasil E2E keamanan (26 skenario lulus, 2 dilewati).

## 3. Temuan & rekomendasi

| ID | Tingkat | Halaman | Temuan | Rekomendasi | Status |
|---|---|---|---|---|---|
${findings.map((f) => `| ${f.id} | ${f.severity} | ${f.page} | ${f.finding.replace(/\|/g, "\\|")} | ${f.recommendation.replace(/\|/g, "\\|")} | ${f.status} |`).join("\n")}

## 4. Hasil per halaman

| Peran | Halaman | Status | Console | Network | Tanpa label | Overflow | Gambar | ms |
|---|---|---|---|---|---|---|---|---|
${pageRows.map((r) => `| ${r.role} | ${r.path} | ${r.status} | ${r.console} | ${r.network} | ${r.unlabeled} | ${r.overflow} | ${r.images} | ${r.ms} |`).join("\n")}

## 5. Lighthouse

| Halaman | Peran | Accessibility | Best Practices | SEO | Temuan utama |
|---|---|---|---|---|---|
${lighthouses.map((l) => {
  const s = (id: string) => pct(l.scores?.find((x: any) => x.id === id)?.score);
  return `| ${l.page} | ${l.role} | ${s("accessibility")} | ${s("best-practices")} | ${s("seo")} | ${(l.failures ?? []).map((f: any) => f.title).slice(0, 3).join("; ").replace(/\|/g, "\\|")} |`;
}).join("\n")}

## 6. Perbaikan yang dilakukan saat audit

1. **Registrasi router privacy** — \`GET /api/privacy/requests\` sebelumnya 404; halaman Privasi sekarang menampilkan consent aktif dan dokumen v1.0-2026-10.
2. **MyPrivacy tahan kegagalan** — memakai \`Promise.allSettled\` agar satu endpoint gagal tidak mengosongkan seluruh halaman.
3. **Self-enrollment Security** — endpoint status enrollment kini menerima peran Security; halaman tidak lagi menampilkan “tidak memiliki akses”.
4. **robots.txt** — ditambahkan; Lighthouse SEO login naik dari 80 ke 100.
5. **Landmark main di halaman login** — Accessibility login naik dari 88 ke 90.

## 7. Keterbatasan audit

- Lighthouse tidak menjalankan benchmark performa perangkat nyata.
- Uji kamera/liveness tidak dapat diselesaikan otomatis tanpa kamera fisik.
- Kiosk offline/HMAC dan restore backup tidak dijalankan dalam audit singkat (lihat E2E/manual).
- PAD tersertifikasi belum ada; replay video tetap mungkin.

## 8. Rekomendasi prioritas

1. Perbaiki asosiasi label form (Field/PasswordInput) — dampak terbesar ke aksesibilitas.
2. Naikkan kontras warna ke WCAG AA.
3. Beri \`aria-label\` pada tombol ikon (Role & Hak Akses).
4. Tambahkan uji aksesibilitas (axe/Lighthouse) ke \`bun run test:all\`.
5. Siapkan data demo/pilot yang realistis sebelum presentasi.
6. Integrasikan PAD/native untuk klaim anti-spoof.

## 9. Lampiran A — Cuplikan halaman

| Peran | Halaman | Cuplikan |
|---|---|---|
${audits.map((r) => `| ${r.role} | ${r.path} | ${clipText(r.snippet, 120).replace(/\|/g, "\\|")} |`).join("\n")}

## 10. Lampiran B — Detail temuan Lighthouse

${lighthouses.map((l) => `### ${l.page} (${l.role})\n\n${(l.failures ?? []).map((f: any) => `- **${f.title}** — ${clipText(f.description, 300)}`).join("\n") || "Tidak ada temuan."}`).join("\n\n")}

## 11. Penutup

Laporan ini merangkum audit lokal menyeluruh pada seluruh peran FaceAttend. Dua bug fungsional ditemukan dan diperbaiki saat audit; temuan aksesibilitas (label form, kontras warna, nama tombol) masih terbuka dan menjadi prioritas perbaikan berikutnya.

| Tingkat | Jumlah temuan | ID |
|---|---|---|
${findingRecap.map((r) => `| ${r.level} | ${r.count} | ${r.ids || "-"} |`).join("\n")}

| Peran | Nama | Tanggal |
|---|---|---|
| Disusun oleh | Tim QA Internal FaceAttend | ${DATE} |
| Diperiksa oleh | — | — |
| Disetujui oleh | — | — |

---
Dihasilkan otomatis oleh prosedur audit lokal FaceAttend. Data mentah: \`reports/audit-data-2026-12-11.json\`.
`;

await Bun.write(MD_PATH, md);
await Bun.write(JSON_PATH, JSON.stringify({ summary, findings, pages: audits, lighthouse: lighthouses }, null, 2));

/* --------------------------------- PDF ----------------------------------- */
const COLORS = {
  dark: "#0f172a", brand: "#4f46e5", slate: "#334155", muted: "#64748b",
  light: "#f1f5f9", border: "#e2e8f0", danger: "#b91c1c", warning: "#b45309",
  success: "#047857", white: "#ffffff",
};

function makePdf(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true, info: { Title: "Laporan Audit Laman FaceAttend", Author: "FaceAttend Audit" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const W = doc.page.width - 80;
    const bottom = () => doc.page.height - 40 - 24;
    const ensure = (h: number) => { if (doc.y + h > bottom()) doc.addPage(); };

    const h1 = (text: string) => { ensure(40); doc.x = doc.page.margins.left; doc.moveDown(0.4); doc.fillColor(COLORS.dark).font("Helvetica-Bold").fontSize(16).text(text, { width: W }); doc.moveDown(0.4); };
    const h2 = (text: string) => { ensure(30); doc.x = doc.page.margins.left; doc.moveDown(0.3); doc.fillColor(COLORS.brand).font("Helvetica-Bold").fontSize(11).text(text, { width: W }); doc.moveDown(0.25); };
    const p = (text: string, opts: any = {}) => { doc.x = doc.page.margins.left; doc.fillColor(opts.color ?? COLORS.slate).font(opts.bold ? "Helvetica-Bold" : "Helvetica").fontSize(opts.size ?? 9).text(text, { width: W, ...opts }); doc.moveDown(0.25); };
    const bullet = (text: string) => { doc.x = doc.page.margins.left; doc.fillColor(COLORS.slate).font("Helvetica").fontSize(9).text(`- ${text}`, { width: W, indent: 8 }); doc.moveDown(0.1); };

    function table(headers: string[], rows: string[][], widths: number[], fontSize = 7.5) {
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
        const h = Math.max(16, ...heights);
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
      doc.moveDown(0.5);
    }

    // Cover
    doc.rect(0, 0, doc.page.width, doc.page.height).fill(COLORS.dark);
    doc.fillColor(COLORS.white).font("Helvetica-Bold").fontSize(25).text("LAPORAN AUDIT LAMAN", 50, 160, { width: doc.page.width - 100 });
    doc.font("Helvetica").fontSize(15).fillColor("#c7d2fe").text("FaceAttend — Presensi Face ID", 50, 195);
    doc.moveDown(1.5);
    doc.fontSize(10).fillColor("#cbd5e1").text(`Tanggal audit: ${DATE}`, 50, 270);
    doc.text(`Lingkungan: Lokal (web ${data.base_url}, API ${data.api_url})`, 50, 288);
    doc.text(`Cakupan: ${audits.length} pemeriksaan halaman / semua peran`, 50, 306);
    doc.text("Metode: Chromium otomatis, Lighthouse, console/network, E2E", 50, 324);
    doc.rect(50, 370, 210, 70).fill(COLORS.brand);
    doc.fillColor(COLORS.white).font("Helvetica-Bold").fontSize(26).text(`${loaded}/${audits.length}`, 62, 386);
    doc.font("Helvetica").fontSize(9).text("halaman berhasil dimuat", 62, 416);
    doc.rect(280, 370, 210, 70).fill("#1e293b");
    doc.fillColor(COLORS.white).font("Helvetica-Bold").fontSize(26).text(`${summary.lighthouse.accessibility_avg}`, 292, 386);
    doc.font("Helvetica").fontSize(9).text("rata-rata skor Accessibility", 292, 416);
    doc.fontSize(8).fillColor("#94a3b8").text("Dihasilkan otomatis oleh prosedur audit lokal.", 50, 780, { width: doc.page.width - 100 });
    doc.addPage();

    // Summary
    h1("1. Ringkasan Eksekutif");
    p(`Audit mencakup ${audits.length} pemeriksaan halaman pada semua peran: publik, employee, security, manager, HRD, dan Super Admin. Seluruh halaman berhasil dimuat setelah dua bug fungsional (Privasi & Data, self-enrollment Security) diperbaiki saat audit.`);
    const kpis: [string, string][] = [
      ["Halaman dimuat", `${loaded}/${audits.length}`],
      ["Halaman error", String(errorPages.length)],
      ["Error console tak terduga", String(pagesWithConsole.length)],
      ["Request jaringan gagal tak terduga", String(pagesWithNetwork.length)],
      ["Kontrol form tanpa label", `${unlabeledTotal} (${unlabeledPages.length} halaman)`],
      ["Overflow horizontal", String(overflowPages.length)],
      ["Gambar rusak", String(brokenImagePages.length)],
      ["Rata-rata render (dev)", `${avgLoad} ms`],
      ["Lighthouse Accessibility", summary.lighthouse.accessibility_avg],
      ["Lighthouse Best Practices", summary.lighthouse.best_practices_avg],
      ["Lighthouse SEO", summary.lighthouse.seo_avg],
    ];
    table(["Metrik", "Hasil"], kpis, [260, W - 260], 8);
    p("Temuan utama: aksesibilitas form (label tidak terasosiasi) dan kontras warna. Temuan fungsional kritis (Privasi 404) sudah diperbaiki.", { bold: true });
    h2("Cakupan per Peran");
    table(
      ["Peran", "Halaman", "Dimuat", "Tanpa label"],
      [
        ...roleCoverage.map((r) => [r.role, String(r.pages), `${r.ok}/${r.pages}`, String(r.unlabeled)]),
        ["Total", String(audits.length), `${roleCoverage.reduce((a, r) => a + r.ok, 0)}/${audits.length}`, String(unlabeledTotal)],
      ],
      [150, 100, 100, W - 400],
      8,
    );

    h1("2. Metodologi");
    bullet("Menjalankan API (8787) dan web (5173) secara lokal.");
    bullet("Login sebagai tiap peran, membuka halaman dengan reload penuh.");
    bullet("Merekam console error, request 4xx/5xx, gambar rusak, overflow, dan kontrol tanpa label.");
    bullet("Lighthouse pada Login, Beranda Karyawan, Laporan HRD, dan Role & Hak Akses.");
    bullet("Menggabungkan hasil E2E keamanan: 26 lulus, 2 dilewati.");

    h1("3. Temuan & Rekomendasi");
    table(
      ["ID", "Tingkat", "Halaman", "Temuan", "Rekomendasi", "Status"],
      findings.map((f) => [f.id, f.severity, f.page, f.finding, f.recommendation, f.status]),
      [28, 42, 62, 150, 160, 58],
      7,
    );

    h1("4. Hasil per Halaman");
    table(
      ["Peran", "Halaman", "Status", "Console", "Network", "Label", "Overflow", "Gambar", "ms"],
      pageRows.map((r) => [r.role, r.path, r.status, r.console, r.network, r.unlabeled, r.overflow, r.images, r.ms]),
      [48, 92, 38, 42, 42, 34, 42, 38, 30],
      7,
    );

    h1("5. Skor Lighthouse");
    table(
      ["Halaman", "Peran", "A11y", "BP", "SEO", "Temuan utama"],
      lighthouses.map((l) => {
        const s = (id: string) => pct(l.scores?.find((x: any) => x.id === id)?.score);
        return [l.page, l.role, s("accessibility"), s("best-practices"), s("seo"), (l.failures ?? []).map((f: any) => f.title).slice(0, 3).join("; ")];
      }),
      [58, 58, 34, 30, 30, W - 210],
      7.5,
    );

    h1("6. Perbaikan Saat Audit");
    bullet("Router privacy didaftarkan: GET /api/privacy/requests tidak lagi 404.");
    bullet("MyPrivacy memakai Promise.allSettled agar kegagalan satu endpoint tidak mengosongkan halaman.");
    bullet("Endpoint status enrollment menerima peran Security sehingga self-enrollment berjalan.");
    bullet("robots.txt ditambahkan; SEO login naik 80 -> 100.");
    bullet("Landmark main pada login; Accessibility login naik 88 -> 90.");

    h1("7. Keterbatasan");
    bullet("Lighthouse tidak menjalankan benchmark performa perangkat nyata.");
    bullet("Uji kamera/liveness tidak dapat diselesaikan otomatis tanpa kamera fisik.");
    bullet("Modal/dialog dan halaman detail individual tidak dibuka satu per satu; alur API utamanya diuji E2E.");
    bullet("Pemeriksaan aksesibilitas memakai Lighthouse, bukan audit manual screen reader.");
    bullet("Kiosk offline/HMAC dan restore backup diuji terpisah/manual.");
    bullet("PAD tersertifikasi belum terpasang; replay video masih mungkin.");

    h1("8. Rekomendasi Prioritas");
    bullet("Perbaiki asosiasi label form pada Field/PasswordInput.");
    bullet("Naikkan kontras warna ke WCAG AA 4.5:1.");
    bullet("Tambahkan aria-label pada tombol ikon di Role & Hak Akses.");
    bullet("Masukkan uji aksesibilitas (axe/Lighthouse) ke bun run test:all.");
    bullet("Siapkan data demo/pilot yang realistis.");
    bullet("Integrasikan PAD/native untuk klaim anti-spoof.");

    h1("9. Lampiran A - Cuplikan Halaman");
    table(
      ["Peran", "Halaman", "Cuplikan isi"],
      audits.map((r) => [r.role, r.path, pdfText(r.snippet, 120)]),
      [52, 98, W - 150],
      6.5,
    );

    h1("10. Lampiran B - Detail Temuan Lighthouse");
    for (const l of lighthouses) {
      h2(`${l.page} (${l.role})`);
      const failures = l.failures ?? [];
      if (!failures.length) bullet("Tidak ada temuan.");
      for (const f of failures) p(`${f.title} - ${clipText(f.description, 260)}`, { size: 8 });
    }

    h1("11. Penutup");
    p("Laporan ini merangkum audit lokal menyeluruh pada seluruh peran FaceAttend. Dua bug fungsional ditemukan dan diperbaiki saat audit; temuan aksesibilitas (label form, kontras warna, nama tombol) masih terbuka dan menjadi prioritas perbaikan berikutnya.");
    table(
      ["Tingkat", "Jumlah", "ID Temuan"],
      findingRecap.map((r) => [r.level, String(r.count), r.ids || "-"]),
      [90, 70, W - 160],
      8,
    );
    table(
      ["Peran", "Nama", "Tanggal"],
      [
        ["Disusun oleh", "Tim QA Internal FaceAttend", DATE],
        ["Diperiksa oleh", "-", "-"],
        ["Disetujui oleh", "-", "-"],
      ],
      [110, 230, W - 340],
      8,
    );
    p("Dihasilkan otomatis oleh prosedur audit lokal FaceAttend. Data mentah: reports/audit-data-2026-12-11.json", { size: 8, color: COLORS.muted });

    // Footer (hindari PDFKit menambah halaman baru karena posisi di bawah margin)
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      if (i === 0) continue;
      const oldBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.fillColor("#94a3b8").font("Helvetica").fontSize(7.5)
        .text(`Laporan Audit FaceAttend - ${DATE}`, 40, doc.page.height - 24, { width: 250, lineBreak: false })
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
