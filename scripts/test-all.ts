/**
 * Test automation menyeluruh: typecheck, unit test, build, dan E2E.
 * Menyimpan laporan Markdown + JSON di folder reports/.
 *
 * Jalankan: bun run test:all
 */
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const REPORT_DIR = join(ROOT, "reports");
mkdirSync(REPORT_DIR, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const mdPath = join(REPORT_DIR, `test-report-${stamp}.md`);
const jsonPath = join(REPORT_DIR, `test-report-${stamp}.json`);
const e2eResultPath = join(REPORT_DIR, `.e2e-${stamp}.json`);
const e2ePort = String(8800 + Math.floor(Math.random() * 100));

type Step = {
  name: string;
  cmd: string[];
  env?: Record<string, string>;
  output: string;
  code: number;
  durationMs: number;
};

const steps: Step[] = [];
let failed = 0;

async function runStep(name: string, cmd: string[], env: Record<string, string> = {}) {
  console.log(`\n▶ ${name}\n  ${cmd.join(" ")}`);
  const start = Date.now();
  const proc = Bun.spawn(cmd, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  const output = `${stdout}${stderr}`.trim();
  const durationMs = Date.now() - start;
  steps.push({ name, cmd, output, code, durationMs, env });
  console.log(output.slice(-2500));
  if (code !== 0) { failed++; console.log(`✗ ${name} gagal (exit ${code})`); }
  else console.log(`✓ ${name} (${(durationMs / 1000).toFixed(1)}s)`);
  return { code, output, durationMs };
}

await runStep("Typecheck server & web", ["bun", "run", "typecheck"]);
const unit = await runStep("Unit test backend", ["bun", "test", "server/tests"]);
await runStep("Build web (production)", ["bun", "run", "build"]);
await runStep("E2E keamanan & alur bisnis", ["bun", "server/tests/e2e.ts"], {
  E2E_RESULT: e2eResultPath,
  E2E_PORT: e2ePort,
});

const unitPass = Number(unit.output.match(/(\d+)\s+pass/i)?.[1] ?? 0);
const unitFail = Number(unit.output.match(/(\d+)\s+fail/i)?.[1] ?? 0);
let e2e: any = null;
try {
  e2e = JSON.parse(readFileSync(e2eResultPath, "utf8"));
  rmSync(e2eResultPath, { force: true });
} catch { /* E2E mungkin gagal sebelum menulis hasil */ }

const overall = failed === 0 && unitFail === 0 && (e2e?.fail ?? 0) === 0 ? "LULUS" : "GAGAL";
const totalE2e = e2e?.total ?? 0;
const passE2e = e2e?.pass ?? 0;
const failE2e = e2e?.fail ?? 0;
const skipE2e = e2e?.skip ?? 0;

const fmtDuration = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const escapeMd = (s: string) => String(s ?? "").replace(/\|/g, "\\|");

const stepRows = steps.map((s) => {
  const status = s.code === 0 ? "LULUS" : "GAGAL";
  return `| ${escapeMd(s.name)} | ${status} | ${fmtDuration(s.durationMs)} | \`exit ${s.code}\` |`;
}).join("\n");

const e2eRows = (e2e?.results ?? []).map((r: any) =>
  `| ${escapeMd(r.name)} | ${r.status} | ${fmtDuration(r.durationMs)} | ${escapeMd(r.detail ?? "")} |`,
).join("\n");

const md = `# Laporan Test Automation FaceAttend

| Properti | Nilai |
|---|---|
| Tanggal | ${new Date().toLocaleString("id-ID")} |
| Status akhir | **${overall}** |
| Platform | ${process.platform} / ${process.arch} |
| Bun | ${Bun.version} |
| Laporan | \`${mdPath.replace(ROOT + "\\", "").replace(ROOT + "/", "")}\` |

## Ringkasan

| Komponen | Hasil |
|---|---|
| Typecheck | ${steps[0]?.code === 0 ? "LULUS" : "GAGAL"} |
| Unit test | ${unitPass} lulus, ${unitFail} gagal |
| Build web | ${steps[2]?.code === 0 ? "LULUS" : "GAGAL"} |
| E2E | ${passE2e} lulus, ${failE2e} gagal, ${skipE2e} dilewati (${totalE2e} total) |
| **Keseluruhan** | **${overall}** |

## Langkah otomatisasi

| Langkah | Status | Durasi | Exit |
|---|---|---|---|
${stepRows}

## Unit Test

- Lulus: **${unitPass}**
- Gagal: **${unitFail}**
- Total: **${unitPass + unitFail}**

<details>
<summary>Keluaran unit test</summary>

\`\`\`
${unit.output.slice(-6000)}
\`\`\`
</details>

## E2E — Keamanan & Alur Bisnis

${e2e ? `Total **${totalE2e}** skenario: **${passE2e} lulus**, **${failE2e} gagal**, **${skipE2e} dilewati**.

| Skenario | Status | Durasi | Detail |
|---|---|---|---|
${e2eRows}` : "E2E tidak menghasilkan file hasil (kemungkinan gagal saat start)."}

## Catatan & Sisa Risiko

- E2E memakai **database sementara** dan **port acak**, tidak mengganggu data pengembangan.
- Kiosk offline/HMAC dan job backup tidak dijalankan dalam E2E singkat (ditandai SKIP).
- PAD tersertifikasi/native belum ada; video replay dengan tantangan baru masih mungkin.
- Backup folder \`data/uploads\` masih manual.

## Artefak

- Laporan Markdown: \`${mdPath}\`
- Laporan JSON: \`${jsonPath}\`
- Unit test: \`server/tests/core.test.ts\`
- E2E: \`server/tests/e2e.ts\`
`;

await Bun.write(mdPath, md);
await Bun.write(jsonPath, JSON.stringify({
  generated_at: new Date().toISOString(),
  overall,
  platform: `${process.platform}/${process.arch}`,
  bun: Bun.version,
  unit: { pass: unitPass, fail: unitFail },
  e2e,
  steps: steps.map((s) => ({ name: s.name, cmd: s.cmd, code: s.code, duration_ms: s.durationMs })),
}, null, 2));

console.log(`\n${overall === "LULUS" ? "✅" : "❌"} ${overall}`);
console.log(`Laporan disimpan:`);
console.log(`  ${mdPath}`);
console.log(`  ${jsonPath}`);
process.exit(overall === "LULUS" ? 0 : 1);
