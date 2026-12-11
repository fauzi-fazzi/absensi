# Rencana Pengembangan FaceAttend
## Multi-PT, Tugas per Divisi, dan Pencegahan Kecurangan

> Dokumen ini adalah **rencana**, bukan implementasi. Tujuannya menyusun urutan pekerjaan agar sistem berfungsi benar untuk banyak perusahaan (PT) dengan aturan berbeda, pembagian tugas per divisi, dan kontrol anti-kecurangan yang dapat dipertanggungjawabkan.

---

## 1. Kondisi saat ini (baseline)

| Aspek | Kondisi sekarang |
|---|---|
| Perusahaan | **Satu perusahaan** (`company_name` di settings) |
| Data | Karyawan, departemen, lokasi, shift, cuti, absensi bercampur dalam satu database |
| Peran | `employee`, `security`, `manager`, `hrd`, `superadmin` (global) |
| Izin | Matriks izin per peran, satu set untuk semua |
| Divisi | Hanya `departments` (nama), belum punya atasan/approval/tugas |
| Anti-fraud | Face match + liveness (senyum), geofence, mock-GPS flag, 1× in/out, audit log |
| Keterbatasan fraud | Liveness berbasis aksi masih bisa ditembus **video replay**; bukti liveness dari klien; belum ada PAD; reset presensi mode uji masih aktif |

---

## 2. Tujuan

1. **Superadmin** dapat membuat/mengelola banyak PT dan mengatur fitur yang berbeda per PT.
2. **Setiap divisi** punya atasan, alur persetujuan, jadwal, dan tugas/pekerjaan masing-masing.
3. **Tidak ada kecurangan** yang tidak terdeteksi: wajah asli, waktu nyata, lokasi sah, approval tidak bisa dimanipulasi, dan semua bukti dapat diaudit.

### Prinsip

- **Tenant isolation**: data PT A tidak boleh terlihat/berubah oleh PT B.
- **Least privilege**: setiap peran hanya melihat/mengubah yang menjadi haknya.
- **Deny by default**: fitur mati kecuali diaktifkan Superadmin untuk PT tersebut.
- **Tamper-evident**: perubahan sensitif tercatat dan tidak bisa dihapus diam-diam.
- **Defense in depth**: verifikasi di klien **dan** server, bukan salah satu saja.
- **Actionable**: setiap anomali punya alur tindak lanjut, bukan hanya log.

---

## 3. Arsitektur target

### 3.1 Model: **satu deployment per PT**

Berdasarkan keputusan: **setiap PT memiliki Superadmin sendiri**, dan **tidak ada Superadmin lintas PT**.

```
Kode aplikasi yang sama (satu image/build)
├── Deployment PT A (server + database + upload + secrets sendiri)
├── Deployment PT B (server + database + upload + secrets sendiri)
└── Deployment PT C (server + database + upload + secrets sendiri)
```

**Konsekuensi & keputusan teknis**

- Tidak perlu kolom `company_id` di semua tabel dan tidak perlu UI multi-tenant.
- Isolasi data **fisik**: database, file upload, dan secret dipisah per PT → risiko kebocoran antar-PT sangat kecil.
- Superadmin **di dalam** setiap deployment mengatur fitur, divisi, karyawan, dan kebijakan PT-nya.
- Penambahan PT baru = **provisioning instance baru** (bukan membuat tenant di UI).
- Kode tetap satu; konfigurasi per PT melalui `company_name`, `.env`, settings, dan seed awal.

**Yang perlu dibangun**

1. **Template deployment** (Docker Compose / systemd) dengan volume terpisah:
   - `data/` (DB, upload, secrets) per PT,
   - `COMPANY_NAME`, `APP_TIMEZONE`, `PORT`.
2. **Script provisioning PT baru**:
   - buat folder data + secrets,
   - jalankan migrasi & seed admin pertama,
   - buat akun Superadmin PT (wajib ganti password saat login pertama).
3. **Panduan instalasi/upgrade** (backup → migrasi → verifikasi).
4. **Healthcheck & monitoring per instance**.

**Fitur per PT**

Karena setiap PT punya instance sendiri, feature flag cukup disimpan di **settings instance** (bukan tabel multi-tenant):
- `feature_attendance_mobile`, `feature_kiosk`, `feature_field_assignment`
- `feature_security_gate`, `feature_division_tasks`, `feature_leave_normative`
- `liveness_mode`, `liveness_action`
- `require_mfa_privileged`, `payroll_lock`
- dan setelan lain yang sudah ada.

**Migrasi data saat ini**

- Data yang ada menjadi **PT pertama** (PT Amarilys Karisma Gemilang) tanpa perubahan skema.
- Tidak ada backfill `company_id`.
- Cukup siapkan deployment terpisah untuk PT berikutnya.

---

### 3.2 Divisi & tugas

`departments` ditingkatkan menjadi **divisi**:

- `head_employee_id` (SPV/atasan divisi)
- `approval_chain` (mis. `manager → security → hrd`; dapat diatur per PT/divisi)
- `default_shift_id`, `default_location_ids`
- `is_active`
- **Job desk** per divisi (daftar tanggung jawab tetap).

**Modul tugas divisi (keduanya)**

1. **Job desk tetap** — template tanggung jawab per divisi/jabatan.
2. **Tugas harian/periodik** — dibuat dari template atau manual:
   - `division_tasks` (template): `title, description, frequency, requires_evidence, active`
   - `task_assignments`: `task_id, employee_id, assigned_by, due_date, status (assigned/in_progress/submitted/verified/rejected), submitted_at, verified_by, note`
   - `task_evidence`: lampiran/foto.
- Alur: Manager/HRD menugaskan → karyawan mengerjakan → submit bukti → atasan verifikasi → rekap HRD.
- UI karyawan: **“Tugas Saya”** (job desk + tugas berjalan).
- UI atasan: verifikasi & riwayat.
- UI HRD: rekap per divisi.

**Kaitan dengan presensi**

- Izin/cuti/tugas luar memakai **approval chain divisi** (atasan divisi → security → HRD).
- Tugas harian tidak menggantikan presensi; keduanya terpisah dan bisa dilaporkan bersama.

---

## 4. Blueprint anti-kecurangan

### 4.1 Identitas & liveness (wajah asli, real-time)

**Keputusan: website dulu, PAD menyusul.**

| Lapisan | Status rencana |
|---|---|
| Tantangan server | **Fase 1** — `POST /api/liveness/start` membuat token sekali pakai + aksi acak + masa berlaku 60 detik; scan wajib menyertakan token & bukti |
| Bukti | **Fase 1** — simpan 3–5 frame ringkas + metadata (durasi, frame count, skor) untuk sampling audit |
| PAD | **Fase 4 (nanti)** — SDK PAD tersertifikasi/model anti-spoof; syarat untuk benar-benar menolak video replay |
| Native | **Fase 4 (opsional)** — Play Integrity/App Attest, deteksi virtual camera/root |
| Kiosk | **Fase 3** — device token + signing + remote wipe (sudah ada); kamera depth/IR opsional |
| Kebijakan | Liveness action per PT (smile/blink/auto), threshold, sampling rate; tidak dapat dimatikan karyawan |

> Catatan jujur: liveness berbasis aksi di browser **tidak bisa** menjamin menolak video replay. Selama PAD belum dipasang, klaim “wajah asli” hanya sebatas menolak foto diam dan meningkatkan deteksi.

### 4.2 Presensi & lokasi

- Geofence per PT/lokasi; mode strict/flexible.
- Deteksi mock location, akurasi GPS, lompatan lokasi, drift jam.
- Device binding (mobile) dan kiosk registered-only.
- 1× masuk & 1× pulang per hari kerja; koreksi lewat approval.
- **Kunci periode payroll**: setelah tutup periode, log tidak bisa diubah tanpa “buka kunci” ber-approval + audit.
- Rekonsiliasi harian: daftar anomali wajib ditindaklanjuti (setujui/tolak + alasan).

### 4.3 Persetujuan (separation of duties)

- Pemohon **tidak boleh** menyetujui pengajuannya sendiri.
- Atasan hanya divisinya; Security hanya tahap Security; HRD final.
- Override absensi & reset data hanya HRD/Superadmin, wajib alasan + audit.
- Dual control untuk aksi berisiko (reset data, ubah threshold, hapus template, payroll lock).
- Matriks SoD diuji otomatis (tidak bisa diubah lewat UI biasa).

### 4.4 Audit & deteksi

- **Audit hash chain**: setiap baris `audit_logs` menyimpan `prev_hash` dan `hash` (HMAC) → perubahan/penghapusan terdeteksi.
- Log scan lengkap: skor match/liveness, posisi, perangkat, alasan gagal, bukti.
- Skor anomali: gagal berulang, wajah orang lain, mock GPS, jam menyimpang, approval di luar jam, pola titip absen.
- Laporan audit bulanan + sampling acak oleh HRD.
- Kanal pelaporan internal (whistleblowing) untuk karyawan.

### 4.5 Kontrol teknis

- Nonce/idempotency (sudah ada) + challenge token.
- Rate limit per akun/perangkat; lockout login (belum ada).
- MFA wajib untuk HRD/Superadmin (backend sudah ada, tinggal diwajibkan).
- Enkripsi template wajah (sudah), enkripsi file bukti/lampiran (belum).
- Proteksi `/uploads` dengan signed URL/RBAC.
- Backup terjadwal + uji restore.
- Tenant isolation test otomatis di CI.

---

## 5. Roadmap implementasi

> Karena setiap PT memakai deployment terpisah, pekerjaan multi-tenant besar **tidak diperlukan**. Fokus berpindah ke: template deployment per PT, anti-fraud website, lalu divisi & tugas.

### Fase 0 — Persiapan (3–5 hari)
- Backup & salin database; siapkan staging.
- Tetapkan daftar fitur per PT dan aturan approval tiap divisi.
- Audit data lama (duplikat NIP, lokasi, shift).
- Buat **template deployment** (Docker Compose/systemd) dengan volume data terpisah + script provisioning PT baru.

### Fase 1 — Anti-fraud website + deployment per PT (2–3 minggu)
- Tantangan liveness dari server + token sekali pakai.
- Sampling bukti + halaman review HRD.
- Audit hash chain + laporan anomali.
- SoD otomatis + MFA wajib privileged + lockout login.
- Proteksi `/uploads`, kunci periode payroll.
- Matikan fitur reset presensi mode uji.
- Script provisioning PT baru + dokumentasi instalasi/upgrade.

### Fase 2 — Divisi & tugas (2 minggu)
- Upgrade `departments` (head, approval chain, shift/lokasi default).
- Job desk per divisi **dan** tugas harian/periodik dengan bukti & verifikasi.
- UI karyawan “Tugas Saya”; UI atasan verifikasi; rekap HRD.
- Integrasi approval izin/cuti dengan chain divisi.

### Fase 3 — Operasional & audit (2 minggu)
- Rekonsiliasi harian, laporan audit bulanan, sampling acak.
- Hardening kiosk (device binding, remote wipe, health).
- Uji isolasi deployment & uji restore backup.
- SOP penanganan anomali & sanksi.

### Fase 4 — PAD / native (3–4 minggu, nanti)
- Integrasi SDK PAD/native sesuai budget.
- Uji fraud end-to-end (foto, layar, video, topeng).
- Sertifikasi/kalibrasi threshold.

---

## 6. Kriteria penerimaan

1. **Isolasi PT**: akun PT A tidak bisa melihat/mengubah data PT B (UI & API), termasuk laporan dan file.
2. **Feature flag**: menonaktifkan modul di PT A tidak memengaruhi PT B.
3. **Divisi**: atasan hanya bisa menyetujui bawahannya; security hanya tahap security; HRD final; tidak ada self-approval.
4. **Fraud**:
   - foto diam & video replay ditolak (setelah PAD),
   - wajah orang lain ditolak & dilaporkan,
   - mock GPS/clock drift ditolak/ditandai,
   - scan berulang terkunci dengan popup & hitung mundur,
   - audit tidak bisa diubah tanpa terdeteksi.
5. **Payroll**: data periode tertutup tidak berubah tanpa prosedur buka kunci.
6. **Operasional**: backup/restore teruji, alert anomali sampai ke HRD.

---

## 7. Keputusan yang sudah ditetapkan

| Topik | Keputusan | Dampak |
|---|---|---|
| Model Superadmin | **Satu Superadmin per PT** | Setiap PT = **deployment terpisah** (server+DB+upload+secret). Tidak ada admin lintas PT. |
| Anti-kecurangan wajah | **Website terlebih dahulu** | Fase 1: tantangan server + bukti + audit + SoD. PAD/native ditunda ke Fase 4. Video replay belum bisa ditolak sampai PAD dipasang. |
| Tugas divisi | **Keduanya** | Job desk tetap per divisi + penugasan harian/periodik dengan bukti dan verifikasi. |

### Yang masih perlu diputuskan nanti

1. Infrastruktur: satu VPS per PT, atau container terpisah dalam satu server?
2. Apakah perlu kunci periode payroll (closing) pada Fase 1?
3. Kiosk: tetap browser/PWA atau kamera depth/IR khusus?
4. Anggaran & waktu untuk PAD SDK/native (Fase 4).

---

## 8. Rekomendasi urutan mulai

1. **Fase 1 — Anti-fraud website + template deployment per PT** (prioritas tertinggi; sesuai pilihan “website dulu”).
   - tantangan liveness server, bukti scan, audit hash chain, SoD, MFA, proteksi upload, matikan reset uji,
   - template deployment & script provisioning PT baru.
2. **Fase 2 — Divisi, job desk, dan tugas harian** dengan bukti & verifikasi.
3. **Fase 3 — Operasional**: rekonsiliasi, payroll lock, audit bulanan, hardening kiosk.
4. **Fase 4 — PAD/native** saat budget tersedia; uji fraud end-to-end.

Estimasi total **Fase 0–3: ±6–8 minggu** untuk 1 backend + 1 frontend + 1 QA (tanpa PAD). PAD menambah 3–4 minggu + biaya lisensi.

### Mulai dari mana (2 minggu pertama)

Minggu 1:
- Matikan reset presensi mode uji & fitur debug produksi.
- Proteksi `/uploads` + audit hash chain.
- Wajibkan MFA untuk HRD/Superadmin; tambah lockout login.
- Matriks SoD (tidak bisa approve sendiri, security vs HRD).

Minggu 2:
- Tantangan liveness dari server + token sekali pakai.
- Simpan bukti scan + halaman review (sampling acak).
- Template deployment per PT + script provisioning + dokumentasi.
- Uji: foto diam, wajah orang lain, replay token, cross-division approval.
