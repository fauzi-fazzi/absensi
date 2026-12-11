/** PDF surat resmi (A4 portrait) dengan QR verifikasi. */
import { qrGrayscale } from "./qr.ts";

export type LetterField = { label: string; value: string };
export type LetterApproval = { role: string; name: string; at: string };

export type LetterPdfInput = {
  company: string;
  companySub?: string;
  title: string;
  number: string;
  dateLine: string;
  intro?: string;
  fields: LetterField[];
  reason?: string;
  approvals?: LetterApproval[];
  signatureName: string;
  signatureRole: string;
  qrText: string;
  qrCaption?: string;
  notes?: string[];
};

const PAGE_W = 595, PAGE_H = 842, MARGIN = 50;

function pdfEscape(s: any): string {
  return String(s ?? "").replace(/[^\x20-\xFF]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}
function latin1(s: string): Uint8Array {
  const buf = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) buf[i] = s.charCodeAt(i) & 0xff;
  return buf;
}
function wrap(text: string, size: number, width: number): string[] {
  const maxChars = Math.max(10, Math.floor(width / (size * 0.52)));
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > maxChars && cur) { lines.push(cur); cur = w; }
    else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

export function createLetterPdf(input: LetterPdfInput): Uint8Array {
  const cmds: string[] = [];
  const text = (value: string, x: number, y: number, size: number, bold = false, gray = false) => {
    cmds.push(`${gray ? "0.35" : "0"} g`, `BT /${bold ? "F2" : "F1"} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${pdfEscape(value)}) Tj ET`);
  };

  // Header perusahaan
  text(input.company, MARGIN, 790, 13, true);
  if (input.companySub) text(input.companySub, MARGIN, 775, 8, false, true);
  cmds.push("0.75 0.78 0.84 RG", "0.8 w", `${MARGIN} 765 m ${PAGE_W - MARGIN} 765 l S`, "0 g");

  // Judul surat
  text(input.title, MARGIN, 730, 15, true);
  text(`Nomor: ${input.number}`, MARGIN, 712, 9, false, true);
  text(input.dateLine, PAGE_W - MARGIN - 150, 730, 9, false, true);

  let y = 680;
  if (input.intro) {
    for (const line of wrap(input.intro, 10, PAGE_W - MARGIN * 2)) {
      text(line, MARGIN, y, 10);
      y -= 14;
    }
    y -= 6;
  }

  // Data surat
  for (const field of input.fields) {
    text(field.label, MARGIN, y, 9, true, true);
    text(":", MARGIN + 110, y, 9, false, true);
    const lines = wrap(field.value, 10, PAGE_W - MARGIN * 2 - 120);
    for (let i = 0; i < lines.length; i++) {
      text(lines[i], MARGIN + 120, y, 10);
      if (i < lines.length - 1) y -= 13;
    }
    y -= 17;
  }

  if (input.reason) {
    y -= 4;
    text("Keterangan / Alasan:", MARGIN, y, 9, true, true);
    y -= 14;
    for (const line of wrap(input.reason, 10, PAGE_W - MARGIN * 2)) {
      text(line, MARGIN, y, 10);
      y -= 14;
    }
    y -= 6;
  }

  if (input.approvals?.length) {
    y -= 6;
    text("Persetujuan:", MARGIN, y, 9, true, true);
    y -= 15;
    for (const a of input.approvals) {
      text(`- ${a.role}: ${a.name} (${a.at})`, MARGIN + 6, y, 9);
      y -= 14;
    }
    y -= 4;
  }

  // Tanda tangan
  const signY = Math.max(190, y - 40);
  text("Hormat kami,", PAGE_W - MARGIN - 160, signY, 9, false, true);
  text(input.signatureName, PAGE_W - MARGIN - 160, signY - 50, 10, true);
  text(input.signatureRole, PAGE_W - MARGIN - 160, signY - 64, 8, false, true);

  // QR verifikasi
  const qr = qrGrayscale(input.qrText, { scale: 6, margin: 2 });
  const qrSize = 118;
  const qrX = PAGE_W - MARGIN - qrSize;
  const qrY = 80;
  cmds.push("q", `${qrSize} 0 0 ${qrSize} ${qrX} ${qrY} cm`, "/Im1 Do", "Q");
  text(input.qrCaption ?? "Pindai untuk verifikasi", qrX - 10, qrY - 12, 7.5, false, true);

  for (const n of input.notes ?? []) {
    text(n, MARGIN, 108, 7.5, false, true);
  }
  text(`Dokumen ini diterbitkan oleh FaceAttend untuk ${input.company}.`, MARGIN, 92, 7.5, false, true);
  text("Keaslian surat hanya dapat diverifikasi melalui QR/token resmi di atas.", MARGIN, 82, 7.5, false, true);

  const content = cmds.join("\n");
  const imageStr = Array.from(qr.data).map((b) => String.fromCharCode(b)).join("");

  const objects: (string | Uint8Array)[] = [];
  objects[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  objects[2] = `<< /Type /Pages /Kids [6 0 R] /Count 1 >>`;
  objects[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`;
  objects[4] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`;
  objects[5] = `<< /Length ${latin1(content).length} >>\nstream\n${content}\nendstream`;
  objects[6] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Im1 7 0 R >> >> /Contents 5 0 R >>`;
  const imgHeader = `<< /Type /XObject /Subtype /Image /Width ${qr.width} /Height ${qr.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${qr.data.length + 1} >>\nstream\n`;
  const imgFooter = "\nendstream";

  let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [];
  for (let i = 1; i <= 7; i++) {
    offsets[i] = latin1(out).length;
    if (i === 7) {
      out += `${i} 0 obj\n${imgHeader}${imageStr}${imgFooter}\nendobj\n`;
    } else {
      out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
    }
  }
  const xrefOffset = latin1(out).length;
  out += `xref\n0 8\n0000000000 65535 f \n`;
  for (let i = 1; i <= 7; i++) out += `${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return latin1(out);
}
