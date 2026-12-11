# Analisis Fitur & Prioritas Perbaikan
## Presensi Face ID — PT Amarilys Karisma Gemilang

| Properti | Nilai |
|---|---|
| Tanggal | 10 Desember 2026 |
| Cakupan | Seluruh modul server & web (∓6.200 baris server, ∓10.000 baris web, 31 halaman) |
| Metode | Audit kode, uji alur, telaah dokumen PRD/traceability |
| Status dokumen | Analisis, bukan implementasi |

---

## 1. Ringkasan kondisi

Project ini sudah **jauh di atas MVP**: bukan hanya scan wajah, tetapi sudah mencakup persetujuan berjenjang, surat digital, kiosk offline, laporan, dan pemisahan tugas.

### Yang sudah kuat

| Area | Kondisi |
|---|---|
| Absensi wajah | 1:1 mobile + 1:N kiosk, geofence, anti-duplikat, status otomatis, koreksi |
| Enrollment | Consent biometrik, 5 pose, quality gate, deteksi duplikat, template AES-256-GCM |
| RBAC | 5 peran, matriks izin per peran, scope data (self/divisi/semua), SoD HRD |
| Persetujuan | Izin / tidak berangkat / cuti / sakit / koreksi, alur Atasan → Security → HRD |
| Surat digital | Nomor unik, halaman verifikasi, pencabutan, audit |
| Kiosk offline | Cache template terenkripsi, antrean persisten, sync HMAC, remote wipe |
| Laporan | Harian (termasuk rentang tanggal), bulanan, terlambat, lembur, alpa, payroll; CSV/XLSX/PDF/ZIP |
| Audit | Append-only via trigger SQLite, tidak dihapus saat reset |
| Retensi | Bukti scan, template resign, file export dibersihkan otomatis |

### Skor kesiapan (perkiraan)

| Area | Kesiapan | Catatan |
|---|---|---|
| Fungsi inti absensi | 85% | Solid; performa perlu diuji pada data besar |
| Keamanan & privasi | 55% | Beberapa blocker produksi (lihat P0) |
| Persetujuan & surat | 75% | Surat belum PDF/QR; beberapa jenis belum tampil di Gate |
| Laporan | 80% | Lengkap; performa & kustomisasi bulanan terbatas |
| UI/UX | 70% | Bersih; belum ada error boundary/code splitting |
| Testing & CI | 35% | 49 unit test, tanpa API/E2E, tanpa CI |
| Operasional | 55% | Backup manual, tanpa health check/monitoring |

---

## 2. P0 — WAJIB diperbaiki sebelum produksi

### P0-1. Akun demo & password demo tampil di halaman login
**Bukti:** `web/src/pages/Login.tsx:8-14, 94-105` menampilkan tombol akun demo dan mengisi password `demo1234`.

**Risiko:** siapa pun yang membuka aplikasi melihat kredensial Super Admin/HRD. Jika database masih berisi seed demo, sistem bisa diambil alih sepenuhnya.

**Perbaikan:**
- Tampilkan panel demo hanya jika `import.meta.env.DEV` atau flag `VITE_DEMO_MODE=1`.
- Hapus akun demo dari seed produksi.
- Paksa ganti password pada login pertama.

### P0-2. Seed demo otomatis & reset data membuat ulang akun demo
**Bukti:** `server/src/index.ts:40-43` menjalankan `seed()` bila tabel `users` kosong. `POST /api/admin/reset-data` juga memanggil `seed()` (`server/src/routes/admin.ts`).

**Risiko:** deploy baru langsung berisi akun `superadmin@demo.local / demo1234`.

**Perbaikan:**
- Gate dengan `ALLOW_DEMO_SEED=1` (default mati) atau `NODE_ENV !== "production"`.
- Ganti dengan **setup wizard** pembuatan Super Admin pertama.
- Reset data produksi tidak boleh reseed demo.

### P0-3. File upload dapat diakses publik tanpa login
**Bukti:** `server/src/index.ts:125-128` menyajikan seluruh `/uploads/*` tanpa autentikasi. Isinya: foto profil, thumbnail enrollment, lampiran izin, bukti scan, dan file export.

**Risiko:** kebocoran data biometrik/PII dan dokumen pribadi hanya dengan menebak URL.

**Perbaikan:**
- Hentikan penyajian langsung direktori upload.
- Sajikan lewat endpoint ber-otorisasi (`/api/files/:ref`) dengan cek peran/kepemilikan, atau signed URL berbatas waktu.
- Pisahkan aset publik (ikon/logo) dari berkas sensitif.

### P0-4. Fitur reset presensi “mode uji” masih aktif secara default
**Bukti:** `server/src/config.ts:82` → `allow_attendance_reset: "1"`; endpoint `POST /api/attendance/reset-own` (`server/src/routes/attendance.ts:345`).

**Risiko:** karyawan dapat menghapus presensi & log scan hari ini sendiri → menghilangkan bukti keterlambatan/ketidakhadiran.

**Perbaikan:**
- Default `0`.
- Hapus endpoint atau batasi hanya Super Admin + alasan + audit.
- Pastikan UI “Mode uji” tidak muncul di produksi.

### P0-5. Liveness & bukti tantangan sepenuhnya dari klien
**Bukti:** `server/src/routes/attendance.ts:210-224` menerima `liveness_score` dan `liveness_challenges` dari body; tidak ada tantangan sekali pakai dari server.

**Risiko:** video replay / manipulasi skor tetap lolos. Klaim “anti titip absen” belum bisa dijamin.

**Perbaikan:**
- Minimal: endpoint `POST /api/liveness/start` membuat token + aksi acak + kedaluwarsa; scan wajib menyertakan token.
- Simpan 3–5 frame bukti untuk sampling.
- Jangka panjang: PAD SDK tersertifikasi atau aplikasi native + Play Integrity/App Attest.

### P0-6. MFA belum diwajibkan untuk peran istimewa
**Bukti:** `server/src/routes/auth.ts:60-64` hanya meminta MFA bila user sudah mengaktifkannya. Tidak ada kebijakan wajib.

**Risiko:** akun Super Admin/HRD hanya dilindungi password.

**Perbaikan:**
- Wajibkan MFA untuk `superadmin` & `hrd` (setting `require_mfa_privileged=1`).
- Sediakan recovery code dan alur reset MFA oleh Super Admin lain.

> **Keputusan 10 Des 2026:** MFA dinonaktifkan/dihapus dari antarmuka sesuai permintaan. Backend dibiarkan dorman (tidak diwajibkan); keamanan akun mengandalkan lockout login, password, dan audit.

### P0-7. Tidak ada lockout login per akun
**Bukti:** `server/src/routes/auth.ts:46-68`; rate limit hanya per IP (`server/src/lib/ratelimit.ts`).

**Risiko:** brute force dari banyak IP; akun tanpa perlindungan.

**Perbaikan:**
- Hitung gagal login per email, backoff eksponensial, lockout sementara, notifikasi ke pemilik.
- Catat `failed_login_count`/`locked_until` di tabel users.

### P0-8. CORS `*` dan tidak ada security header
**Bukti:** `server/src/index.ts:55-60`; tidak ada CSP/HSTS/X-Frame-Options/nosniff di respons.

**Risiko:** halaman rentan clickjacking; token di localStorage (`web/src/lib/api.ts:26-38`) mudah dicuri bila ada XSS.

**Perbaikan:**
- Batasi origin ke domain resmi.
- Tambahkan `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options/frame-ancestors`, HSTS.
- Pertimbangkan refresh token di cookie `HttpOnly` + `SameSite`.

### P0-9. Secret auto-generate saat env kosong
**Bukti:** `server/src/config.ts:23-34` membuat JWT/master key acak dan menyimpannya ke `data/.secrets.json`.

**Risiko:** tanpa sengaja dipakai di produksi; kehilangan file = seluruh template wajah tidak bisa didekripsi.

**Perbaikan:**
- Gagal start di produksi bila `JWT_SECRET`/`BIOMETRIC_MASTER_KEY` tidak diset.
- Dokumentasikan rotasi kunci & backup kunci terpisah.

### P0-10. Verifikasi surat publik memakai kode berurutan
**Bukti:** nomor surat `IZN/AKG/2026/000001` (`server/src/lib/permits.ts`); `qr_token` dibuat (`server/src/routes/permits.ts:61`) tetapi **tidak pernah dipakai**. Endpoint publik tidak memakai token acak.

**Risiko:** kode bisa ditebak/Enumerasi untuk melihat status izin & nama (walau disamarkan).

**Perbaikan:**
- QR berisi token acak bertanda tangan (HMAC) yang tidak bisa ditebak.
- Verifikasi berdasarkan token; kode manusia hanya untuk internal.
- Rate limit + audit sudah ada, pertahankan.

---

## 3. P1 — Penting (integritas, performa, operasional)

### P1-1. Pencocokan wajah mendekripsi SEMUA template, dua kali per scan
**Bukti:** `server/src/routes/helpers.ts:76-101` mendekripsi setiap template; `attendance.ts:141 & 146` memanggil dua kali (1:1 + silang 1:N).

**Dampak:** 1.000 karyawan × 5 template = 5.000 dekripsi per scan (10.000 untuk dua panggilan). Akan lambat dan mahal.

**Perbaikan:** cache embedding terdekripsi di memori dengan versi/TTL, indeks vektor, atau matcher native; hindari panggilan ganda.

### P1-2. Laporan berat untuk data besar
**Bukti:** `server/src/routes/reports.ts` + `server/src/lib/recap.ts:25-70` — `dailyRow()` melakukan beberapa query per karyawan per hari; payroll/rentang mengulang untuk setiap tanggal.

**Dampak:** laporan 92 hari × ratusan karyawan bisa memakan waktu lama dan memblokir event loop (SQLite sinkron).

**Perbaikan:** agregasi SQL, cache rekap harian, batasi rentang, proses async untuk laporan besar.

### P1-3. “Tidak Berangkat” belum tampil di Gate
**Bukti:** `server/src/routes/gate.ts:23 & 44` hanya memfilter `izin, cuti, sakit`.

**Dampak:** Security tidak melihat pengajuan “Tidak Berangkat” di halaman Gate. Saat ini masih bisa diproses dari menu **Persetujuan Izin**, tetapi tampilan Gate belum konsisten dengan kebijakan “semua jenis melewati Security”.

**Perbaikan:** tambahkan `tidak_berangkat` pada antrean (dan daftar hari ini bila memang perlu ditampilkan di gate).

### P1-4. Belum ada payroll lock / penutupan periode
**Bukti:** override dan koreksi dapat mengubah log lama kapan saja.

**Dampak:** angka gaji yang sudah dibayar bisa berubah tanpa jejak prosedural.

**Perbaikan:** kunci periode (bulan), buka kunci hanya dengan persetujuan + audit, tandai log `locked_at`.

### P1-5. SPL (Surat Perintah Lembur) belum ada
Lembur saat ini dihitung otomatis dari check-out. PRD persetujuan digital fase 3 (SPL + pencocokan lembur aktual) belum diimplementasikan.

### P1-6. Surat digital belum berupa PDF/QR image
Saat ini berbentuk kode + halaman verifikasi. Belum ada unduhan PDF resmi, QR image, dan tanda tangan digital.

### P1-7. Perhitungan cuti memakai hari kalender
**Bukti:** `daysBetween(start, end)` menghitung semua hari, termasuk Sabtu/Minggu/libur.

**Dampak:** cuti Jumat–Senin dihitung 4 hari. Kebijakan perusahaan bisa berbeda.

**Perbaikan:** hitung hari kerja efektif (kecualikan akhir pekan & libur), tambah carry-over/expiry.

### P1-8. Skema DB dimigrasi ad-hoc
**Bukti:** `server/src/db/index.ts:17-30` berisi daftar `ALTER TABLE` manual; `RESET_TABLES` punya duplikat (`server/src/routes/admin.ts:88-94`).

**Dampak:** upgrade produksi rawan; tidak ada versi migrasi/rollback.

**Perbaikan:** tabel `schema_migrations`, migrasi bernomor, uji upgrade dari salinan DB.

### P1-9. Tidak ada health check & monitoring
Tidak ada `GET /api/health`. RUNBOOK menyarankan memakai endpoint login sebagai health check (tidak ideal).

**Perbaikan:** `/api/health` (DB, disk, job retensi), structured log, alert error rate.

### P1-10. Backup masih manual
RUNBOOK tersedia, tetapi tidak ada backup terjadwal, verifikasi restore, atau retensi backup.

### P1-11. Rate limit in-memory per IP
Reset saat restart, tidak cocok multi-instance, dan satu IP kantor bisa memblokir banyak karyawan.

**Perbaikan:** kunci per akun + perangkat, penyimpanan persisten/Redis bila multi-instance.

### P1-12. Perubahan peran tertunda hingga token diperbarui
Access token berlaku 15 menit dan memuat role. Perubahan peran baru berlaku setelah refresh.

**Perbaikan:** cek role dari DB setiap request (sudah mungkin), atau perpendek TTL + UI “sesi aktif”.

### P1-13. Audit log belum tamper-evident
Trigger SQLite mencegah UPDATE/DELETE via SQL, tetapi akses langsung ke file DB bisa mengubahnya.

**Perbaikan:** hash chain (`prev_hash` + HMAC) dan pengiriman log ke penyimpanan terpisah.

### P1-14. Data demo: 10 Desember 2026 tercatat libur
Semua laporan hari itu menampilkan “Libur”. Bukan bug laporan, tetapi membingungkan saat uji.

**Perbaikan:** hapus/ubah data libur demo; tambahkan indikator “hari libur” di dashboard.

### P1-15. Validasi berkas & signature
- Lampiran izin menerima PDF hingga 3 MB tanpa pemindaian malware.
- Perbandingan HMAC sync memakai `!==` (tidak timing-safe) — `server/src/routes/sync.ts:20`.

---

## 4. P2 — UX & frontend

1. **Belum ada error boundary** (`web/src/main.tsx`): satu error di halaman membuat aplikasi kosong. Tambahkan `ErrorBoundary` + halaman pemulihan.
2. **Bundle tunggal 607 KB** (154 KB gzip): belum ada `React.lazy`/code splitting per halaman. Halaman kamera & face-api sebaiknya dimuat terpisah.
3. **Dashboard kosong saat hari libur**: semua angka 0 tanpa penjelasan; tambahkan banner “Hari libur: …”.
4. **Laporan bulanan belum bisa rentang kustom**; hanya bulan kalender.
5. **Aksesibilitas**: label form belum terhubung `htmlFor/id`, status mengandalkan warna; perlu audit axe/Lighthouse.
6. **Service worker** memakai versi statis (`faceattend-v2`); pastikan strategi update aman saat deploy.
7. **Beberapa dropdown memuat hingga 500 karyawan** sekaligus; gunakan pencarian server-side saat data besar.

---

## 5. P3 — Testing, CI, dokumentasi

1. **Testing**: 49 unit test untuk logika inti, tetapi **belum ada** test API/route, test frontend, atau E2E. Prioritas: login/RBAC, scan absensi (dengan embedding mock), alur izin 3 tahap, isolasi data, export.
2. **Belum ada lint/format** (ESLint/Biome/Prettier) dan **belum ada CI** (typecheck + test + build per PR).
3. **Dokumentasi usang**:
   - README menyebut “33 test” (sekarang 47).
   - Threshold di RUNBOOK tertulis 0.82/0.88, kode memakai 0.90/0.94.
   - Enrollment kini Super Admin, bukan HRD.
   - Menu “Privasi & Data” sudah dihapus dari sidebar.
4. **Komentar/dead code**: `userQuery("u.email = ?")` tanpa parameter di `auth.ts:49`; duplikasi tabel reset.

---

## 6. Roadmap fitur (P4)

| Fitur | Manfaat | Estimasi |
|---|---|---|
| PAD SDK / aplikasi native | Menolak video replay & deepfake | 3–4 minggu + lisensi |
| Server-issued liveness challenge | Mencegah replay token | 3–5 hari |
| Surat digital PDF + QR image | Sesuai PRD paperless | 1 minggu |
| SPL & rekonsiliasi lembur | Lembur terkontrol | 2 minggu |
| Payroll lock & integrasi gaji | Mencegah perubahan pasca-bayar | 1–2 minggu |
| Tugas divisi (job desk + harian) | Kinerja per divisi | 2 minggu |
| Push/email notification | Approval lebih cepat | 1 minggu |
| Multi-PT deployment template | Skala perusahaan | 1–2 minggu |
| Session management (lihat/cabut sesi) | Keamanan akun | 3–5 hari |
| Backup otomatis + uji restore | Kepatuhan operasional | 3–5 hari |

---

## 7. Rencana eksekusi yang disarankan

### Minggu 1 — Tutup blocker produksi
1. Sembunyikan akun demo + matikan seed demo di produksi.
2. Set `allow_attendance_reset=0`; batasi endpoint reset.
3. Proteksi `/uploads` (auth/signed URL).
4. Tambah security header + batasi CORS.
5. Lockout login per akun + kebijakan password.
6. Fail-fast bila secret env kosong.

### Minggu 2 — Anti-fraud & surat
7. Lockout login per akun.
8. Server-issued liveness challenge + simpan bukti sampling.
9. Token acak bertanda tangan untuk verifikasi surat (QR).
10. Perbaiki Gate: tampilkan “Tidak Berangkat”.
11. Tambah test API untuk RBAC, approval, scan.

### Minggu 3–4 — Performa & integritas
12. Cache embedding + hilangkan pencocokan ganda.
13. Optimasi laporan (agregasi SQL/async).
14. Payroll lock + audit buka kunci.
15. Health check, monitoring, backup terjadwal.
16. Migrasi DB bernomor.

### Minggu 5–6 — UX & kualitas
17. Error boundary + code splitting.
18. Perbaiki manifest/encoding, aksesibilitas.
19. Lint + CI (typecheck/test/build).
20. Perbarui README/TRACEABILITY.

---

## 8. Checklist go-live

- [ ] Tidak ada akun demo & password demo di UI/database.
- [ ] `/uploads` tidak dapat diakses tanpa otorisasi.
- [ ] Reset presensi uji mati.
- [ ] Secret dari secret manager; backup kunci teruji.
- [ ] CORS & security header aktif.
- [ ] Liveness challenge dari server; bukti tersimpan.
- [ ] Lockout login & rate limit per akun.
- [ ] Payroll lock / prosedur perubahan data lama.
- [ ] Backup otomatis + uji restore.
- [ ] Health check & alert.
- [ ] Test API/E2E untuk alur kritis lulus.
- [ ] Dokumentasi & panduan pengguna diperbarui.
- [ ] Data libur/demo dibersihkan.

---

## 9. Kesimpulan

Fondasi produk sudah kuat: absensi wajah, persetujuan berjenjang, RBAC/SoD, kiosk offline, laporan, dan audit sudah berjalan. Yang menahan produksi bukan kekurangan fitur, melainkan **beberapa kontrol keamanan yang masih terbuka** (akun demo, upload publik, reset presensi, liveness) dan **kesiapan operasional** (performa, backup, monitoring, testing otomatis).

Jika P0 diselesaikan lebih dulu (sekitar 1–2 minggu), sistem sudah layak untuk pilot terbatas dengan pengawasan. Untuk produksi penuh, tambahkan PAD/native dan payroll lock.

---

## 10. Status implementasi Minggu 1

| Item P0 | Status | Catatan |
|---|---|---|
| P0-1 Panel akun demo | ✅ | Hanya tampil saat `DEV` / `VITE_DEMO_MODE=1`; build produksi tidak memuatnya |
| P0-2 Seed demo otomatis | ✅ | Di produksi diganti `BOOTSTRAP_ADMIN_*`; reset data tidak reseed di produksi |
| P0-3 `/uploads` publik | ✅ | Wajib URL bertanda tangan HMAC + kedaluwarsa; semua DTO memakai `fileUrl()` |
| P0-4 Reset presensi mode uji | ✅ | Default `0`; endpoint menolak `reset_disabled` |
| P0-6 MFA peran istimewa | ⏹️ | Dinonaktifkan dari UI sesuai permintaan; backend tidak diwajibkan |
| P0-8 CORS & security header | ✅ | CORS hanya via `ALLOWED_ORIGINS`; CSP/HSTS/nosniff/frame-ancestors aktif |
| P0-9 Secret auto-generate | ✅ | Produksi gagal start bila env secret kosong |

## 11. Status implementasi Minggu 2

| Item | Status | Catatan |
|---|---|---|
| Lockout login per akun | ✅ | `login_max_failures` / `login_lock_minutes`; 429 `account_locked`; audit |
| Liveness challenge dari server | ✅ | Token sekali pakai (`/api/liveness/start`), aksi acak, kedaluwarsa 90 dtk, terikat akun/perangkat |
| Bukti tantangan di log | ✅ | `liveness_challenge_id`, durasi, jumlah frame disimpan di `attendance_logs` |
| Token acak surat digital | ✅ | Verifikasi publik lewat `/api/permits/verify/:token`; kode surat butuh login |
| Gate menampilkan “Tidak Berangkat” | ✅ | Antrean & daftar hari ini menyertakan jenis tersebut |
| Rate limit tidak bisa dipalsukan | ✅ | `X-Forwarded-For` hanya dipercaya bila `TRUST_PROXY=1` |
| Unit test baru | ✅ | Lockout, liveness challenge, token surat; total **52 test** |

**Belum dikerjakan (dilanjutkan Minggu 3):** PAD/native, QR image/PDF surat, test API/E2E, payroll lock, performa face matching/laporan.

## 12. Status implementasi Minggu 3

| Item | Status | Catatan |
|---|---|---|
| Cache embedding + satu kali pencocokan | ✅ | Template didekripsi sekali lalu di-cache 30 dtk; 1:1 & silang 1:N dari satu hasil |
| Optimasi laporan | ✅ | Log per tanggal diambil sekali untuk semua karyawan; laporan payroll 100 hari ±268 ms |
| Kunci periode payroll | ✅ | HRD menutup, **Super Admin** membuka; blokir scan/override/review/izin/sync offline |
| Health check | ✅ | `GET /api/health` (DB, uptime, export, backup terakhir) |
| Backup otomatis | ✅ | Harian `data/backups`, retensi 14 hari, backup pertama 1 menit setelah start |
| Migrasi bernomor | ✅ | Tabel `schema_migrations` (`001-baseline`, `002-security-hardening`) |
| Unit test | ✅ | Kunci payroll dsb; total **53 test** |

**Catatan residual:** backup uploads masih manual; perubahan shift/hari libur pada periode terkunci belum diblokir; test API/E2E otomatis belum ada.

## 13. Status implementasi Minggu 4

| Item | Status | Catatan |
|---|---|---|
| Surat digital PDF + QR | ✅ | `GET /api/permits/:code/letter.pdf`; QR berisi URL token verifikasi; tombol unduh di Pengajuan & Surat Digital |
| Bukti frame wajah | ✅ | Wajib untuk scan mobile (`require_liveness_evidence`), disimpan, signed URL, tampil di Anomali |
| E2E fraud test | ✅ | `bun run e2e`: geofence, wajah orang lain, replay token, payroll lock, RBAC, upload, token surat |
| PAD tersertifikasi / native | ⏳ | **Belum**; dokumen integrasi & kontrak ada di `docs/PAD-INTEGRATION.md` |
| Uji fraud end-to-end | ✅ | 15 skenario lulus di server terisolasi |

**Sisa risiko utama:** video replay dengan tantangan baru dan deepfake tetap mungkin tanpa PAD SDK/native. Klaim “anti spoof” belum boleh dipakai.
