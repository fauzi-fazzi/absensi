# Arsitektur FaceAttend

## 1. Gambaran Komponen

```
┌──────────────────────────────┐        ┌────────────────────────────────┐
│ Mobile Web (PWA)             │        │ Kiosk PWA (tablet/browser)     │
│ /#/attend, /#/enrollment     │        │ /#/kiosk                       │
│ - 1:1 verify on-device       │        │ - 1:N match on-device          │
│ - GPS + geofence + integritas│        │ - IndexedDB: cache template    │
│ - face-api.js (WASM/WebGL)   │        │   terenkripsi + antrean offline│
└──────────────┬───────────────┘        │ - HMAC-signed sync + heartbeat │
               │ HTTPS/JWT              └──────────────┬─────────────────┘
               │                                       │ HTTPS + device token
               ▼                                       ▼
        ┌──────────────────────────────────────────────────────┐
        │ Bun HTTP Server (server/src/index.ts)                │
        │ - Router + RBAC + rate limit + audit + SSE           │
        │ - Auth: JWT access/refresh (HS256), TOTP MFA         │
        │ - Modul: enrollment, attendance, sync, kiosk,        │
        │   shift, leave, report, privacy, settings            │
        └───────────┬──────────────────────┬───────────────────┘
                    ▼                      ▼
        ┌────────────────────┐   ┌───────────────────────────┐
        │ SQLite (WAL)       │   │ File storage (data/uploads)│
        │ + enkripsi template│   │ foto profil, bukti scan,   │
        │   AES-256-GCM      │   │ lampiran izin, hasil export│
        └────────────────────┘   └───────────────────────────┘
```

Runtime tunggal: server menyajikan API **dan** aset web hasil build (`web/dist`), termasuk model AI sehingga kiosk dapat berfungsi penuh offline (service worker cache-first untuk `/models`, `/vendor`, `/assets`).

## 2. Alur Kunci

### 2.1 Enrollment (FR-ENR)
1. UI menampilkan dokumen consent; `POST /api/enrollment/consent` mencatat versi dokumen, timestamp, perangkat, IP. Enrollment diblokir tanpa consent.
2. Kamera menangkap 5 frame (frontal, kiri, kanan, atas, bawah) dengan quality gate (ukuran, ketajaman Laplacian, pencahayaan, glare, pose yaw/pitch) + passive liveness multi-frame.
3. `POST /api/enrollment/templates` memvalidasi ulang: jumlah frame ≥ 5, skor ≥ 50, embedding 128-d.
4. **Deteksi duplikasi**: cosine similarity vs seluruh template aktif. Skor ≥ 0.88 → template disimpan `is_active=0`, status karyawan `pending_review`, notifikasi ke HRD. HRD memutuskan di `/#/enrollment-review`.
5. Template disimpan terenkripsi (`AES-256-GCM`, AAD tetap, format `[versi|IV|tag|ciphertext]`), template lama dihapus permanen setelah template baru aktif.
6. Kiosk menerima delta down-sync pada bootstrap berikutnya.

### 2.2 Scan Kiosk Online (FR-ATT-01/02, FR-LIV)
1. Loop deteksi ±7 fps; wajah harus lolos quality gate.
2. Passive liveness dari 12 frame terakhir; bila skor < ambang → active challenge acak (kedip/tengok) sebagai fallback.
3. Pencocokan 1:N lokal (cosine). Zona abu-abu (`gray_zone_low` ≤ skor < `match_threshold`) → tantangan tambahan, bukan langsung tolak (FR-ATT-05).
4. `POST /api/attendance/scan` (device token) dengan embedding untuk **re-verifikasi server** (FR-LIV-06). Server menghitung ulang skor; jika < gray-zone low → ditolak.
5. Server menentukan tipe in/out (status terakhir + shift), anti-duplikat 2 menit, lalu menghitung status (tepat waktu/terlambat/…), menyimpan log + scan attempt, mem-publish event SSE ke dashboard, dan memberi notifikasi bila terlambat/anomali.

### 2.3 Kiosk Offline & Sinkronisasi (FR-OFF)
1. Bootstrap `GET /api/kiosk/bootstrap` → template + last logs + settings; template dienkripsi ulang di perangkat (PBKDF2 dari signing secret → AES-GCM) dan disimpan di IndexedDB.
2. Saat jaringan mati: matching tetap lokal; hasil masuk antrean IndexedDB dengan `idempotency_key` UUID, `event_time` perangkat, `monotonic_offset` (offset jam vs server terakhir).
3. Worker sync tiap 15 detik mengirim batch `POST /api/sync/attendance` dengan `X-Signature: HMAC-SHA256(rawBody, signing_secret)`.
4. Server: verifikasi tanda tangan → per log: cek duplikat via idempotency key, validasi karyawan aktif, deteksi drift jam (masa depan > 10 menit / lebih tua dari 7 hari / monotonic mismatch) dan liveness rendah → status `pending_review` + flag, bukan dibuang.
5. Respons per log (`ok`/`reason`) → perangkat menghapus log yang terselesaikan; yang gagal karena jaringan tetap di antrean. Tidak ada log yang dihapus sebelum tersinkron (FR-OFF-09).
6. Heartbeat 30 detik memperbarui status online, antrean, kesehatan kamera; permintaan *remote wipe* dari dashboard dieksekusi saat heartbeat (FR-OFF-10).

### 2.4 Absensi Mobile (FR-GEO)
1. `getCurrentPosition` high-accuracy → heuristik integritas (akurasi wajar, timestamp, webdriver).
2. Server memvalidasi geofence terhadap lokasi yang diizinkan (atau field assignment aktif); policy `strict` menolak, `flexible` menandai `pending_review`.
3. Liveness passive + 2 active challenge acak → `POST /api/attendance/scan` (JWT) dengan embedding → server re-verify 1:1.
4. Nonce sekali pakai + idempotency key mencegah replay & duplikasi (NFR-SEC-12).

## 3. Keamanan

| Aspek | Implementasi |
|---|---|
| Template at-rest | AES-256-GCM, kunci master dari `BIOMETRIC_MASTER_KEY` (auto-generate untuk demo), tidak disimpan bersama data |
| In-transit | TLS di reverse proxy produksi; dokumen nginx disarankan |
| Auth | JWT HS256 access 15 menit + refresh token 7 hari (rotasi & revokasi), argon2id password, TOTP MFA opsional |
| Kiosk | Device token (hash SHA-256 di DB) + signing secret HMAC untuk batch sync; token dapat dicabut/di-wipe |
| Replay | Tabel `used_nonces` (TTL 10 menit) + idempotency key unik |
| RBAC | `employeeScope()`: employee=self, manager=departemen, hrd/superadmin=all; route `roles` guard |
| Audit | `audit_logs` append-only dengan trigger SQLite yang menolak UPDATE/DELETE; retensi ≥ 1 tahun |
| Rate limit | In-memory sliding window per IP+route (login 10/menit, scan 120/menit) |
| Data minimization | Hanya embedding + metadata; foto referensi enrollment kecil (**WebP**, untuk verifikasi HRD/review duplikat) & foto profil opsional dengan consent; bukti scan dihapus otomatis (default 60 hari) |
| Retensi | Job per jam: bukti scan, template karyawan resign (default 30 hari), export lama (> 7 hari) |

## 4. Skema Data (ringkas)

`departments, employees, users, consents, face_templates, locations, employee_locations, field_assignments, shifts, shift_assignments, devices, device_codes, attendance_logs, scan_attempts, leave_requests, leave_approvals, holidays, settings, audit_logs, notifications, refresh_tokens, used_nonces, data_requests, export_jobs`

Detail di `server/src/db/schema.sql`. `attendance_logs.work_date` menyimpan tanggal kerja (untuk shift lintas hari), `idempotency_key` UNIQUE untuk sinkronisasi, dan kolom skor/flag untuk investigasi.

## 5. Skalabilitas & Jalur Produksi

- **SQLite → PostgreSQL 15+**: skema kompatibel; ganti `bun:sqlite` dengan driver pg, dan `MATCH` cosine lokal dengan kolom `vector` pgvector + indeks IVFFlat/HNSW (NFR-PERF-04).
- **Horizontal**: API stateless (JWT); session SSE per node → gunakan Redis pub/sub saat multi-node.
- **Worker**: job retensi/export dipindah ke queue (Redis/BullMQ) + scheduler terpisah.
- **AI server opsional**: endpoint re-verifikasi sampling dan dedupe batch dapat diarahkan ke FastAPI + ONNX Runtime.
- **Model versioning**: setiap template menyimpan `model_version`; prosedur re-embedding didokumentasikan di `docs/RUNBOOK.md`.
- **Observability**: log terstruktur ke stdout (siap Loki), tambahkan Prometheus exporter & Sentry di produksi.

## 6. Keputusan Desain Penting

1. **Browser-first AI** agar kiosk PWA benar-benar offline (FR-OFF-02) dan mudah dideploy; trade-off: liveness heuristik, bukan PAD terlatih.
2. **Embedding 128-d face-api** (≈ 512 byte) → cache 1.000 template ≈ 0.5 MB; 1:N brute-force di browser < 50 ms.
3. **Threshold dalam cosine similarity** karena PRD menyebut cosine; konversi ke euclidean face-api: `d = sqrt(2 − 2·cos)`.
4. **Server tetap memutuskan status final** (FR-OFF-05): kiosk hanya mengenali & mencatat; perhitungan shift/holiday/leave di server.
5. **Append-only audit via trigger SQLite** — sederhana namun tahan terhadap bug aplikasi; di PostgreSQL gunakan aturan serupa + role terbatas.
