/** Utilitas gambar: konversi canvas ke WebP dengan fallback otomatis. */

/**
 * Ambil data URL dari canvas dalam format WebP (kualitas 0.8).
 * Bila browser tidak mendukung enkode WebP, otomatis fallback ke JPEG
 * sehingga unggahan tetap berhasil di semua perangkat.
 */
export function canvasToDataUrl(canvas: HTMLCanvasElement, quality = 0.8): string {
  try {
    const webp = canvas.toDataURL("image/webp", quality);
    if (webp.startsWith("data:image/webp")) return webp;
  } catch { /* lanjut ke fallback */ }
  return canvas.toDataURL("image/jpeg", quality);
}

/** Nama ekstensi dari data URL. */
export function extFromDataUrl(dataUrl: string): string {
  if (dataUrl.startsWith("data:image/webp")) return "webp";
  if (dataUrl.startsWith("data:image/png")) return "png";
  return "jpg";
}
