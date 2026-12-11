# Integrasi PAD (Presentation Attack Detection)
## Status, batasan, dan rencana

| Properti | Nilai |
|---|---|
| Tanggal | 10 Desember 2026 |
| Status | **Belum terintegrasi** — dokumen persiapan |
| Terkait | Minggu 4 analisis perbaikan |

---

## 1. Apa yang sudah ada

| Kontrol | Status |
|---|---|
| Liveness pasif (tekstur, moiré, glare, mikromotion) | ✅ heuristik klien |
| Liveness aktif (senyum/kedip/buka mulut) | ✅ klien |
| **Aksi tantangan acak per sesi** | ✅ server memilih smile/blink/mouth_open secara acak |
| **Ambang server: durasi ≥1,2 dtk & ≥5 frame** | ✅ menolak klaim klien yang tidak wajar |
| **Tantangan liveness dari server** | ✅ token sekali pakai, 90 detik, terikat akun/perangkat |
| **Bukti frame audit** | ✅ wajib untuk mobile, disimpan + diakses via signed URL |
| Deteksi wajah milik orang lain (1:N silang) | ✅ |
| Flag integritas perangkat/lokasi | ✅ (webdriver, mock GPS, lompatan lokasi) |
| Review HRD/Super Admin | ✅ antrean pending review + bukti |
| PAD tersertifikasi | ❌ |

**Yang masih bisa lolos:** video replay yang mengikuti tantangan acak, deepfake, virtual camera, dan manipulasi klien. Tantangan server + bukti frame **mempersulit dan mendeteksi**, tetapi **tidak menggantikan PAD tersertifikasi**.

---

## 2. Pilihan teknologi

| Opsi | Kekuatan | Biaya/Effort | Catatan |
|---|---|---|---|
| **A. SDK PAD tersertifikasi** (FaceTec, iProov, Innovatrics) | Deteksi photo/screen/video/mask; laporan ISO 30107-3 | Lisensi + integrasi 3–4 minggu | Paling cepat untuk klaim “anti spoof” |
| **B. Aplikasi native** (Android/iOS) | Play Integrity / App Attest, kamera asli, deteksi root/virtual camera | 6–10 minggu + tim mobile | Kontrol perangkat paling kuat |
| **C. Kiosk kamera depth/IR** | Deteksi 3D nyata | Perangkat khusus | Cocok untuk absensi di lokasi tetap |
| **D. Hardening browser (sekarang)** | Murah, sudah jalan | Selesai | Tidak menolak replay secara pasti |

Rekomendasi: **A untuk mobile/web** bila anggaran tersedia; **C untuk kiosk**; B bila perusahaan butuh kontrol perangkat penuh.

---

## 3. Kontrak integrasi PAD (usulan)

### Klien
1. Panggil SDK PAD → dapat `pad_token` bertanda tangan + `pad_score` + `pad_provider`.
2. Kirim saat scan:
```json
{
  "pad_provider": "facetec",
  "pad_score": 0.98,
  "pad_token": "<token dari SDK>"
}
```

### Server
1. Verifikasi `pad_token` ke penyedia (API/server-side) atau verifikasi tanda tangan kunci publik.
2. Tolak bila:
   - `pad_score < pad_min_score`,
   - token kedaluwarsa/replay,
   - provider tidak dikenal.
3. Simpan `pad_provider`, `pad_score`, `pad_token_id` di `attendance_logs`.
4. Bila setting `require_pad=1` dan bukti tidak ada → `pad_required`.

### Skema tambahan (belum dibuat)
```
attendance_logs: pad_provider TEXT, pad_score REAL, pad_token_id TEXT
settings: pad_provider, pad_min_score, require_pad
```

---

## 4. Kriteria evaluasi

- Uji sesuai **ISO/IEC 30107-3**: APCER (attack), BPCER (bona fide).
- Skenario wajib:
  - foto cetak,
  - foto di layar HP,
  - video replay (tantangan baru),
  - topeng,
  - deepfake/virtual camera,
  - cahaya rendah & hijab/kacamata.
- Target awal: APCER ≤ 1% pada BPCER ≤ 1% (sesuaikan risiko perusahaan).
- Uji di perangkat nyata yang dipakai karyawan, bukan hanya laptop pengembang.

---

## 5. Rencana kerja

| Langkah | Estimasi |
|---|---|
| Pilih vendor & uji coba SDK | 1 minggu |
| Integrasi klien + server verification | 2 minggu |
| Uji serangan & kalibrasi threshold | 1 minggu |
| Peluncuran bertahap + monitoring | 1 minggu |

**Total ±5 minggu** setelah lisensi tersedia.

---

## 6. Kesimpulan

Sistem saat ini sudah memiliki pertahanan berlapis yang baik untuk **mempersulit dan mendeteksi** kecurangan (tantangan server, bukti frame, geofence, 1:N silang, audit). Namun klaim **“menolak video replay/deepfake”** hanya dapat dipenuhi dengan **PAD tersertifikasi atau aplikasi native**. Jangan menyatakan sistem “anti spoof” sebelum PAD terpasang dan diuji.
