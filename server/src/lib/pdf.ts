/** Penulis PDF minimal (A4 landscape, Helvetica) untuk laporan tabel (FR-DSH-07). */

export type PdfColumn = { header: string; key: string; width: number; align?: "left" | "right" | "center" };
export type PdfReport = {
  title: string;
  subtitle?: string;
  meta?: string[];
  columns: PdfColumn[];
  rows: Record<string, any>[];
  emptyNote?: string;
};

const PAGE_W = 842, PAGE_H = 595, MARGIN = 32;
const ROW_H = 15, HEADER_H = 17, LINE = 12;

function pdfEscape(s: any): string {
  const str = String(s ?? "").replace(/[^\x20-\xFF]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  return str;
}
function latin1(s: string): Uint8Array {
  const buf = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) buf[i] = s.charCodeAt(i) & 0xff;
  return buf;
}

type Cmd = string;

function buildPages(report: PdfReport): Cmd[][] {
  const { columns, rows } = report;
  const tableW = columns.reduce((a, c) => a + c.width, 0);
  const scale = Math.min(1, (PAGE_W - MARGIN * 2) / tableW);
  const widths = columns.map((c) => c.width * scale);
  const pages: Cmd[][] = [];
  let cmds: Cmd[] = [];
  let y = 0;

  const startPage = () => {
    cmds = [];
    // header gelap
    cmds.push("0.93 0.95 0.98 rg", `0 ${PAGE_H - 70} ${PAGE_W} 70 re f`);
    cmds.push("0 g", "BT /F2 15 Tf 1 0 0 1 0 0 Tm " + `${MARGIN} ${PAGE_H - 30} Td (${pdfEscape(report.title)}) Tj ET`);
    if (report.subtitle) cmds.push(`BT /F1 9 Tf ${MARGIN} ${PAGE_H - 44} Td (${pdfEscape(report.subtitle)}) Tj ET`);
    if (report.meta?.length) {
      cmds.push(`BT /F1 8 Tf ${MARGIN} ${PAGE_H - 57} Td (${pdfEscape(report.meta.join("  |  "))}) Tj ET`);
    }
    y = PAGE_H - 90;
    // header tabel
    cmds.push("0.20 0.29 0.43 rg", `${MARGIN} ${y - 4} ${PAGE_W - MARGIN * 2} ${HEADER_H} re f`);
    let x = MARGIN;
    for (let i = 0; i < columns.length; i++) {
      const c = columns[i];
      const tx = c.align === "right" ? x + widths[i] - 4 : c.align === "center" ? x + widths[i] / 2 : x + 3;
      const anchor = c.align === "right" ? "1 0 0 1" : "1 0 0 1";
      const shift = c.align === "right" ? ` (${pdfEscape(c.header)}) Tj ET` : ` (${pdfEscape(c.header)}) Tj ET`;
      cmds.push("1 g", `BT /F2 8.5 Tf ${anchor} ${tx.toFixed(1)} ${(y + 1).toFixed(1)} Tm${shift}`);
      x += widths[i];
    }
    y -= HEADER_H + 2;
  };

  startPage();

  const cellText = (v: any) => (v === null || v === undefined ? "" : String(v));
  if (!rows.length && report.emptyNote) {
    cmds.push("0.4 g", `BT /F1 10 Tf ${MARGIN} ${(y - 10).toFixed(1)} Td (${pdfEscape(report.emptyNote)}) Tj ET`);
  }
  let zebra = false;
  for (const row of rows) {
    if (y < MARGIN + 30) { pages.push(cmds); startPage(); }
    if (zebra) cmds.push("0.96 0.97 0.99 rg", `${MARGIN} ${(y - 4).toFixed(1)} ${PAGE_W - MARGIN * 2} ${ROW_H} re f`);
    zebra = !zebra;
    let x = MARGIN;
    cmds.push("0.1 g");
    for (let i = 0; i < columns.length; i++) {
      const c = columns[i];
      const text = cellText(row[c.key]).slice(0, Math.floor(widths[i] / 4.6));
      const tx = c.align === "right" ? x + widths[i] - 4 : c.align === "center" ? x + widths[i] / 2 : x + 3;
      cmds.push(`BT /F1 8.5 Tf 1 0 0 1 ${tx.toFixed(1)} ${(y + 1).toFixed(1)} Tm (${pdfEscape(text)}) Tj ET`);
      x += widths[i];
    }
    // garis bawah baris
    cmds.push("0.88 0.90 0.94 RG", "0.5 w", `${MARGIN} ${(y - 4.5).toFixed(1)} m ${(PAGE_W - MARGIN).toFixed(1)} ${(y - 4.5).toFixed(1)} l S`, "0 g");
    y -= ROW_H;
  }
  pages.push(cmds);
  return pages;
}

export function createPdf(report: PdfReport): Uint8Array {
  const pageCmds = buildPages(report);
  const objects: string[] = [];
  const contentsObjStart = 5;
  const pageObjStart = contentsObjStart + pageCmds.length;

  objects[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  const kids = pageCmds.map((_, i) => `${pageObjStart + i} 0 R`).join(" ");
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pageCmds.length} >>`;
  objects[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`;
  objects[4] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`;

  pageCmds.forEach((cmds, i) => {
    const footer = `BT /F1 8 Tf ${MARGIN} 20 Td (Halaman ${i + 1} dari ${pageCmds.length}  -  FaceAttend) Tj ET`;
    const content = [...cmds, footer].join("\n");
    objects[contentsObjStart + i] = `<< /Length ${latin1(content).length} >>\nstream\n${content}\nendstream`;
  });
  pageCmds.forEach((_, i) => {
    objects[pageObjStart + i] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentsObjStart + i} 0 R >>`;
  });

  let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    if (!objects[i]) continue;
    offsets[i] = latin1(out).length;
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = latin1(out).length;
  const count = objects.length;
  out += `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let i = 1; i < count; i++) {
    const off = offsets[i] ?? 0;
    out += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return latin1(out);
}
