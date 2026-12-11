# FaceAttend — Aplikasi Absensi Berbasis Scan Wajah

Implementasi MVP dari `PRD.md`: absensi check-in/check-out dengan pengenalan wajah **on-device**, liveness detection, geofencing, kiosk **offline-first**, dashboard HRD/Manager, izin/cuti, laporan siap-payroll, dan audit log sesuai UU PDP No. 27/2022.

> **Status:** MVP demo/pilot. Model & threshold wajib dikalibrasi dengan data nyata sebelum produksi (lihat [Catatan produksi](#catatan-produksi--limitasi)).

---

## 1. Fitur Utama

| Modul | Ringkasan | PRD |
|---|---|---|
| Enrollment wajah | Consent eksplisit → 5 pose + quality gate + liveness → embedding 128-d terenkripsi AES-256-GCM, deteksi duplikasi | FR-ENR |
| Absensi | Mobile **1:1** + geofence; Kiosk **1:N** on-device; anti-duplikat; status otomatis (tepat waktu/terlambat/pulang cepat/lembur/alpa) | FR-ATT |
| Liveness & anti-spoofing | Passive heuristik (multi-frame, moiré/tekstur, glare) + active challenge acak (kedip/tengok); skor tersimpan di log | FR-LIV |
| Geofencing | Radius per lokasi, akurasi GPS, mock-location heuristics, tugas luar (field assignment), policy strict/flexible | FR-GEO |
| Dashboard & laporan | Dashboard real-time (SSE), rekap harian/bulanan, keterlambatan, lembur, alpa, siap-payroll; export CSV/XLSX/PDF (async untuk data besar) | FR-DSH |
| Kiosk offline | Cache template terenkripsi di IndexedDB, antrean persisten, sync HMAC-signed + idempotency key, deteksi jam menyimpang, delta down-sync | FR-OFF |
| Izin & cuti | Pengajuan izin/cuti/sakit/koreksi, approval multi-level Manager → HRD, saldo cuti | FR-LVE |
| Privasi | Portal consent, hak akses/koreksi/hapus data, retensi otomatis, audit log append-only | NFR-SEC |

## 2. Menjalankan

Prasyarat: **Bun ≥ 1.1** (tidak butuh Node/PHP/Docker/PostgreSQL untuk demo).

```bash
bun install            # pasang dependensi web (server zero-dependency)
bun run seed           # buat database demo + data 16 karyawan (idempoten)
bun run build          # build dashboard/kiosk/mobile ke web/dist
bun run start          # jalankan server di http://localhost:8787
```

Mode pengembangan (hot reload):

```bash
bun run dev:server     # API di :8787
bun run dev:web        # Vite dev server di :5173 (proxy /api → :8787)
```

Test backend:

```bash
bun test server/tests   # 53 test: geofence, status absensi, kripto, RBAC, export, dll.
bun run e2e             # uji fraud/keamanan end-to-end (server terisolasi)
bun run test:all        # typecheck + unit + build + E2E, simpan laporan
```

Laporan otomatis disimpan di `reports/test-report-<waktu>.md` dan `.json`.

### Menjalankan untuk produksi

```bash
NODE_ENV=production \
JWT_SECRET="$(openssl rand -base64 48)" \
BIOMETRIC_MASTER_KEY="$(openssl rand -base64 32)" \
BOOTSTRAP_ADMIN_EMAIL="admin@perusahaan.co.id" \
BOOTSTRAP_ADMIN_PASSWORD="password-kuat-minimal-12-karakter" \
bun run start
```

- Panel akun demo otomatis **hilang** di build produksi.
- Seed demo **tidak** berjalan di produksi; Super Admin pertama dibuat dari `BOOTSTRAP_ADMIN_*`.
- Aplikasi menolak start bila `JWT_SECRET`/`BIOMETRIC_MASTER_KEY` kosong.
- Berkas upload hanya bisa diakses lewat URL bertanda tangan (kedaluwarsa 24 jam).
- Surat digital dapat diunduh sebagai **PDF ber-QR**; set `APP_PUBLIC_URL` agar QR mengarah ke domain produksi.
- Scan mobile wajib menyertakan **bukti frame** (`require_liveness_evidence=1`).
- Login terkunci sementara setelah 5 kali gagal (dapat diubah di Pengaturan → Keamanan Akun).
- Fitur MFA dinonaktifkan dari antarmuka; email akun dapat diubah oleh Super Admin di menu **Pengguna → Ubah Email**.
- Scan mobile memakai tantangan liveness sekali pakai dari server (anti replay).
- Backups database otomatis harian di `data/backups` (retensi default 14 hari).
- Health check: `GET /api/health`.
- Jika API dipanggil dari domain lain, set `ALLOWED_ORIGINS=https://domain-anda`.
- Di belakang reverse proxy, set `TRUST_PROXY=1` agar IP klien dibaca dari `X-Forwarded-For`.

### Akun demo (password: `demo1234`)

| Email | Peran |
|---|---|
| `superadmin@demo.local` | Super Admin (IT) — perangkat, threshold, audit |
| `sari@demo.local` | HRD/Admin — enrollment, rekap, persetujuan final |
| `andi@demo.local` / `maya@demo.local` | Manager Produksi / Marketing |
| `rina@demo.local` | Karyawan (Marketing) |

### Halaman penting

| URL | Fungsi |
|---|---|
| `/` | Dashboard (Manager/HRD/Super Admin) |
| `/#/attend` | Absen mobile (login karyawan) — 1:1 + GPS + liveness |
| `/#/kiosk` | Kiosk mode (perangkat) — 1:N, offline queue |
| `/#/enrollment` | Enrollment terpandu (HRD memilih karyawan; `?self=1` untuk mandiri) |
| `/#/leaves` | Antrean persetujuan izin/cuti |
| `/#/reports` | Laporan + export |

## 3. Alur Coba Cepat

1. **HRD:** login `sari@demo.local` → *Enrollment Wajah* → pilih karyawan belum terdaftar (mis. Slamet) → setujui consent → ikuti 5 pose → template aktif.
2. **Kiosk:** login superadmin → *Perangkat Kiosk* → *Perangkat Baru* (nama + lokasi) → salin kode → buka `/#/kiosk` (browser/perangkat lain) → masukkan kode → kiosk siap. Hadapkan wajah yang terdaftar.
3. **Offline:** di halaman kiosk, matikan jaringan (DevTools → Network → Offline) → scan wajah → hasil tampil "Tersimpan offline" + antrean bertambah → nyalakan jaringan → tunggu ≤ 15 detik → log tersinkron otomatis.
4. **Mobile:** login `rina@demo.local` → *Absen Saya* → izinkan kamera & lokasi → scan (tantangan liveness muncul) → hasil check-in + status.
5. **Manager:** login `andi@demo.local` → dashboard tim, monitor absensi, setujui cuti L1.
6. **Payroll:** login `sari@demo.local` → *Laporan* → tab *Siap-Payroll* → export XLSX/PDF/CSV.

## 4. Struktur Monorepo

```
server/            API Bun + SQLite (zero-dependency)
  src/db/          schema.sql, migrasi, seed
  src/lib/         crypto (AES-GCM/JWT/TOTP/HMAC), geofence, status absensi, recap,
                   xlsx/pdf/zip writer, SSE, RBAC, rate limit
  src/routes/      auth, employees, enrollment, attendance, kiosk, sync, devices,
                   shifts, locations, leaves, reports, dashboard, audit, settings, privacy
  src/jobs/        retensi otomatis
  tests/           33 test logika bisnis
web/               React 19 + Vite + Tailwind 4
  src/lib/face.ts          face-api.js: deteksi, embedding, quality, liveness, matching
  src/lib/offline.ts       IndexedDB terenkripsi + antrean + HMAC sync
  src/lib/useFaceCamera    loop kamera + deteksi
  src/pages/               dashboard, kiosk, attend, enrollment, admin CRUD, laporan
  public/models/face-api   model (tiny detector, landmark68, recognition) — offline-ready
  public/vendor/face-api.min.js
docs/              ARCHITECTURE.md, API.md, TRACEABILITY.md, RUNBOOK.md
data/              database, upload, secret (auto-generate, jangan di-commit)
```

## 5. Catatan Produksi & Limitasi

- **Threshold** `match_threshold_cosine` (default **0.90**; zona abu-abu 0.85) dikalibrasi awal dari pengukuran nyata: wajah sama antar-frame 0.89–0.95, antar-orang 0.77–0.88, sehingga 0.82 terlalu rendah (foto orang lain bisa lolos). Wajib dikalibrasi ulang dengan data pilot untuk FAR ≤ 0.1% / FRR ≤ 3% (NFR-ACC-01). Konversi ke euclidean face-api: `d = √(2 − 2·cos)`.
- **Liveness** saat ini kombinasi heuristik (multi-frame, analisis spektral moiré, glare, mikromotion) + active challenge. Default `liveness_mode=passive`: absen mobile **tanpa tantangan kedip/tengok** (lebih cepat); ubah ke `passive+active` via Pengaturan untuk mode ketat. Kiosk tetap meminta tantangan hanya saat skor liveness mencurigakan. Untuk target APCER ≤ 1% (FR-LIV-03) ganti dengan model PAD terlatih (MiniFASNet/DeepPixBiS) — antarmuka `passiveLivenessScore()` sudah disiapkan sebagai titik integrasi.
- **Deteksi mock location** di browser terbatas (akurasi/timestamp/webdriver); aplikasi Android native wajib memakai `isFromMockProvider` + Play Integrity (FR-LIV-04). Field `integrity_failed`/`is_mock_location` sudah mengalir ke log & anomali.
- **Kunci enkripsi** di demo dibuat otomatis di `data/.secrets.json`. Produksi: gunakan KMS/secret manager (`BIOMETRIC_MASTER_KEY`, `JWT_SECRET`) dan rotasi kunci (NFR-SEC-01).
- **Format gambar:** semua tangkapan kamera (foto referensi enrollment, foto profil, bukti scan) dikonversi ke **WebP** di sisi klien (~25% lebih kecil dari JPEG) dengan fallback otomatis ke JPEG bila browser tidak mendukung enkode WebP. Lampiran izin menerima gambar apa adanya (WebP/JPEG/PNG/PDF).
- **Kiosk PWA** menyimpan signing secret di IndexedDB (terbaik yang tersedia di browser). Untuk keamanan setara Android Keystore gunakan kiosk native.
- **SQLite** cukup untuk pilot 1–3 lokasi. Migrasi PostgreSQL + pgvector didokumentasikan di `docs/ARCHITECTURE.md`.
- **Email/push notification** belum terpasang; notifikasi in-app tersedia (FR-DSH-11 sebagian). Integrasi FCM/SMTP ada di roadmap.
- **Model lisensi:** `@vladmandic/face-api` (MIT) untuk demo; verifikasi lisensi bobot model sebelum komersial (lihat PRD §8.3).

## 6. Dokumentasi Lain

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — arsitektur, alur data, keamanan, skema DB, jalur produksi.
- [`docs/API.md`](docs/API.md) — daftar endpoint + contoh.
- [`docs/TRACEABILITY.md`](docs/TRACEABILITY.md) — pemetaan requirement PRD → implementasi → status.
- [`docs/RUNBOOK.md`](docs/RUNBOOK.md) — operasional: backup, retensi, insiden perangkat, tuning threshold.
