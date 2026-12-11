/** Pembuat QR (matriks, SVG) untuk surat digital. */
import QRCode from "qrcode";

export type QrMatrix = { size: number; dark: (x: number, y: number) => boolean };

export function qrMatrix(text: string): QrMatrix {
  const qr: any = (QRCode as any).create(text, { errorCorrectionLevel: "M" });
  const size = qr.modules.size as number;
  const data = qr.modules.data as Uint8Array;
  return { size, dark: (x, y) => !!data[y * size + x] };
}

/** SVG QR untuk ditampilkan di UI/cetak. */
export function qrSvg(text: string, opts: { scale?: number; margin?: number } = {}): string {
  const scale = Math.max(1, opts.scale ?? 6);
  const margin = Math.max(0, opts.margin ?? 2);
  const m = qrMatrix(text);
  const dim = (m.size + margin * 2) * scale;
  const rects: string[] = [];
  for (let y = 0; y < m.size; y++) {
    for (let x = 0; x < m.size; x++) {
      if (m.dark(x, y)) rects.push(`<rect x="${(x + margin) * scale}" y="${(y + margin) * scale}" width="${scale}" height="${scale}"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects.join("")}</g></svg>`;
}

/** Gambar grayscale untuk disematkan di PDF (DeviceGray, tanpa kompresi). */
export function qrGrayscale(text: string, opts: { scale?: number; margin?: number } = {}): { width: number; height: number; data: Uint8Array } {
  const scale = Math.max(2, opts.scale ?? 6);
  const margin = Math.max(1, opts.margin ?? 2);
  const m = qrMatrix(text);
  const dim = (m.size + margin * 2) * scale;
  const data = new Uint8Array(dim * dim).fill(255);
  for (let y = 0; y < m.size; y++) {
    for (let x = 0; x < m.size; x++) {
      if (!m.dark(x, y)) continue;
      for (let dy = 0; dy < scale; dy++) {
        const row = (y + margin) * scale + dy;
        for (let dx = 0; dx < scale; dx++) data[row * dim + (x + margin) * scale + dx] = 0;
      }
    }
  }
  return { width: dim, height: dim, data };
}
