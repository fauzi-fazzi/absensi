# Traceability Requirement PRD → Implementasi

Legenda: ✅ terimplementasi · ◐ sebagian (lihat catatan) · ⏳ belum (roadmap)

## Functional Requirements

### FR-ENR — Face Enrollment
| ID | Status | Implementasi |
|---|---|---|
| FR-ENR-01 | ✅ | Consent gate di `POST /api/enrollment/templates` (403 `consent_required`); dokumen + timestamp + versi + IP + perangkat di tabel `consents`; UI `pages/Enrollment.tsx` |
| FR-ENR-02 | ✅ | 5 pose terpandu (frontal/kiri/kanan/atas/bawah), auto-capture saat pose+kualitas stabil 3 frame |
| FR-ENR-03 | ✅ | Quality gate: ukuran, Laplacian sharpness, brightness, glare, yaw/pitch (`lib/face.ts assessQuality`); pesan instruksi spesifik; validasi ulang server (min 5 frame, skor ≥ 50) |
| FR-ENR-04 | ✅ | Passive liveness multi-frame aktif selama pengambilan; frame di bawah ambang tidak terekam |
| FR-ENR-05 | ✅ | Hanya embedding 128-d terenkripsi; ditambah **foto referensi kecil** dari frame frontal (untuk verifikasi visual HRD & review duplikat, retensi terbatas); foto profil opsional dengan checkbox consent terpisah |
| FR-ENR-06 | ✅ | Cosine vs seluruh template; ≥ 0.88 → template `is_active=0`, status `pending_review`, notifikasi HRD, UI `EnrollmentReview.tsx` |
| FR-ENR-07 | ✅ | AES-256-GCM per-record (`lib/crypto.ts`), kunci master terpisah |
| FR-ENR-08 | ✅ | Re-enroll (template lama dihapus permanen setelah baru aktif), nonaktifkan/hapus via API + audit |
| FR-ENR-09 | ✅ | Skor kualitas 0–100 per frame + rata-rata di UI |
| FR-ENR-10 | ◐ | Self-enrollment `/#/enrollment?self=1` dan asistensi HRD tersedia; token undangan sekali pakai via email belum ada |
| FR-ENR-11 | ✅ | Bootstrap kiosk terfilter lokasi karyawan; delta sync `?since=` |

### FR-ATT — Absensi
| ID | Status | Implementasi |
|---|---|---|
| FR-ATT-01 | ✅ | Mobile 1:1 (JWT + re-verify server) & kiosk 1:N on-device |
| FR-ATT-02 | ✅ | Loop deteksi otomatis; capture saat quality gate lulus (tanpa tombol) |
| FR-ATT-03 | ✅ | `determineType()` berbasis log terakhir + shift (termasuk lintas hari); pilihan manual di payload |
| FR-ATT-04 | ✅ | Cosine similarity + `match_threshold_cosine` (default 0.82) & liveness gate |
| FR-ATT-05 | ✅ | Zona abu-abu → active challenge/scan ulang (`gray_zone`), bukan langsung tolak |
| FR-ATT-06 | ✅ | `attendance_logs` + `scan_attempts` (skor, alasan, perangkat, lokasi, bukti opsional ≤ 200KB) |
| FR-ATT-07 | ✅ | Anti-duplikat `duplicate_window_min` (2 menit) + validasi urutan in→out |
| FR-ATT-08 | ✅ | `computeStatus()`: tepat waktu/terlambat/pulang cepat/lembur/alpa + toleransi per shift |
| FR-ATT-09 | ✅ | Layar hasil kiosk: nama, foto, jam, status, suara; auto tutup 3,5 detik |
| FR-ATT-10 | ✅ | Kunci sementara setelah 5 kegagalan beruntun (`failed_attempt_lock`) + notifikasi HRD |
| FR-ATT-11 | ✅ | `POST /api/attendance/override` (alasan wajib ≥ 10 char, audit, ditandai `source=override`) |
| FR-ATT-12 | ✅ | Koreksi absen sebagai jenis leave + alur approval |
| FR-ATT-13 | ◐ | Instruksi oklusi dari quality gate; kebijakan masker per lokasi belum dikonfigurasi terpisah |

### FR-LIV — Liveness & Anti-Spoofing
| ID | Status | Implementasi |
|---|---|---|
| FR-LIV-01 | ◐ | Passive heuristik multi-frame: mikromotion, analisis spektral moiré (FFT 2D), glare, tekstur, kedipan. Titik integrasi PAD terlatih tersedia (`passiveLivenessScore`) |
| FR-LIV-02 | ✅ | Active challenge acak (kedip / tengok kiri / kanan). Default `liveness_mode=passive` = tanpa tantangan agar absensi cepat; ubah ke `passive+active` via Pengaturan untuk mode ketat |
| FR-LIV-03 | ◐ | Tahan foto cetak/layar/video dasar via heuristik; topeng 3D/deepfake di roadmap |
| FR-LIV-04 | ◐ | Browser: deteksi webdriver/secure-context + flag integritas; native Play Integrity/App Attest = roadmap |
| FR-LIV-05 | ✅ | Skor liveness di log; ambang & mode diatur Super Admin |
| FR-LIV-06 | ◐ | On-device + re-verifikasi server saat online; sampling acak terjadwal belum |
| FR-LIV-07 | ✅ | Pesan gagal bersifat umum; detail teknis hanya di log |
| FR-LIV-08 | ⏳ | Prosedur red-team PAD didokumentasikan (RUNBOOK), eksekusi sebelum rilis |

### FR-GEO — Geotagging & Geofencing
| ID | Status | Implementasi |
|---|---|---|
| FR-GEO-01 | ✅ | CRUD lokasi (koordinat, radius, policy) + penugasan karyawan |
| FR-GEO-02 | ✅ | Koordinat + akurasi diambil saat absen, divalidasi server |
| FR-GEO-03 | ✅ | Tolak di luar radius / akurasi > 50 m + pesan jarak |
| FR-GEO-04 | ◐ | Heuristik browser (akurasi, timestamp, webdriver) + deteksi lompatan lokasi; mock-provider native = roadmap |
| FR-GEO-05 | ✅ | `field_assignments` (lokasi/koordinat, radius, rentang waktu) oleh Manager/HRD |
| FR-GEO-06 | ✅ | Koordinat & akurasi tersimpan di log; tautan peta OSM |
| FR-GEO-07 | ✅ | Lokasi hanya saat absen; tanpa background tracking |
| FR-GEO-08 | ✅ | Policy `strict` / `flexible` (flexible → `pending_review`) |
| FR-GEO-09 | ⏳ | Validasi SSID Wi-Fi/BLE beacon |

### FR-DSH — Dashboard & Reporting
| ID | Status | Implementasi |
|---|---|---|
| FR-DSH-01 | ✅ | Dashboard ringkasan + SSE `/api/events` (polling fallback ≤ 30 s) |
| FR-DSH-02 | ✅ | CRUD shift + penugasan massal + shift lintas hari + **rotasi shift bergantian** (pola berulang otomatis, prioritas di atas penugasan biasa) |
| FR-DSH-03 | ✅ | Manajemen karyawan, departemen, atasan, status, enrollment, lokasi |
| FR-DSH-04 | ✅ | Log scan dengan filter, skor, alasan gagal, peta (koordinat + OSM) |
| FR-DSH-05 | ✅ | Antrean approval multi-level + komentar + riwayat |
| FR-DSH-06 | ✅ | Rekap harian/bulanan, keterlambatan, lembur, alpa, siap-payroll |
| FR-DSH-07 | ✅ | Export CSV/XLSX/PDF; > 2000 baris otomatis async + notifikasi & unduhan |
| FR-DSH-08 | ✅ | RBAC scope (self/departemen/semua) di semua endpoint + **manajemen pengguna & role permission** oleh Super Admin (ubah peran, reset password, matriks izin) |
| FR-DSH-09 | ✅ | Panel anomali: pending review, scan gagal, override, pelanggar berulang |
| FR-DSH-10 | ✅ | Monitoring perangkat: online, last sync, antrean, kamera, versi |
| FR-DSH-11 | ◐ | Notifikasi in-app; push/email = roadmap |
| FR-DSH-12 | ✅ | Audit append-only (trigger SQLite menolak UPDATE/DELETE) |
| FR-DSH-13 | ✅ | Kalender hari libur memengaruhi perhitungan status |

### FR-OFF — Offline Kiosk
| ID | Status | Implementasi |
|---|---|---|
| FR-OFF-01 | ✅ | Cache template terenkripsi IndexedDB per lokasi, matching lokal |
| FR-OFF-02 | ✅ | Semua model berjalan lokal (service worker cache model) |
| FR-OFF-03 | ✅ | Antrean persisten IndexedDB + idempotency key + skor + timestamp |
| FR-OFF-04 | ◐ | Sinkronisasi otomatis 15 s + batch + idempotent; exponential backoff belum (interval tetap) |
| FR-OFF-05 | ✅ | Validasi ulang server: duplikat, karyawan aktif, shift, drift jam → `pending_review` |
| FR-OFF-06 | ✅ | `monotonic_offset` + deteksi jam masa depan/terlalu tua |
| FR-OFF-07 | ✅ | Delta down-sync (`?since=`) + penghapusan karyawan nonaktif |
| FR-OFF-08 | ✅ | Indikator online/offline + jumlah antrean di kiosk & dashboard |
| FR-OFF-09 | ◐ | Kapasitas 7 hari (setting); peringatan storage hampir penuh = roadmap |
| FR-OFF-10 | ◐ | Enkripsi at-rest IndexedDB (PBKDF2+AES-GCM) + remote wipe; Keystore native = roadmap |
| FR-OFF-11 | ⏳ | Mode pending-verification pasca-online |
| FR-OFF-12 | ⏳ | Absen offline mobile |

### FR-LVE — Izin & Cuti
| ID | Status | Implementasi |
|---|---|---|
| FR-LVE-01 | ✅ | Pengajuan izin/cuti/sakit/koreksi + lampiran |
| FR-LVE-02 | ✅ | Alur multi-level Manager → HRD; status lengkap |
| FR-LVE-03 | ✅ | Izin disetujui otomatis mengubah status harian (bukan alpa) |
| FR-LVE-04 | ✅ | Kuota tahunan, pemakaian, sisa + validasi saat pengajuan |

## Non-Functional Requirements

| ID | Status | Catatan |
|---|---|---|
| NFR-PERF-01..03 | ✅ | Deteksi ±7 fps; matching lokal < 50 ms untuk ratusan template |
| NFR-PERF-04 | ◐ | SQLite brute-force; pgvector untuk 10k+ (jalur migrasi) |
| NFR-PERF-05..06 | ✅ | API in-process; dashboard ringan |
| NFR-PERF-07 | ◐ | Kapasitas pilot; arsitektur siap horizontal (stateless) |
| NFR-PERF-08 | ✅ | Kamera aktif hanya saat halaman scan |
| NFR-ACC-01..06 | ◐ | Quality gate ✅; threshold dikalibrasi awal (0.90/0.85, pengukuran: same-person 0.89–0.95 vs cross-person 0.77–0.88); fairness monitoring (FRR per segmen) = roadmap |
| NFR-SEC-01..13 | ◐ | Enkripsi, JWT, RBAC, audit, rate limit, replay protection ✅; certificate pinning, pentest, KMS produksi, backup teruji = roadmap |
| NFR-REL-01..04 | ◐ | Offline-first kiosk ✅; uptime/HA bergantung deployment |
| NFR-UX-01 | ◐ | UI Bahasa Indonesia penuh; kamus EN belum tersedia |
| NFR-UX-02..05 | ✅ | Panduan oval/warna/suara, pesan spesifik, kontras, alternatif non-wajah (override + portal privasi) |
| NFR-CMP-01 | ✅ | Browser modern (Chromium/Firefox/Safari); Android 8+/iOS 14+ |
| NFR-CMP-02 | ✅ | `model_version` disimpan per template + prosedur re-embedding |
| NFR-CMP-03 | ◐ | Log terstruktur stdout; metrik/tracing/alerting = roadmap |
| NFR-CMP-04 | ◐ | 33 test logika bisnis; CI/CD & target coverage 70% = roadmap |
| NFR-CMP-05 | ✅ | UTC di DB, tampilan sesuai zona lokasi |

## Ringkasan Prioritas Must

Seluruh requirement berprioritas **Must** pada FR-ENR, FR-ATT, FR-LIV (kecuali FR-LIV-04 native), FR-GEO, FR-DSH, FR-OFF, FR-LVE, dan NFR-SEC inti **terimplementasi** pada MVP ini. Item ◐/⏳ didominasi integrasi native (Play Integrity, PAD terlatih, push) dan hardening produksi — sesuai rencana Fase 2–3 PRD.
