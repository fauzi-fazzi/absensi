# Runbook Operasional FaceAttend

## 1. Deployment Dasar

```bash
# Prasyarat: Bun >= 1.1
bun install
bun run build            # build web ke web/dist
NODE_ENV=production \
BIOMETRIC_MASTER_KEY=$(openssl rand -base64 32) \
JWT_SECRET=$(openssl rand -base64 48) \
BOOTSTRAP_ADMIN_EMAIL=admin@perusahaan.co.id \
BOOTSTRAP_ADMIN_PASSWORD='password-kuat-minimal-12-karakter' \
PORT=8787 bun run start
```

Catatan produksi:
- Seed demo **tidak** berjalan; Super Admin pertama dibuat dari `BOOTSTRAP_ADMIN_*` saat database kosong.
- Panel akun demo hilang dari build produksi.
- MFA dinonaktifkan dari antarmuka (backend tetap ada, tidak diwajibkan).
- Login terkunci sementara setelah beberapa kegagalan (Pengaturan → Keamanan Akun).
- Scan mobile memakai tantangan liveness sekali pakai dari server.
- Berkas upload hanya dapat diakses lewat URL bertanda tangan (kedaluwarsa 24 jam).
- Surat digital diunduh sebagai PDF ber-QR; set `APP_PUBLIC_URL` ke domain publik.
- CORS hanya same-origin; set `ALLOWED_ORIGINS` bila API dipakai lintas domain.
- Di belakang reverse proxy, set `TRUST_PROXY=1`.
- Jika ada akun `@demo.local` di database produksi, server menulis peringatan di log — hapus/nonaktifkan.
- Uji pra-rilis: `bun run e2e` (server terisolasi, tanpa mengganggu data produksi).

Produksi:
- Letakkan di belakang reverse proxy TLS (Nginx/Caddy) → wajib HTTPS untuk kamera & geolokasi.
- `data/` berisi DB + upload + secret: mount volume persisten, backup terpisah, akses 0600.
- Jalankan sebagai service (systemd `Restart=always`) atau container; health check `GET /api/auth/login` (405/400 menandakan server hidup).
- Set `BIOMETRIC_MASTER_KEY` & `JWT_SECRET` dari secret manager — **jangan** mengandalkan auto-generate demo.

## 2. Backup & Restore (NFR-SEC-13)

RPO ≤ 24 jam, RTO ≤ 4 jam.

Backup database berjalan otomatis:
- Job backup pertama **1 menit setelah server start**, lalu setiap **24 jam**.
- File: `data/backups/faceattend-YYYY-MM-DD.db` (SQLite `VACUUM INTO`, konsisten).
- Retensi: `backup_retention_days` (default 14 hari), diatur di Pengaturan.
- **Uploads tidak ikut** di backup otomatis — backup `data/uploads` secara terpisah.

```bash
# Backup manual (database)
sqlite3 data/faceattend.db ".backup 'backup/faceattend-$(date +%F).db'"
# atau jalankan job: lihat data/backups/
tar czf backup/uploads-$(date +%F).tgz data/uploads
```

Restore: hentikan server → ganti `data/faceattend.db` + `data/uploads` → start → verifikasi `GET /api/health` dan login HRD.
Uji restore berkala di staging (checklist go-live PRD §9.2).

Health check: `GET /api/health` → `{ status, database, uptime_sec, pending_exports, last_backup_at }`.

## 3. Retensi Otomatis

Job berjalan tiap jam (`server/src/jobs/retention.ts`):
- Bukti scan > `retention_scan_evidence_days` (default 60) → file dihapus, referensi dinull.
- Template karyawan `resigned` > `retention_template_resign_days` (default 30) → template dihapus permanen, audit dicatat.
- File export > 7 hari → dihapus.
- Nonce kedaluwarsa dibersihkan.

Ubah kebijakan via **Pengaturan** (Super Admin) atau `PUT /api/settings`. Audit log **tidak** dihapus otomatis (retensi ≥ 1 tahun, NFR-SEC-09).

## 4. Kalibrasi Threshold (Fase Pilot)

1. Kumpulkan ≥ 200 pasangan genuine (karyawan sama) & impostor (berbeda) dari data pilot — skor sudah tersimpan di `attendance_logs.match_score` dan `scan_attempts`.
2. Hitung distribusi; pilih `match_threshold_cosine` pada titik FAR target (≤ 0.1%), `gray_zone_low_cosine` ± 0.08 di bawahnya, `duplicate_threshold_cosine` (default 0.88) untuk deteksi dobel-enroll.
3. Evaluasi per segmen (gender/usia/hijab/kacamata) — NFR-ACC-05.
4. Terapkan via `PUT /api/settings` (langsung berlaku untuk scan online; kiosk mengambil saat bootstrap/heartbeat berikutnya).
5. Catat versi threshold di audit log dan dokumentasikan hasilnya.

Konversi: `cosine = 1 − euclidean²/2` (embedding ternormalisasi L2).

## 5. Manajemen Perangkat Kiosk

- **Registrasi:** Super Admin → Perangkat Kiosk → Perangkat Baru → salin kode (berlaku 15 menit) → masukkan di `/#/kiosk`.
- **Monitoring:** kolom online/last seen/antrean/kamera. Antrean besar & lama → cek konektivitas perangkat.
- **Cabut perangkat:** PATCH status `revoked` (token dihapus; perangkat harus registrasi ulang).
- **Perangkat hilang (insiden):**
  1. Super Admin → tombol **Remote Wipe** pada perangkat.
  2. Perangkat menghapus cache template + antrean saat heartbeat (≤ 30 detik bila online). Jika offline, wipe dieksekusi saat kembali online.
  3. Cabut token (revoked), ganti kode lokasi bila perlu, audit log sudah merekam aksi.
  4. Jika perangkat tidak kembali: rotasi `BIOMETRIC_MASTER_KEY` dan re-enroll template (prosedur di bawah).

## 6. Insiden Sinkronisasi Offline

| Gejala | Tindakan |
|---|---|
| Log menumpuk di antrean | Cek jaringan kiosk; tekan **Sinkronkan**; lihat `/api/devices` pending_queue |
| Log masuk `pending_review` dengan flag `clock_ahead`/`too_old` | Periksa jam perangkat (set NTP otomatis); review di panel Anomali; setujui/override oleh HRD |
| `invalid_signature` di audit | Perangkat diregistrasi ulang / signing secret tidak cocok; cabut & registrasi ulang |
| Duplikat ganda | Idempotency key sudah mencegah; jika tetap ada, periksa jam & jangan hapus log manual — gunakan override/koreksi dengan audit |

## 7. Update Model / Re-embedding (NFR-CMP-02)

1. Naikkan `model_version` di `server/src/config.ts` (mis. `faceapi-128d-v2`) dan deploy model baru ke `web/public/models`.
2. Template lama tetap terpakai (versi tersimpan per template) — kiosk mengirim `model_version` yang dimuat.
3. Untuk migrasi penuh: jalankan re-enrollment bertahap (HRD memfilter karyawan `enrolled`, enrollment ulang akan menghapus template lama setelah sukses).
4. Dokumentasikan alasan (perubahan akurasi, lisensi) dan ukur FAR/FRR sebelum & sesudah.

## 8. Monitoring Rutin

```bash
# ringkasan harian
curl -s localhost:8787/api/dashboard/summary -H "authorization: Bearer $TOKEN" | jq '{present,late,absent,pending_review,devices}'
# audit anomali 7 hari
curl -s "localhost:8787/api/dashboard/anomalies" -H "authorization: Bearer $TOKEN" | jq '{pending:(.pending_review|length), failed:.failed_scans}'
# antrean perangkat
curl -s localhost:8787/api/devices -H "authorization: Bearer $TOKEN" | jq '.items[] | {name,online,pending_queue,last_sync_at}'
```

Log server ke stdout (JSON-ready). Rekomendasi produksi: Loki/ELK + alert pada `pending_review` naik, `liveness_failed` spike, `sync.invalid_signature`, dan device offline > 10 menit.

## 9. Red-Team PAD Berkala (FR-LIV-08)

Checklist sebelum rilis besar:
1. Foto cetak (A4, glossy/matte) — dekat & jauh, berbagai sudut.
2. Foto di layar HP/laptop (statis, terang/gelap, zoom).
3. Video replay (kedip/tengok palsu).
4. Masker kertas / topeng 2D.
5. Percobaan injeksi kamera (emulator, virtual camera, webdriver).
Target APCER ≤ 1%; catat hasil, perbarui `liveness_threshold`, dan simpan laporan bersama approval rilis.

## 10. Factory Reset (Super Admin)

Menu: **Pengaturan → Zona Berbahaya → Reset Semua Data**.

Dua mode:
- **Isi ulang dengan data demo** — seluruh data dihapus lalu diisi 16 karyawan contoh, shift, lokasi, riwayat absensi. Login demo dipulihkan (`superadmin@demo.local / demo1234`).
- **Kosongkan tanpa data demo** - mulai dari nol untuk go-live. Akun Super Admin yang melakukan reset **dipertahankan** agar tidak terkunci.

Yang dihapus: karyawan & akun, absensi, log scan, template wajah & consent, perangkat kiosk, shift, lokasi, izin/cuti, notifikasi, export, data request, dan file upload. Pengaturan kembali ke default.
Yang **dipertahankan**: `audit_logs` (append-only, tercatat `system.reset_data_started` & `system.reset_data_completed`), `data/.secrets.json` (kunci JWT/enkripsi).

Pengaman: wajib mengetik `HAPUS SEMUA DATA`, verifikasi password akun, rate limit 5/menit, dan sesi otomatis logout setelah reset.

**Sebelum reset di produksi:** jalankan backup (bagian 2), pastikan tidak ada kiosk yang sedang mengantre sync, dan beri tahu pengguna. Setelah reset, perangkat kiosk perlu registrasi ulang (kode baru) dan karyawan perlu enrollment ulang.

## 11. Troubleshooting Cepat

| Masalah | Penyebab umum | Solusi |
|---|---|---|
| Kiosk "Belum ada template" | Belum ada karyawan enrolled di lokasi itu | Enrollment dulu; tunggu delta sync ≤ 5 menit atau restart halaman kiosk |
| FRR tinggi (banyak ditolak) | Pencahayaan kurang / threshold terlalu ketat | Tambah lampu, bersihkan lensa, turunkan `match_threshold_cosine` 0.02–0.04 sambil pantau FAR |
| Kamera tidak muncul | Izin/browser/perangkat lain memakai kamera | Cek izin, tutup aplikasi lain, gunakan Chromium modern |
| GPS selalu di luar area | Radius terlalu kecil / akurasi buruk | Perbesar `radius_m`, uji di luar ruangan, cek policy lokasi |
| Export gagal | Data besar | Gunakan async (otomatis > 2000 baris) lalu unduh di **Export Saya** |
