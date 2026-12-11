# PRD — Persetujuan Digital Tanpa Kertas
## Izin, Tidak Berangkat, Tugas Luar, dan Surat Perintah Lembur (SPL)

| Properti | Nilai |
|---|---|
| Produk | Presensi Face ID — PT Amarilys Karisma Gemilang |
| Modul | Persetujuan digital (paperless approval) |
| Versi dokumen | 1.0 (draft untuk persetujuan) |
| Tanggal | 10 Desember 2026 |
| Status | **Menunggu persetujuan sebelum implementasi** |

---

## 1. Latar belakang & masalah

Saat ini pengajuan izin/cuti sudah digital, tetapi:

- **Tidak berangkat** belum punya jenis tersendiri (masih memakai “Izin”).
- **Tugas luar** sudah ada, tetapi belum melalui persetujuan **Security** dan belum menghasilkan surat digital.
- **Surat Perintah Lembur (SPL)** belum ada; lembur hanya dihitung otomatis dari jam check-out.
- Security hanya melihat izin yang sudah disetujui; belum ada verifikasi surat digital di gate (QR/kode).
- Proses masih berpotensi memakai kertas atau bukti chat, sulit diaudit.

Tujuan: **semua pengajuan tanpa kertas**, disetujui berjenjang oleh **atasan divisi dan Security**, dengan **surat digital ber-QR** yang bisa diverifikasi di gate.

---

## 2. Tujuan & metrik keberhasilan

### Tujuan
1. Satu alur pengajuan digital untuk **Izin, Tidak Berangkat, Tugas Luar, dan SPL**.
2. Setiap pengajuan wajib disetujui **atasan divisi → Security → HRD** sebelum sah.
3. Menghasilkan **surat digital** (PDF + QR/kode) yang bisa diverifikasi Security tanpa kertas.
4. Semua keputusan tercatat di audit log dan tidak bisa diubah diam-diam.
5. Lembur berbasis **SPL yang disetujui**, bukan hanya jam pulang.

### Metrik
- ≥ 90% pengajuan tidak lagi memakai kertas.
- Rata-rata waktu persetujuan < 1 hari kerja.
- 100% izin/tugas luar/SPL yang aktif memiliki surat digital valid.
- 0 surat digital ganda/kedaluwarsa yang lolos gate.
- Penurunan sengketa lembur (SPL vs actual) ≥ 50%.

---

## 3. Ruang lingkup

### Termasuk
- Pengajuan **Izin** (penuh/setengah hari).
- **Tidak Berangkat** (tidak masuk kerja; kategori tersendiri).
- **Tugas Luar** (dinas di luar kantor dengan lokasi & waktu).
- **SPL** (rencana lembur: tanggal, jam mulai–selesai, uraian pekerjaan).
- Persetujuan berjenjang: **Atasan divisi → Security → HRD**.
- Surat digital PDF + QR/kode verifikasi.
- Halaman Security: scan QR / cari nama/NIP, verifikasi status.
- Notifikasi in-app, riwayat persetujuan, laporan.
- Pembatalan & revisi dengan alur persetujuan ulang.

### Tidak termasuk (fase ini)
- Integrasi mesin absensi fingerprint.
- Perhitungan upah/gaji (hanya menyediakan data final).
- Tanda tangan digital tersertifikasi (BSrE) — fase lanjutan.
- Aplikasi native; tetap web.

---

## 4. Peran & tanggung jawab

| Peran | Tanggung jawab |
|---|---|
| **Karyawan** | Mengajukan, melampirkan bukti, memantau status, menampilkan surat/QR |
| **Atasan divisi / SPV** | Menyetujui/menolak tahap 1; hanya untuk divisinya |
| **Security** | Menyetujui/menolak tahap 2; memverifikasi surat di gate; mencatat pemeriksaan |
| **HRD/Admin PT** | Persetujuan final, kebijakan, laporan, pembatalan darurat |
| **Superadmin PT** | Konfigurasi alur, jenis, kuota, dan kebijakan per PT |

**Aturan pemisahan tugas (SoD):**
- Pemohon tidak boleh menyetujui pengajuannya sendiri.
- Atasan hanya boleh menyetujui bawahan di divisinya.
- Security tidak boleh menyetujui tahap atasan/HRD.
- HRD final tidak boleh berasal dari karyawan yang sama dengan pemohon.
- Security yang memverifikasi di gate tidak boleh memverifikasi surat milik dirinya sendiri.

---

## 5. Definisi & kebijakan

| Jenis | Definisi | Durasi | Kuota/Aturan |
|---|---|---|---|
| **Izin** | Keperluan pribadi yang disetujui | Penuh atau **setengah hari** (pagi/siang) | Sesuai kebijakan PT; setengah hari = 0,5 hari |
| **Tidak Berangkat** | Tidak masuk kerja tanpa menggunakan cuti tahunan | 1 hari / rentang tanggal | Wajib alasan; dapat berdampak pada payroll sesuai kebijakan |
| **Tugas Luar** | Bekerja di luar kantor | Rentang tanggal + jam | Lokasi & radius; surat digital untuk gate |
| **SPL** | Perintah lembur terencana | Tanggal + jam mulai–selesai | Minimal 30 menit; wajib uraian pekerjaan; lembur aktual dicocokkan |

**Alur persetujuan default:** `Atasan Divisi → Security → HRD (final)`.
Dapat dikonfigurasi per PT/divisi oleh Superadmin (mis. SPL tanpa HRD jika kebijakan mengizinkan).

---

## 6. Alur pengguna (user flow)

### 6.1 Karyawan mengajukan
```
Pengajuan → pilih jenis (Izin / Tidak Berangkat / Tugas Luar / SPL)
  → isi data (tanggal, jam, alasan, lampiran bila wajib)
  → kirim
  → status: Menunggu Atasan
  → notifikasi ke atasan divisi
```

### 6.2 Persetujuan berjenjang
```
Atasan divisi: setujui → Menunggu Security
Security: setujui → Menunggu HRD
HRD: setujui → DISETUJUI
(Siapa pun menolak → DITOLAK + alasan)
```

### 6.3 Surat digital diterbitkan
Setelah **HRD final**:
- sistem membuat **nomor surat** (mis. `IZN/AKG/2026/000123`),
- PDF berisi data karyawan, jenis, tanggal/jam, alasan, daftar approver, **QR/kode verifikasi**,
- karyawan dapat melihat/unduh surat di **Pengajuan Saya**,
- Security dapat memverifikasi lewat halaman **Gate**.

### 6.4 Verifikasi di gate (Security)
```
Security buka Gate → scan QR / masukkan kode / cari NIP
  → sistem cek: status disetujui, masa berlaku, belum dicabut, belum dipakai di luar aturan
  → tampilkan data ringkas + foto
  → Security mencatat pemeriksaan (masuk/keluar) bila perlu
```

### 6.5 SPL dan lembur
```
SPL diajukan sebelum lembur (disarankan H-1)
  → disetujui Atasan → Security → HRD
  → surat SPL diterbitkan
  → karyawan check-out lembur (absen pulang)
  → sistem membandingkan lembur aktual vs SPL
  → jika melebihi/berbeda → flag untuk HRD; lembur dibayar sesuai kebijakan (SPL vs aktual)
```
SPL darurat (retroaktif) dapat diajukan ≤ 1×24 jam dengan alasan wajib dan flag audit.

---

## 7. Kebutuhan fungsional

### 7.1 Umum
| ID | Requirement | Prioritas |
|---|---|---|
| FR-DOC-01 | Semua pengajuan (izin, tidak berangkat, tugas luar, SPL) dibuat **tanpa kertas** melalui aplikasi. | M |
| FR-DOC-02 | Setiap pengajuan memiliki **nomor unik**, status, dan riwayat approval yang tidak dapat diubah. | M |
| FR-DOC-03 | Alur approval default **Atasan → Security → HRD**, dapat dikonfigurasi per PT/divisi. | M |
| FR-DOC-04 | Setelah disetujui final, sistem menerbitkan **PDF surat digital** dengan **QR/kode verifikasi**. | M |
| FR-DOC-05 | QR berisi tautan bertanda tangan (HMAC) dan **tidak menampilkan data sensitif** di halaman publik. | M |
| FR-DOC-06 | Surat dapat dicabut/dibatalkan; status verifikasi langsung berubah. | M |
| FR-DOC-07 | Notifikasi in-app ke approver dan pemohon pada setiap perubahan status. | M |
| FR-DOC-08 | Audit log untuk pengajuan, persetujuan, penerbitan surat, verifikasi gate, dan pembatalan. | M |
| FR-DOC-09 | Daftar pengajuan mendukung filter jenis, status, divisi, tanggal, dan pencarian nama/NIP. | S |
| FR-DOC-10 | Surat kedaluwarsa otomatis setelah `valid_to`; verifikasi menolak surat kedaluwarsa. | M |

### 7.2 Izin
| ID | Requirement | Prioritas |
|---|---|---|
| FR-IZN-01 | Karyawan memilih **Izin penuh** atau **setengah hari** (pagi/siang). | M |
| FR-IZN-02 | Setengah hari dihitung **0,5 hari** pada kuota (bila terkait cuti). | M |
| FR-IZN-03 | Lampiran opsional/wajib sesuai kebijakan (mis. surat dokter). | S |
| FR-IZN-04 | Izin yang disetujui otomatis mengubah status harian menjadi **Izin**, bukan Alpa. | M |

### 7.3 Tidak Berangkat
| ID | Requirement | Prioritas |
|---|---|---|
| FR-TBK-01 | Jenis **Tidak Berangkat** tersedia terpisah dari Izin/Cuti. | M |
| FR-TBK-02 | Wajib alasan ≥ 10 karakter; lampiran opsional. | M |
| FR-TBK-03 | Dapat berdampak pada payroll; laporan menandai “Tidak Berangkat”. | S |
| FR-TBK-04 | Tidak mengurangi kuota cuti tahunan. | M |

### 7.4 Tugas Luar
| ID | Requirement | Prioritas |
|---|---|---|
| FR-TGL-01 | Karyawan mengajukan tugas luar dengan **lokasi otomatis** (GPS saat ini) + radius default. | M |
| FR-TGL-02 | Wajib disetujui **Atasan divisi**, **Security**, dan **HRD**. | M |
| FR-TGL-03 | Setelah final, terbit **surat tugas luar** + QR untuk gate. | M |
| FR-TGL-04 | Lokasi tugas menjadi area absensi yang sah selama periode disetujui. | M |
| FR-TGL-05 | Absensi di area tugas luar tercatat dengan label area dan flag bila di luar radius. | S |

### 7.5 SPL (Surat Perintah Lembur)
| ID | Requirement | Prioritas |
|---|---|---|
| FR-SPL-01 | Karyawan/atasan membuat SPL: tanggal, jam mulai–selesai, uraian pekerjaan. | M |
| FR-SPL-02 | SPL wajib disetujui **Atasan divisi**, **Security**, dan **HRD**. | M |
| FR-SPL-03 | Setelah final, terbit **surat SPL** + QR. | M |
| FR-SPL-04 | Sistem mencocokkan lembur aktual (log check-out) dengan SPL; selisih > 15 menit ditandai. | M |
| FR-SPL-05 | Lembur tanpa SPL disetujui **tidak dihitung** untuk payroll (kebijakan dapat diatur). | M |
| FR-SPL-06 | SPL darurat/retroaktif ≤ 1×24 jam dengan alasan + flag audit. | S |
| FR-SPL-07 | SPL lintas tengah malam didukung (mis. 22:00–02:00). | S |
| FR-SPL-08 | Minimal durasi SPL 30 menit (dapat dikonfigurasi). | S |

### 7.6 Security / Gate
| ID | Requirement | Prioritas |
|---|---|---|
| FR-GAT-01 | Security dapat **scan QR**, memasukkan kode, atau mencari nama/NIP. | M |
| FR-GAT-02 | Halaman verifikasi menampilkan: foto, nama, NIP, jenis surat, masa berlaku, status, approver. | M |
| FR-GAT-03 | Surat palsu/kedaluwarsa/dicabut → **ditolak** dengan alasan jelas. | M |
| FR-GAT-04 | Setiap verifikasi (berhasil/gagal) tercatat di audit dan log gate. | M |
| FR-GAT-05 | Security dapat melihat daftar izin/tugas luar/SPL hari ini. | M |
| FR-GAT-06 | Security menjadi approver tahap 2; tidak bisa menyetujui tahap atasan/HRD. | M |

### 7.7 Persetujuan & pembatalan
| ID | Requirement | Prioritas |
|---|---|---|
| FR-APR-01 | Approver dapat menyetujui/menolak dengan komentar; penolakan wajib alasan. | M |
| FR-APR-02 | Status: `pending_supervisor`, `pending_security`, `pending_hrd`, `approved`, `rejected`, `cancelled`, `expired`. | M |
| FR-APR-03 | Pemohon dapat membatalkan selama belum final; pembatalan setelah final oleh HRD dengan audit. | M |
| FR-APR-04 | Eskalasi/reminder jika pending > 1 hari kerja (dapat dikonfigurasi). | S |
| FR-APR-05 | Tidak ada self-approval; atasan hanya divisinya. | M |

### 7.8 Laporan
| ID | Requirement | Prioritas |
|---|---|---|
| FR-RPT-01 | Rekap izin, tidak berangkat, tugas luar, dan SPL per divisi/periode. | M |
| FR-RPT-02 | Laporan SPL vs lembur aktual (selisih, status). | M |
| FR-RPT-03 | Daftar surat digital yang diterbitkan/diverifikasi/ditolak di gate. | S |
| FR-RPT-04 | Ekspor CSV/XLSX/PDF. | S |

---

## 8. Kebutuhan non-fungsional

| ID | Requirement |
|---|---|
| NFR-01 | Surat digital ditandatangani HMAC; QR tidak dapat dipalsukan tanpa secret server. |
| NFR-02 | Halaman verifikasi publik hanya menampilkan data minimum (nama ter-mask, jenis, status, masa berlaku). |
| NFR-03 | Approval & penerbitan surat atomik (transaksi) dan idempoten. |
| NFR-04 | Waktu terbit surat < 2 detik; verifikasi QR < 1 detik. |
| NFR-05 | Audit log append-only + hash chain (rencana Fase 1). |
| NFR-06 | Surat dapat diunduh PDF dan tetap terbaca saat offline (QR tetap butuh server). |
| NFR-07 | Retensi surat & lampiran sesuai kebijakan PT. |
| NFR-08 | Akses surat berbasis peran + kepemilikan; Security hanya data yang diperlukan. |

---

## 9. Model data (usulan)

### 9.1 Tabel baru
```
permits
  id, code UNIQUE, request_type (izin|tidak_berangkat|tugas_luar|spl),
  request_id, employee_id, valid_from, valid_to, status,
  pdf_ref, qr_token, issued_by, issued_at, revoked_at, revoked_by, revoke_reason

overtime_requests
  id, employee_id, date, planned_start, planned_end, task, reason,
  status, current_level, actual_minutes, approved_minutes,
  created_at, decided_at

approvals (disarankan unifikasi)
  id, entity_type, entity_id, level, role_required,
  approver_id, action (approved|rejected|forwarded|cancelled),
  comment, acted_at
```

### 9.2 Perubahan tabel yang ada
- `leave_requests.type` ditambah **`tidak_berangkat`** (perlu migrasi CHECK).
- `field_assignment_requests` mendapat tahap **pending_security** dan relasi ke `permits`.
- `leave_requests`/`field_assignment_requests` mendapat `permit_id` (opsional).
- **SPL** memakai tabel `overtime_requests` baru; approval memakai `approvals`.
- Settings baru: `spl_min_minutes`, `spl_retro_hours`, `permit_validity`, `require_security_approval`.

### 9.3 Nomor surat
Format dapat dikonfigurasi, contoh:
`{TIPE}/{KODE_PT}/{TAHUN}/{URUT}` → `IZN/AKG/2026/000123`.

---

## 10. API (usulan)

```
POST   /api/requests                     # buat pengajuan (izin/tidak berangkat/tugas luar/spl)
GET    /api/requests?type=&status=&mine=1
GET    /api/requests/:id                 # detail + riwayat approval
POST   /api/requests/:id/decide          # approve/reject per tahap
POST   /api/requests/:id/cancel
GET    /api/permits/:code                # verifikasi publik (data minimum)
GET    /api/permits/:code/pdf            # unduh surat (auth/owner)
POST   /api/gate/verify                  # Security: verifikasi QR/kode/NIP
GET    /api/gate/today                   # daftar izin/tugas luar/SPL hari ini
GET    /api/reports/permits              # rekap
```

---

## 11. UI/UX

### Karyawan
- Menu **Pengajuan** dengan 4 kartu jenis.
- Form ringkas: tanggal/jam, alasan, lampiran, lokasi (tugas luar otomatis).
- Halaman detail: **timeline approval**, tombol unduh surat, QR.
- Status jelas: Menunggu Atasan / Security / HRD / Disetujui / Ditolak.

### Atasan
- Kotak masuk approval dengan filter divisi.
- Detail pengajuan + riwayat; tombol Setujui/Tolak.

### Security
- Halaman **Gate**: pencarian, scanner QR (kamera), daftar hari ini.
- Hasil verifikasi besar dan jelas (hijau/merah), foto, masa berlaku.
- Tombol setujui/tolak tahap Security.

### HRD
- Approval final, laporan, pembatalan, audit.
- Konfigurasi alur & kebijakan (SPL minimum, validitas surat).

---

## 12. Kriteria penerimaan

1. Karyawan dapat mengajukan 4 jenis pengajuan tanpa kertas.
2. Setiap pengajuan melewati **Atasan → Security → HRD**; tidak ada self-approval.
3. Surat digital terbit otomatis setelah final dan berisi QR yang valid.
4. Security dapat memverifikasi di gate; surat palsu/kedaluwarsa/dicabut ditolak dan tercatat.
5. SPL membandingkan lembur aktual vs rencana; selisih ditandai.
6. Semua aksi masuk audit log yang tidak dapat diubah.
7. Laporan per divisi/periode dan ekspor tersedia.
8. Uji peran: atasan tidak bisa menyetujui divisi lain; Security tidak bisa final; karyawan tidak bisa approve sendiri.

---

## 13. Rencana rilis

| Fase | Isi |
|---|---|
| **1** | Izin + Tidak Berangkat + approval 3 tahap + surat digital & QR + gate verification |
| **2** | Tugas Luar digital (lokasi otomatis, surat, gate) |
| **3** | SPL + pencocokan lembur aktual + laporan |
| **4** | Tanda tangan digital tersertifikasi & integrasi payroll (opsional) |

---

## 14. Risiko & mitigasi

| Risiko | Mitigasi |
|---|---|
| QR difoto/dipakai ulang | Token bertanda tangan, masa berlaku, status real-time, log verifikasi, pembatasan gate |
| Surat dipalsukan | HMAC + nomor unik + verifikasi server; PDF bukan sumber kebenaran |
| Approval fiktif | SoD, audit, notifikasi, verifikasi Security di gate |
| SPL tidak sesuai aktual | Pencocokan otomatis + flag selisih + review HRD |
| Karyawan tidak punya HP | Surat dapat dicetak dari PDF oleh HRD (opsional), tetap diverifikasi sistem |
| Beban Security | Scanner QR cepat, pencarian NIP, daftar harian |

---

## 15. Pertanyaan yang perlu diputuskan

1. Apakah **Tidak Berangkat** memotong gaji atau hanya status administratif?
2. Apakah **SPL** wajib sebelum lembur, atau boleh retroaktif ≤ 1×24 jam?
3. Apakah **Security** harus menyetujui semua izin, atau hanya izin keluar kantor/tugas luar/SPL?
4. Apakah izin setengah hari berlaku untuk semua jenis atau hanya izin?
5. Format nomor surat & judul surat resmi perusahaan?
6. Apakah perlu QR di surat cetak (fallback) dan siapa yang boleh mencetak?
7. Validitas surat: mengikuti tanggal pengajuan atau jam tertentu?
